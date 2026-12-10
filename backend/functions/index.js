const crypto = require("node:crypto");
const admin = require("firebase-admin");
const { defineSecret } = require("firebase-functions/params");
const { HttpsError, onCall } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");

admin.initializeApp();

const db = admin.firestore();
const bucket = admin.storage().bucket();
const geminiApiKey = defineSecret("GEMINI_API_KEY");

function requireUser(request) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Sign in to continue.");
  }
  if (request.auth.token.email_verified !== true) {
    throw new HttpsError("permission-denied", "Verify your email address before using CampusFind.");
  }
  return request.auth;
}

function requireCoordinator(auth) {
  if (auth.token.coordinator !== true) {
    throw new HttpsError("permission-denied", "Coordinator access is required.");
  }
}

function text(value, field, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new HttpsError("invalid-argument", `${field} is required and must be under ${maxLength} characters.`);
  }
  return value.trim();
}

function normalizeCoordinates(value) {
  if (value === undefined || value === null) return undefined;
  const { latitude, longitude, accuracyMeters, capturedAt } = value;
  if (
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180 ||
    typeof accuracyMeters !== "number" ||
    !Number.isFinite(accuracyMeters) ||
    accuracyMeters < 0 ||
    accuracyMeters > 100_000
  ) {
    throw new HttpsError("invalid-argument", "The location pin is invalid.");
  }
  return {
    latitude,
    longitude,
    accuracyMeters,
    capturedAt: typeof capturedAt === "string" && capturedAt.length <= 50 ? capturedAt : new Date().toISOString(),
  };
}

function parsePhoto(dataUrl) {
  if (dataUrl === undefined || dataUrl === null || dataUrl === "") return undefined;
  if (typeof dataUrl !== "string" || dataUrl.length > 8 * 1024 * 1024) {
    throw new HttpsError("invalid-argument", "The photo is too large to upload.");
  }
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new HttpsError("invalid-argument", "Use a JPEG, PNG, or WebP photo.");
  }
  return { contentType: match[1], buffer: Buffer.from(match[2], "base64") };
}

function distanceBetweenPins(first, second) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(second.latitude - first.latitude);
  const longitudeDelta = radians(second.longitude - first.longitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(first.latitude)) *
      Math.cos(radians(second.latitude)) *
      Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

async function analyzeFoundPhoto(photo, apiKey) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{
          parts: [
            {
              text: [
                "Draft a lost-and-found listing from this item photo. Return JSON with title, category, color, description, confidence (number 0 to 1), and missingDetails (array of strings).",
                "Only describe visible item details. Do not identify people, read or repeat personal documents, infer ownership, or invent brands, marks, size, or contents. If an attribute is unclear, use 'Unclear' and include it in missingDetails. Use a short neutral title and description.",
              ].join(" "),
            },
            { inlineData: { mimeType: photo.contentType, data: photo.buffer.toString("base64") } },
          ],
        }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    },
  );
  if (!response.ok) {
    logger.error("Gemini image report failed", { status: response.status });
    throw new HttpsError("unavailable", "Gemini could not create the item draft. Please retry later.");
  }
  const payload = await response.json();
  const responseText = payload.candidates?.[0]?.content?.parts?.find((part) => part.text)?.text;
  let draft;
  try {
    draft = JSON.parse(responseText);
  } catch {
    logger.error("Gemini returned an invalid item report");
    throw new HttpsError("internal", "Gemini returned an unreadable item draft. Please try again.");
  }
  const confidence = Number(draft.confidence);
  const missingDetails = Array.isArray(draft.missingDetails)
    ? draft.missingDetails.filter((detail) => typeof detail === "string").map((detail) => detail.slice(0, 100)).slice(0, 6)
    : ["AI could not identify all item details."];
  return {
    title: typeof draft.title === "string" && draft.title.trim() ? draft.title.trim().slice(0, 70) : "Unclear item",
    category: typeof draft.category === "string" && draft.category.trim() ? draft.category.trim().slice(0, 60) : "Other",
    color: typeof draft.color === "string" && draft.color.trim() ? draft.color.trim().slice(0, 40) : "Unclear",
    description: typeof draft.description === "string" ? draft.description.trim().slice(0, 500) : "",
    confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0,
    missingDetails,
  };
}

