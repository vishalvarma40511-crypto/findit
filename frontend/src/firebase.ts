import { getApp, getApps, initializeApp } from "firebase/app";
import {
  createUserWithEmailAndPassword,
  GithubAuthProvider,
  GoogleAuthProvider,
  RecaptchaVerifier,
  getAuth,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  type ConfirmationResult,
  type User,
} from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";
import type { CampusItem, Claim, MatchSuggestion, SavedData } from "./App";

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const firebaseConfigured = Object.values(config).every((value) => Boolean(value));
const backendUrl = String(import.meta.env.VITE_BACKEND_URL || "").trim().replace(/\/+$/, "");
const app = firebaseConfigured ? (getApps().length ? getApp() : initializeApp(config)) : undefined;
export const auth = app ? getAuth(app) : undefined;
const functions = app ? getFunctions(app, "us-central1") : undefined;

export type CloudWorkspace = SavedData & { isCoordinator: boolean };

function callable<TInput, TOutput>(name: string) {
  if (backendUrl) {
    return async (input?: TInput): Promise<{ data: TOutput }> => {
      const currentUser = auth?.currentUser;
      if (!currentUser) throw new Error("Sign in to continue.");
      const idToken = await currentUser.getIdToken();
      const response = await fetch(`${backendUrl}/api/${name}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ data: input ?? {} }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { result?: TOutput; error?: { message?: string } }
        | null;
      if (!response.ok) {
        throw new Error(payload?.error?.message || `Backend request failed (${response.status}).`);
      }
      return { data: payload?.result as TOutput };
    };
  }
  if (!functions) throw new Error("Firebase is not configured.");
  return httpsCallable<TInput, TOutput>(functions, name);
}

export async function createAccount(email: string, password: string) {
  if (!auth) throw new Error("Firebase is not configured.");
  const credential = await createUserWithEmailAndPassword(auth, email, password);
  await sendEmailVerification(credential.user);
}

export async function signIn(email: string, password: string) {
  if (!auth) throw new Error("Firebase is not configured.");
  await signInWithEmailAndPassword(auth, email, password);
}

export async function signInWithProvider(providerName: "google" | "github") {
  if (!auth) throw new Error("Firebase is not configured.");
  const provider =
    providerName === "google"
      ? new GoogleAuthProvider()
      : new GithubAuthProvider();
  if (providerName === "github") provider.addScope("user:email");
  await signInWithPopup(auth, provider);
}

export function isVerifiedAccount(user: User | null): boolean {
  return Boolean(user && (user.emailVerified || user.phoneNumber));
}

export async function startPhoneSignIn(
  phoneNumber: string,
  container: HTMLElement,
): Promise<{ confirmation: ConfirmationResult; verifier: RecaptchaVerifier }> {
  if (!auth) throw new Error("Firebase is not configured.");
  container.innerHTML = "";
  const verifier = new RecaptchaVerifier(auth, container, { size: "invisible" });
  try {
    const confirmation = await signInWithPhoneNumber(auth, phoneNumber, verifier);
    return { confirmation, verifier };
  } catch (error) {
    verifier.clear();
    container.innerHTML = "";
    throw error;
  }
}

export async function confirmPhoneCode(confirmation: ConfirmationResult, code: string) {
  await confirmation.confirm(code);
}

export async function signOutUser() {
  if (auth) await signOut(auth);
}

export async function resendVerification(user: User) {
  await sendEmailVerification(user);
}

export async function refreshVerifiedUser(user: User) {
  await reload(user);
  await user.getIdToken(true);
}

export async function getWorkspace() {
  const result = await callable<void, CloudWorkspace>("getWorkspace")();
  return result.data;
}

export async function createRemoteReport(report: Omit<CampusItem, "id" | "status" | "reporter" | "sample">) {
  const payload = Object.entries(report).reduce<Record<string, unknown>>((fields, [key, value]) => {
    if (value !== undefined) fields[key] = value;
    return fields;
  }, {});
  const result = await callable<Record<string, unknown>, { id: string }>("createReport")(payload);
  return result.data;
}

export async function getRemoteMatches(lostReportId: string) {
  const result = await callable<{ lostReportId: string }, MatchSuggestion[]>("suggestMatches")({ lostReportId });
  return result.data;
}

export async function matchRemoteFoundItem(foundItemId: string) {
  const result = await callable<{ foundItemId: string }, { suggestionsCreated: number; reviewPending?: boolean }>("matchFoundItem")({ foundItemId });
  return result.data;
}

export async function reviewRemoteFoundReport(reportId: string, fields: { title: string; category: string; color: string; description: string }) {
  const result = await callable<{ reportId: string } & typeof fields, { status: string }>("reviewFoundReport")({ reportId, ...fields });
  return result.data;
}

export async function createRemoteClaim(claim: Omit<Claim, "id" | "status" | "createdAt">) {
  const result = await callable<Omit<Claim, "id" | "status" | "createdAt">, { id: string }>("createClaim")(claim);
  return result.data;
}

export async function reviewRemoteClaim(claimId: string, status: Claim["status"]) {
  const result = await callable<{ claimId: string; status: Claim["status"] }, { status: Claim["status"] }>("reviewClaim")({ claimId, status });
  return result.data;
}

export async function confirmRemoteReturn(claimId: string, code: string) {
  const result = await callable<{ claimId: string; code: string }, { status: string }>("confirmReturn")({ claimId, code });
  return result.data;
}

export async function updateRemoteItemStatus(itemId: string, status: CampusItem["status"]) {
  const result = await callable<{ itemId: string; status: CampusItem["status"] }, { status: CampusItem["status"] }>("updateItemStatus")({ itemId, status });
  return result.data;
}

export function errorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please try again.";
}
