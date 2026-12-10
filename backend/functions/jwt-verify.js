const crypto = require("node:crypto");

const GOOGLE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

let cachedCerts = null;
let certsExpiresAt = 0;

function decodeBase64UrlJson(segment) {
  const json = Buffer.from(segment, "base64url").toString("utf8");
  return JSON.parse(json);
}

async function fetchGoogleCerts(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < certsExpiresAt) {
    return cachedCerts;
  }
  const response = await fetch(GOOGLE_CERTS_URL);
  if (!response.ok) {
    throw new Error(`Failed to load Firebase public certificates (${response.status}).`);
  }
  const cacheControl = response.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3_600_000;
  cachedCerts = await response.json();
  certsExpiresAt = now + Math.max(60_000, maxAgeMs);
  return cachedCerts;
}

async function verifyFirebaseJwt(idToken, projectId, getCerts = fetchGoogleCerts) {
  if (typeof idToken !== "string") throw new Error("Missing token.");
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("Malformed JWT.");

  const header = decodeBase64UrlJson(parts[0]);
  const payload = decodeBase64UrlJson(parts[1]);

  if (header?.alg !== "RS256" || typeof header?.kid !== "string" || !header.kid) {
    throw new Error("Invalid token header.");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload?.exp !== "number" || payload.exp <= nowSec) {
    throw new Error("Token expired.");
  }
  if (typeof payload?.iat !== "number" || payload.iat > nowSec + 300) {
    throw new Error("Token issued in the future.");
  }
  if (typeof payload?.auth_time !== "number" || payload.auth_time > nowSec + 300) {
    throw new Error("Invalid auth_time.");
  }
  if (payload?.aud !== projectId) {
    throw new Error("Token audience mismatch.");
  }
  if (payload?.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error("Token issuer mismatch.");
  }
  if (typeof payload?.sub !== "string" || !payload.sub || payload.sub.length > 128) {
    throw new Error("Invalid token subject.");
  }

  let certs = await getCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await getCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error("Signing certificate not found.");
  }

  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const valid = verifier.verify(certPem, parts[2], "base64url");
  if (!valid) {
    throw new Error("Invalid token signature.");
  }

  return {
    ...payload,
    uid: typeof payload.user_id === "string" && payload.user_id ? payload.user_id : payload.sub,
  };
}

module.exports = {
  verifyFirebaseJwt,
};