function publicFoundItem(item) {
  return {
    id: item.id,
    type: "found",
    title: item.title,
    category: item.category,
    color: item.color,
    size: item.size,
    date: item.date,
    location: item.location,
    status: item.status,
    aiGenerated: item.aiGenerated === true,
    aiReviewed: item.aiReviewed === true,
    createdAt: item.createdAt,
  };
}

function itemFromPrivate(snapshot, currentUid, photoUrl) {
  const item = snapshot.data();
  return {
    id: snapshot.id,
    type: item.type,
    title: item.title,
    category: item.category,
    color: item.color,
    size: item.size,
    marks: item.marks,
    description: item.description,
    date: item.date,
    location: item.location,
    privateClue: item.privateClue,
    geo: item.geo,
    photo: photoUrl,
    aiGenerated: item.aiGenerated === true,
    aiReviewed: item.aiReviewed === true,
    aiConfidence: item.aiConfidence,
    missingDetails: item.missingDetails || [],
    status: item.status,
    reporter: item.ownerUid === currentUid ? "You" : "CampusFind team",
    sample: false,
  };
}

async function privatePhotoUrl(item) {
  if (!item.photoPath) return undefined;
  const [url] = await bucket.file(item.photoPath).getSignedUrl({
    action: "read",
    expires: Date.now() + 10 * 60 * 1000,
  });
  return url;
}

async function enforceMatchLimit(uid) {
  const rateLimitRef = db.collection("aiRateLimits").doc(uid);
  const currentTime = Date.now();
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(rateLimitRef);
    const recentRequests = (snapshot.data()?.requestTimes || []).filter((time) => currentTime - time < 24 * 60 * 60 * 1000);
    if (recentRequests.length >= 10) {
      throw new HttpsError("resource-exhausted", "You’ve reached today’s AI match limit. Please try again tomorrow.");
    }
    recentRequests.push(currentTime);
    transaction.set(rateLimitRef, { requestTimes: recentRequests });
  });
}

function roughMatchScore(lost, found) {
  const words = (value) => new Set((value || "").toLowerCase().match(/[a-z0-9]{4,}/g) || []);
  const lostWords = words(`${lost.title} ${lost.description}`);
  const foundWords = words(`${found.title} ${found.description || ""}`);
  let score = found.category === lost.category ? 28 : 0;
  if (found.color?.toLowerCase() === lost.color?.toLowerCase()) score += 15;
  if (found.size?.toLowerCase() === lost.size?.toLowerCase()) score += 8;
  if ([...lostWords].some((word) => foundWords.has(word))) score += 15;
  if (found.location === lost.location) score += 8;
  return score;
}

