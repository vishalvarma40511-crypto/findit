const { defineSecret } = require("firebase-functions/params");
const { onCall } = require("firebase-functions/v2/https");
const { handlers } = require("./handlers");

const geminiApiKey = defineSecret("GEMINI_API_KEY");

exports.createReport = onCall({ secrets: [geminiApiKey], timeoutSeconds: 120, memory: "512MiB" }, async (request) =>
  handlers.createReport({ auth: request.auth, data: request.data, geminiApiKey: geminiApiKey.value() }),
);

exports.getWorkspace = onCall(async (request) =>
  handlers.getWorkspace({ auth: request.auth }),
);

exports.reviewFoundReport = onCall(async (request) =>
  handlers.reviewFoundReport({ auth: request.auth, data: request.data }),
);

exports.suggestMatches = onCall({ secrets: [geminiApiKey], timeoutSeconds: 120, memory: "512MiB" }, async (request) =>
  handlers.suggestMatches({ auth: request.auth, data: request.data, geminiApiKey: geminiApiKey.value() }),
);

exports.matchFoundItem = onCall({ secrets: [geminiApiKey], timeoutSeconds: 120, memory: "512MiB" }, async (request) =>
  handlers.matchFoundItem({ auth: request.auth, data: request.data, geminiApiKey: geminiApiKey.value() }),
);

exports.createClaim = onCall(async (request) =>
  handlers.createClaim({ auth: request.auth, data: request.data }),
);

exports.reviewClaim = onCall(async (request) =>
  handlers.reviewClaim({ auth: request.auth, data: request.data }),
);

exports.confirmReturn = onCall(async (request) =>
  handlers.confirmReturn({ auth: request.auth, data: request.data }),
);

exports.updateItemStatus = onCall(async (request) =>
  handlers.updateItemStatus({ auth: request.auth, data: request.data }),
);
