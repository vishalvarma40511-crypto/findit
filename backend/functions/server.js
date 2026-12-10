const http = require("node:http");
const { HttpsError } = require("firebase-functions/v2/https");
const { getProjectId, getServiceAccountError, handlers, hasAdminCredentials, verifyIdToken } = require("./handlers");

const PORT = Number(process.env.PORT) || 8080;
const MAX_BODY_BYTES = 10 * 1024 * 1024;

const HTTP_STATUS_BY_CODE = {
  "invalid-argument": 400,
  unauthenticated: 401,
  "permission-denied": 403,
  "not-found": 404,
  "failed-precondition": 412,
  "resource-exhausted": 429,
  unavailable: 503,
};

const ROUTE_MAP = new Map(Object.entries(handlers));

function allowedOrigins() {
  return (process.env.CORS_ORIGIN || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

function applyCors(req, res) {
  const configured = allowedOrigins();
  const requestOrigin = (req.headers.origin || "").replace(/\/+$/, "");

  if (configured.length === 0 || configured.includes("*")) {
    res.setHeader("Access-Control-Allow-Origin", "*");
  } else if (requestOrigin && configured.includes(requestOrigin)) {
    res.setHeader("Access-Control-Allow-Origin", requestOrigin);
    res.setHeader("Vary", "Origin");
  }

  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Max-Age", "86400");
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpsError("invalid-argument", "Request payload is too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpsError("invalid-argument", "Invalid JSON request body."));
      }
    });
    req.on("error", (error) => reject(error));
  });
}

async function verifyBearerToken(req) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    throw new HttpsError("unauthenticated", "Sign in to continue.");
  }
  try {
    const decoded = await verifyIdToken(match[1].trim());
    return { uid: decoded.uid, token: decoded };
  } catch {
    throw new HttpsError("unauthenticated", "Your session is invalid or expired. Please sign in again.");
  }
}

const server = http.createServer(async (req, res) => {
  applyCors(req, res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const pathname = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).pathname;

  if (req.method === "GET" && (pathname === "/" || pathname === "/health")) {
    const serviceAccountError = getServiceAccountError();
    sendJson(res, 200, {
      ok: true,
      service: "campusfind-backend",
      mode: hasAdminCredentials() ? "firestore" : "local-store",
      firebaseAuthProject: getProjectId(),
      firebaseAdminConfigured: hasAdminCredentials(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      ...(serviceAccountError ? { serviceAccountError } : {}),
    });
    return;
  }

  if (req.method !== "POST") {
    sendJson(res, 405, { error: { status: "invalid-argument", message: "Method not allowed." } });
    return;
  }

  const routeName = pathname.replace(/^\/api\//, "").replace(/^\/+/, "");
  const handler = ROUTE_MAP.get(routeName);
  if (!handler) {
    sendJson(res, 404, { error: { status: "not-found", message: "Endpoint not found." } });
    return;
  }

  try {
    const serviceAccountError = getServiceAccountError();
    if (serviceAccountError) {
      throw new HttpsError(
        "failed-precondition",
        `Firebase Admin configuration error: ${serviceAccountError}`,
      );
    }
    const auth = await verifyBearerToken(req);
    const body = await readJsonBody(req);
    const data = body && typeof body === "object" && "data" in body ? body.data : body;
    const result = await handler({
      auth,
      data,
      geminiApiKey: process.env.GEMINI_API_KEY || "",
    });
    sendJson(res, 200, { result });
  } catch (error) {
    if (error instanceof HttpsError) {
      const status = HTTP_STATUS_BY_CODE[error.code] || 500;
      sendJson(res, status, { error: { status: error.code, message: error.message } });
      return;
    }
    console.error("Unhandled backend error:", error);
    sendJson(res, 500, { error: { status: "internal", message: "Something went wrong on the server. Please try again." } });
  }
});

server.listen(PORT, () => {
  console.log(`CampusFind backend listening on port ${PORT}`);
});