async function compareItems(lost, found, foundPrivate, apiKey) {
  const parts = [{
    text: [
      "Compare this lost item report with the found item report. Return JSON only with score (integer 0 to 100), reasons (array of short plain-language reasons), and summary (one sentence).",
      "The score is only a suggestion, not proof. Never quote, reveal, or paraphrase contact details or exact GPS coordinates. Only use the non-private item details and photos supplied below. Use general reasons such as category, color, size, description, or timing.",
      `LOST: title=${lost.title}; category=${lost.category}; color=${lost.color}; size=${lost.size}; description=${lost.description}; date=${lost.date}; area=${lost.location}.`,
      `FOUND: title=${found.title}; category=${found.category}; color=${found.color}; size=${found.size}; description=${foundPrivate.description || ""}; date=${found.date}; area=${found.location}.`,
    ].join("\n"),
  }];

  for (const source of [lost, foundPrivate]) {
    if (!source.photoPath) continue;
    const [bytes] = await bucket.file(source.photoPath).download();
    parts.push({ text: "Reference photo follows. Treat it as visual evidence only; do not identify people." });
    parts.push({ inlineData: { mimeType: source.photoContentType || "image/jpeg", data: bytes.toString("base64") } });
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    },
  );
  if (!response.ok) {
    logger.error("Gemini match request failed", { status: response.status });
    throw new HttpsError("unavailable", "Gemini could not assess this match. Please try again later.");
  }
  const payload = await response.json();
  const responseText = payload.candidates?.[0]?.content?.parts?.find((part) => part.text)?.text;
  let assessment;
  try {
    assessment = JSON.parse(responseText);
  } catch {
    logger.error("Gemini returned an invalid match response");
    throw new HttpsError("internal", "Gemini returned an unreadable assessment. Please try again.");
  }
  let score = Math.max(0, Math.min(100, Math.round(Number(assessment.score))));
  if (!Number.isFinite(score) || !Array.isArray(assessment.reasons)) {
    throw new HttpsError("internal", "Gemini returned an incomplete assessment. Please try again.");
  }
  const markTokens = (value) => new Set((value || "").toLowerCase().match(/[a-z0-9]{3,}/g) || []);
  const lostMarks = markTokens(lost.marks);
  const foundMarks = markTokens(foundPrivate.marks);
  if ([...lostMarks].some((mark) => foundMarks.has(mark))) {
    score = Math.min(100, score + 8);
    assessment.reasons.push("some identifying details align");
  }
  if (
    lost.geo &&
    foundPrivate.geo &&
    lost.geo.accuracyMeters <= 150 &&
    foundPrivate.geo.accuracyMeters <= 150
  ) {
    const distance = distanceBetweenPins(lost.geo, foundPrivate.geo);
    if (distance <= 100) {
      score = Math.min(100, score + 8);
      assessment.reasons.push("reported in the same nearby campus area");
    } else if (distance <= 500) {
      score = Math.min(100, score + 4);
      assessment.reasons.push("reported within a short campus distance");
    }
  }

  return {
    score,
    reasons: [...new Set(assessment.reasons.filter((reason) => typeof reason === "string"))].slice(0, 4),
    summary: typeof assessment.summary === "string" ? assessment.summary.slice(0, 220) : "AI suggestion; coordinator review is still required.",
  };
}

exports.createReport = onCall({ secrets: [geminiApiKey], timeoutSeconds: 120, memory: "512MiB" }, async (request) => {
  const auth = requireUser(request);
  const report = request.data || {};
  const type = report.type === "lost" || report.type === "found" ? report.type : null;
  if (!type) throw new HttpsError("invalid-argument", "Choose whether the item was lost or found.");

  const photo = parsePhoto(report.photo);
  const geo = normalizeCoordinates(report.geo);
  let imageDraft;
  if (type === "found") {
    if (!photo) throw new HttpsError("invalid-argument", "Upload a clear photo of the found item.");
    if (!geo) throw new HttpsError("invalid-argument", "Share your current location to report a found item.");
    const apiKey = geminiApiKey.value();
    if (!apiKey) throw new HttpsError("failed-precondition", "Gemini is not configured. Set the GEMINI_API_KEY Firebase secret.");
    imageDraft = await analyzeFoundPhoto(photo, apiKey);
  }
  const itemRef = db.collection("privateItems").doc();
  const publicRef = type === "found" ? db.collection("foundItems").doc(itemRef.id) : null;
  const now = new Date().toISOString();

  const item = {
    id: itemRef.id,
    type,
    title: imageDraft ? imageDraft.title : text(report.title, "Item name", 70),
    category: imageDraft ? imageDraft.category : text(report.category, "Category", 60),
    color: imageDraft ? imageDraft.color : text(report.color, "Color", 40),
    size: imageDraft ? "Not assessed from image" : text(report.size, "Size", 50),
    marks: imageDraft ? "" : text(report.marks, "Identifying marks", 160),
    description: imageDraft ? imageDraft.description : text(report.description, "Description", 500),
    date: imageDraft ? now.slice(0, 10) : text(report.date, "Date", 20),
    location: imageDraft ? "Campus" : text(report.location, "Campus area", 80),
    privateClue: type === "lost" && typeof report.privateClue === "string" ? report.privateClue.slice(0, 240) : "",
    status: imageDraft && (imageDraft.confidence < 0.65 || imageDraft.missingDetails.length > 0) ? "Needs review" : "Reported",
    ownerUid: auth.uid,
    createdAt: now,
  };
  if (geo) item.geo = geo;
  if (imageDraft) {
    item.aiGenerated = true;
    item.aiConfidence = imageDraft.confidence;
    item.missingDetails = imageDraft.missingDetails;
  }
  if (photo) {
    const extension = photo.contentType.split("/")[1].replace("jpeg", "jpg");
    const photoPath = `itemPhotos/${auth.uid}/${itemRef.id}.${extension}`;
    item.photoPath = photoPath;
    item.photoContentType = photo.contentType;
    await bucket.file(photoPath).save(photo.buffer, {
      resumable: false,
      metadata: { contentType: photo.contentType, cacheControl: "private, max-age=0, no-cache" },
    });
  }

  await db.runTransaction(async (transaction) => {
    transaction.set(itemRef, item);
    if (publicRef) transaction.set(publicRef, publicFoundItem(item));
  });

  return { id: itemRef.id, status: item.status };
});

