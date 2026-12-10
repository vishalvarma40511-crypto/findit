const admin = require("firebase-admin");

const uid = process.argv[2];
if (!uid) {
  console.error("Usage: node set-coordinator.js <firebase-auth-uid>");
  process.exitCode = 1;
} else {
  admin.initializeApp({ credential: admin.credential.applicationDefault() });
  admin.auth().getUser(uid)
    .then((user) => admin.auth().setCustomUserClaims(uid, { ...user.customClaims, coordinator: true }))
    .then(() => {
      console.log(`Coordinator access enabled for ${uid}. Ask that user to sign out and back in.`);
    })
    .catch((error) => {
      console.error(`Could not grant coordinator access: ${error.message}`);
      process.exitCode = 1;
    });
}
