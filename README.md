# CampusFind

CampusFind helps campus communities report lost and found items, submit private claims, and coordinate safe returns. Frontend and backend are separated into `frontend/` and `backend/`; Firebase deployment config stays at the project root.

## Local frontend demo

```powershell
cd frontend
npm.cmd install
npm.cmd run dev
```

The local demo stores data in browser local storage, includes a **Student / Finder / Administrator** role switcher (accessible immediately when `frontend/.env.local` is omitted, or via **Try interactive Demo Mode** on the login screen), and uses sample listings plus a deterministic text matcher. It does not require external API keys; found reports in demo mode ask for details manually.

## Vercel + Render + Google Maps setup

- **Frontend (Vercel)**: Deploy `frontend/` with `npm run build` (`dist/`), and set `VITE_FIREBASE_*` plus optional `VITE_BACKEND_URL` (pointing to your Render service) and `VITE_GOOGLE_MAPS_API_KEY` (for the Find Hub approximate-zone map and report location picker).
- **Backend (Render)**: Deploy `backend/` (`npm install`, `npm start` → `node functions/server.js`) with `GEMINI_API_KEY` (and optional `FIREBASE_SERVICE_ACCOUNT` for Firestore/Storage persistence, or `local-store` fallback when omitted).

## Firebase setup

Cloud mode uses Firebase Authentication, callable Cloud Functions, Firestore, and Cloud Storage. Client reads/writes are denied by rules; users access records through authenticated functions. Email must be verified. Exact GPS coordinates and uploaded item photos remain private; the exact pin is shared with the claimant only after a coordinator approves a claim.

1. In Firebase Console, enable **Email/Password**, **Google**, and **GitHub** sign-in providers. Enable email verification. For GitHub, create an OAuth app and configure its client ID/secret in Firebase Authentication; use Firebase's displayed callback URL. Do not put the GitHub client secret in frontend code.
2. Create Firestore and Storage. Enable billing for Cloud Functions if Firebase requires it. Cloud Functions use Node.js 22.
3. Copy `frontend/.env.example` to `frontend/.env.local` and fill in the Firebase web app's `apiKey`, `authDomain`, `projectId`, `storageBucket`, and `appId`. These are Firebase client settings, not a place for Gemini credentials.
4. Install each app's dependencies:

   ```powershell
   cd frontend
   npm.cmd install
   cd ..\backend\functions
   npm.cmd install
   cd ..\..
   ```

5. From the project root, choose the Firebase project and set the Gemini API key as a Functions secret:

   ```powershell
   npx firebase-tools login
   npx firebase-tools use --add
   npx firebase-tools functions:secrets:set GEMINI_API_KEY
   ```

   Enter the key only at the CLI's secure prompt. The Gemini key is read by backend Functions and is never compiled into the frontend.
6. Deploy backend, rules and indexes, then build and deploy the frontend:

   ```powershell
   npx firebase-tools deploy --only functions,firestore,storage
   cd frontend
   npm.cmd run build
   cd ..
   npx firebase-tools deploy --only hosting
   ```

7. Grant coordinator access to a trusted Firebase Auth user. Configure Google Application Default Credentials with permission to manage Firebase Auth custom claims, then run:

   ```powershell
   node backend\functions\set-coordinator.js <firebase-auth-uid>
   ```

   The user must sign out and back in after the claim is set. Keep service-account credentials private and out of the repository.

## AI, location, and privacy

- In Firebase mode, a found report needs only an item photo and one-time GPS pin. Gemini drafts a title, category, color, and description from the image. Low-confidence or incomplete extraction is marked for coordinator review and hidden from public listings until the coordinator edits or approves the draft.
- After a coordinator reviews a found-item AI draft, it is matched against up to 100 recent open lost reports; new lost reports are matched against reviewed found reports. Suggestions appear privately to the lost-item owner in My activity and in the coordinator's AI Matches tab. Shared views refresh on focus and about once a minute while open. Email notifications are not configured.
- The backend excludes ownership clues, private identifying marks, contact details, and exact GPS from Gemini requests. Identifying marks and coarse GPS proximity are evaluated within the backend; exact pins are never included in AI prompts or match explanations.
- A score is a suggestion, not proof; a coordinator makes the final decision. AI matching is limited to 10 requests per verified account per day. Before a broad public launch, configure and enforce Firebase App Check for the web app and callable functions.
- Exact location is not broadcast or continuously tracked. CampusFind does not geocode pins; public listings show a general campus label. After approval, the claimant can open the one-time pin in a map app.
- The Google API key pasted into chat should be revoked/rotated. Set the replacement as `GEMINI_API_KEY` through Firebase CLI; do not send it in chat or commit it to source.
- The default Firestore and Storage rules intentionally deny direct client access. Keep those rules deployed and do not replace them with public read/write rules.