exports.getWorkspace = onCall(async (request) => {
  const auth = requireUser(request);
  const uid = auth.uid;
  const coordinator = auth.token.coordinator === true;

  const [foundSnapshot, privateSnapshot, claimantClaims, ownerClaims, matchSnapshot] = await Promise.all([
    db.collection("foundItems").orderBy("createdAt", "desc").limit(100).get(),
    coordinator
      ? db.collection("privateItems").orderBy("createdAt", "desc").limit(200).get()
      : db.collection("privateItems").where("ownerUid", "==", uid).limit(100).get(),
    coordinator
      ? db.collection("claims").limit(100).get()
      : db.collection("claims").where("claimantUid", "==", uid).limit(100).get(),
    coordinator || auth.token.coordinator
      ? Promise.resolve(null)
      : db.collection("claims").where("foundOwnerUid", "==", uid).limit(100).get(),
    coordinator
      ? db.collection("privateMatches").limit(200).get()
      : db.collection("privateMatches").where("lostOwnerUid", "==", uid).limit(50).get(),
  ]);

  const privateItems = new Map(privateSnapshot.docs.map((snapshot) => [snapshot.id, snapshot]));
  const items = new Map();
  for (const snapshot of foundSnapshot.docs) {
    items.set(snapshot.id, { ...snapshot.data(), reporter: "CampusFind community", sample: false });
  }
  const linkedItemIds = new Set([
    ...claimantClaims.docs.map((snapshot) => snapshot.data().itemId),
    ...(ownerClaims?.docs || []).map((snapshot) => snapshot.data().itemId),
    ...matchSnapshot.docs.map((snapshot) => snapshot.data().foundItemId),
  ].filter(Boolean));
  const additionalFound = await Promise.all(
    [...linkedItemIds]
      .filter((id) => !items.has(id) && !privateItems.has(id))
      .slice(0, 100)
      .map((id) => db.collection("foundItems").doc(id).get()),
  );
  for (const snapshot of additionalFound) {
    if (snapshot.exists) items.set(snapshot.id, { ...snapshot.data(), reporter: "CampusFind community", sample: false });
  }
  for (const [id, snapshot] of privateItems) {
    const details = snapshot.data();
    const photo = await privatePhotoUrl(details);
    items.set(id, itemFromPrivate(snapshot, uid, photo));
  }

  const claimDocs = new Map(claimantClaims.docs.map((snapshot) => [snapshot.id, snapshot]));
  if (ownerClaims) {
    for (const snapshot of ownerClaims.docs) claimDocs.set(snapshot.id, snapshot);
  }
  const claims = [];
  for (const [id, snapshot] of claimDocs) {
    const claim = snapshot.data();
    const isClaimant = claim.claimantUid === uid;
    const detailSnapshot =
      coordinator || isClaimant ? await db.collection("privateClaims").doc(id).get() : null;
    const detail = detailSnapshot?.exists ? detailSnapshot.data() : {};

    if (isClaimant && claim.status === "approved" && !items.get(claim.itemId)?.geo) {
      const location = await db.collection("privateItems").doc(claim.itemId).get();
      if (location.exists && location.data().geo) {
        const foundItem = items.get(claim.itemId);
        if (foundItem) items.set(claim.itemId, { ...foundItem, geo: location.data().geo });
      }
    }

    claims.push({
      id,
      itemId: claim.itemId,
      lostReportId: claim.lostReportId,
      claimant: detail.claimant || (isClaimant ? auth.token.name || "You" : "Campus member"),
      email: detail.email || (isClaimant ? auth.token.email || "" : ""),
      answer: coordinator ? detail.answer || "" : "",
      status: claim.status,
      handoverCode: isClaimant && claim.status === "approved" ? detail.handoverCode : undefined,
      isClaimant,
      createdAt: claim.createdAt || "Recently",
    });
  }

  const matches = matchSnapshot.docs.map((snapshot) => {
    const match = snapshot.data();
    return {
      id: snapshot.id,
      itemId: match.foundItemId,
      lostReportId: match.lostReportId,
      score: match.score,
      reasons: match.reasons,
      summary: match.summary,
      createdAt: match.createdAt,
    };
  });
  return { items: [...items.values()], claims, matches, isCoordinator: coordinator };
});

exports.reviewFoundReport = onCall(async (request) => {
  const auth = requireUser(request);
  requireCoordinator(auth);
  const reportId = text(request.data?.reportId, "Found report", 140);
  const title = text(request.data?.title, "Item name", 70);
  const category = text(request.data?.category, "Category", 60);
  const color = text(request.data?.color, "Color", 40);
  const description = text(request.data?.description, "Description", 500);
  const privateRef = db.collection("privateItems").doc(reportId);
  const publicRef = db.collection("foundItems").doc(reportId);

  await db.runTransaction(async (transaction) => {
    const [privateSnapshot, publicSnapshot] = await Promise.all([
      transaction.get(privateRef),
      transaction.get(publicRef),
    ]);
    if (!privateSnapshot.exists || !publicSnapshot.exists || privateSnapshot.data().type !== "found") {
      throw new HttpsError("not-found", "Found report not found.");
    }
    if (privateSnapshot.data().aiGenerated !== true || privateSnapshot.data().status !== "Needs review") {
      throw new HttpsError("failed-precondition", "This report does not need AI draft review.");
    }
    transaction.update(privateRef, {
      title,
      category,
      color,
      description,
      status: "Reported",
      aiReviewed: true,
      reviewedAt: new Date().toISOString(),
    });
    transaction.update(publicRef, {
      title,
      category,
      color,
      status: "Reported",
      aiReviewed: true,
    });
  });
  return { status: "Reported" };
});

exports.suggestMatches = onCall({ secrets: [geminiApiKey], timeoutSeconds: 120, memory: "512MiB" }, async (request) => {
  const auth = requireUser(request);
  const lostId = text(request.data?.lostReportId, "Lost report", 140);
  const lostSnapshot = await db.collection("privateItems").doc(lostId).get();
  if (!lostSnapshot.exists || lostSnapshot.data().type !== "lost" || lostSnapshot.data().ownerUid !== auth.uid) {
    throw new HttpsError("permission-denied", "You can only match your own lost report.");
  }
  const apiKey = geminiApiKey.value();
  if (!apiKey) throw new HttpsError("failed-precondition", "Gemini is not configured. Set the GEMINI_API_KEY Firebase secret.");
  await enforceMatchLimit(auth.uid);
  const lost = lostSnapshot.data();
  const foundReports = await db.collection("foundItems").orderBy("createdAt", "desc").limit(100).get();
  const prefiltered = foundReports.docs
    .filter((snapshot) => ["Reported", "Possible match"].includes(snapshot.data().status))
    .map((snapshot) => {
      const found = snapshot.data();
      return { snapshot, found, score: roughMatchScore(lost, found) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const results = [];
  for (const candidate of prefiltered) {
    const privateFoundSnapshot = await db.collection("privateItems").doc(candidate.snapshot.id).get();
    const foundPrivate = privateFoundSnapshot.exists ? privateFoundSnapshot.data() : {};
    const suggestion = await compareItems(lost, candidate.found, foundPrivate, apiKey);
    const match = {
      ...suggestion,
      itemId: candidate.snapshot.id,
      lostReportId: lostId,
    };
    results.push(match);
    await db.collection("privateMatches").doc(`${lostId}__${candidate.snapshot.id}`).set({
      ...match,
      lostOwnerUid: auth.uid,
      foundItemId: candidate.snapshot.id,
      createdAt: new Date().toISOString(),
    });
  }
  return results.sort((a, b) => b.score - a.score);
});

exports.matchFoundItem = onCall({ secrets: [geminiApiKey], timeoutSeconds: 120, memory: "512MiB" }, async (request) => {
  const auth = requireUser(request);
  const foundItemId = text(request.data?.foundItemId, "Found report", 140);
  const [foundSnapshot, publicFoundSnapshot] = await Promise.all([
    db.collection("privateItems").doc(foundItemId).get(),
    db.collection("foundItems").doc(foundItemId).get(),
  ]);
  if (!foundSnapshot.exists || foundSnapshot.data().type !== "found" || (foundSnapshot.data().ownerUid !== auth.uid && auth.token.coordinator !== true) || !publicFoundSnapshot.exists) {
    throw new HttpsError("permission-denied", "You can only match your own found report.");
  }
  if (foundSnapshot.data().status === "Needs review") {
    return { suggestionsCreated: 0, reviewPending: true };
  }
  const apiKey = geminiApiKey.value();
  if (!apiKey) throw new HttpsError("failed-precondition", "Gemini is not configured. Set the GEMINI_API_KEY Firebase secret.");
  await enforceMatchLimit(foundSnapshot.data().ownerUid);

  const foundPrivate = foundSnapshot.data();
  const foundPublic = publicFoundSnapshot.data();
  const lostReports = await db.collection("privateItems")
    .where("type", "==", "lost")
    .orderBy("createdAt", "desc")
    .limit(100)
    .get();
  const candidates = lostReports.docs
    .map((snapshot) => ({ snapshot, lost: snapshot.data() }))
    .filter(({ lost }) => ["Reported", "Possible match"].includes(lost.status) && lost.ownerUid !== auth.uid)
    .map((candidate) => ({ ...candidate, roughScore: roughMatchScore(candidate.lost, foundPublic) }))
    .sort((a, b) => b.roughScore - a.roughScore)
    .slice(0, 3);

  let suggestionCount = 0;
  for (const candidate of candidates) {
    const suggestion = await compareItems(candidate.lost, foundPublic, foundPrivate, apiKey);
    await db.collection("privateMatches").doc(`${candidate.snapshot.id}__${foundItemId}`).set({
      ...suggestion,
      lostReportId: candidate.snapshot.id,
      lostOwnerUid: candidate.lost.ownerUid,
      foundItemId,
      createdAt: new Date().toISOString(),
    });
    suggestionCount += 1;
  }
  return { suggestionsCreated: suggestionCount };
});

exports.createClaim = onCall(async (request) => {
  const auth = requireUser(request);
  const foundItemId = text(request.data?.itemId, "Found item", 140);
  const lostReportId = text(request.data?.lostReportId, "Lost report", 140);
  const answer = text(request.data?.answer, "Ownership detail", 240);
  const claimant = text(request.data?.claimant, "Name", 100);
  const email = text(auth.token.email, "Verified email", 160);
  const foundRef = db.collection("foundItems").doc(foundItemId);
  const lostRef = db.collection("privateItems").doc(lostReportId);
  const foundPrivateRef = db.collection("privateItems").doc(foundItemId);
  const claimRef = db.collection("claims").doc();
  await db.runTransaction(async (transaction) => {
    const [foundSnapshot, lostSnapshot, foundPrivate] = await Promise.all([
      transaction.get(foundRef),
      transaction.get(lostRef),
      transaction.get(foundPrivateRef),
    ]);
    if (!foundSnapshot.exists || !lostSnapshot.exists || !foundPrivate.exists) {
      throw new HttpsError("not-found", "One of these reports is no longer available.");
    }
    if (lostSnapshot.data().ownerUid !== auth.uid || lostSnapshot.data().type !== "lost") {
      throw new HttpsError("permission-denied", "You can only claim an item using your own lost report.");
    }
    if (foundPrivate.data().ownerUid === auth.uid) {
      throw new HttpsError("failed-precondition", "You cannot claim an item you reported as found.");
    }
    if (
      !["Reported", "Possible match"].includes(foundSnapshot.data().status) ||
      !["Reported", "Possible match"].includes(lostSnapshot.data().status)
    ) {
      throw new HttpsError("failed-precondition", "This item or lost report is no longer available for a new claim.");
    }

    transaction.set(claimRef, {
      itemId: foundItemId,
      lostReportId,
      claimantUid: auth.uid,
      foundOwnerUid: foundPrivate.data().ownerUid,
      status: "under_review",
      createdAt: new Date().toISOString(),
    });
    transaction.set(db.collection("privateClaims").doc(claimRef.id), {
      claimant,
      email,
      answer,
      handoverCode: "",
    });
    transaction.update(foundRef, { status: "Claim under review" });
    transaction.update(foundPrivateRef, { status: "Claim under review" });
    transaction.update(lostRef, { status: "Claim under review" });
  });
  return { id: claimRef.id };
});

exports.reviewClaim = onCall(async (request) => {
  const auth = requireUser(request);
  requireCoordinator(auth);
  const claimId = text(request.data?.claimId, "Claim", 140);
  const status = request.data?.status;
  if (!["approved", "rejected", "flagged"].includes(status)) {
    throw new HttpsError("invalid-argument", "Choose approve, reject, or flag.");
  }
  const claimRef = db.collection("claims").doc(claimId);
  const claimSnapshot = await claimRef.get();
  if (!claimSnapshot.exists) throw new HttpsError("not-found", "Claim not found.");
  const claim = claimSnapshot.data();
  const nextItemStatus =
    status === "approved" ? "Ready for pickup" : status === "flagged" ? "Claim under review" : "Possible match";
  const handoverCode = status === "approved" ? crypto.randomBytes(8).toString("hex").toUpperCase() : "";

  await db.runTransaction(async (transaction) => {
    transaction.update(claimRef, { status, updatedAt: new Date().toISOString() });
    transaction.set(
      db.collection("privateClaims").doc(claimId),
      { handoverCode },
      { merge: true },
    );
    transaction.update(db.collection("foundItems").doc(claim.itemId), { status: nextItemStatus });
    transaction.update(db.collection("privateItems").doc(claim.itemId), { status: nextItemStatus });
    transaction.update(db.collection("privateItems").doc(claim.lostReportId), { status: nextItemStatus });
  });
  return { status, handoverCode };
});

exports.confirmReturn = onCall(async (request) => {
  const auth = requireUser(request);
  const claimId = text(request.data?.claimId, "Claim", 140);
  const code = text(request.data?.code, "Handover code", 20).toUpperCase();
  const claimRef = db.collection("claims").doc(claimId);
  const detailRef = db.collection("privateClaims").doc(claimId);
  await db.runTransaction(async (transaction) => {
    const [claimSnapshot, detailSnapshot] = await Promise.all([
      transaction.get(claimRef),
      transaction.get(detailRef),
    ]);
    if (!claimSnapshot.exists || claimSnapshot.data().claimantUid !== auth.uid || claimSnapshot.data().status !== "approved") {
      throw new HttpsError("permission-denied", "This approved handover is not available to your account.");
    }
    if (!detailSnapshot.exists || detailSnapshot.data().handoverCode !== code) {
      throw new HttpsError("invalid-argument", "That handover code does not match.");
    }
    const claim = claimSnapshot.data();
    transaction.update(claimRef, { status: "returned", updatedAt: new Date().toISOString() });
    transaction.update(detailRef, { handoverCode: "" });
    transaction.update(db.collection("foundItems").doc(claim.itemId), { status: "Returned" });
    transaction.update(db.collection("privateItems").doc(claim.itemId), { status: "Returned" });
    transaction.update(db.collection("privateItems").doc(claim.lostReportId), { status: "Returned" });
  });
  return { status: "returned" };
});
