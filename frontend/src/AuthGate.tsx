import { useState } from "react";
import { ArrowRight, Compass, Github, MailCheck, ShieldCheck } from "lucide-react";
import type { User } from "firebase/auth";
import {
  createAccount,
  errorMessage,
  refreshVerifiedUser,
  resendVerification,
  signIn,
  signInWithProvider,
  signOutUser,
} from "./firebase";

export function AuthGate({
  user,
  onVerified,
  onEnterDemo,
}: {
  user: User | null;
  onVerified: () => void;
  onEnterDemo?: () => void;
}) {
  if (user?.emailVerified) return null;
  if (user) return <VerificationPage user={user} onVerified={onVerified} onEnterDemo={onEnterDemo} />;
  return <SignInPage onEnterDemo={onEnterDemo} />;
}

function SignInPage({ onEnterDemo }: { onEnterDemo?: () => void }) {
  const [mode, setMode] = useState<"sign-in" | "register">("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail) || password.length < 8) {
      setError("Enter a valid email address and a password with at least 8 characters.");
      return;
    }
    setLoading(true);
    try {
      if (mode === "register") await createAccount(trimmedEmail, password);
      else await signIn(trimmedEmail, password);
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setLoading(false);
    }
  }

  async function socialSignIn(provider: "google" | "github") {
    setError("");
    setLoading(true);
    try {
      await signInWithProvider(provider);
    } catch (signInError) {
      setError(errorMessage(signInError));
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="auth-brand"><span className="brand-mark"><Compass size={21} /></span>campus<span>find</span></div>
        <div className="eyebrow">CampusFind account</div>
        <h1>{mode === "register" ? "Join your campus community." : "Welcome back."}</h1>
        <p>Sign in securely to report an item, make a claim, and follow its return.</p>
        <div className="social-auth">
          <button type="button" className="social-auth-button" disabled={loading} onClick={() => void socialSignIn("google")}><span className="google-mark">G</span>Continue with Google</button>
          <button type="button" className="social-auth-button" disabled={loading} onClick={() => void socialSignIn("github")}><Github size={17} />Continue with GitHub</button>
        </div>
        <div className="auth-divider"><span>or use email</span></div>
        <form className="auth-form" onSubmit={submit} noValidate>
          <label className="field"><span>Email address</span><input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
          <label className="field"><span>Password</span><input type="password" autoComplete={mode === "register" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} required /></label>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button className="button button-primary auth-submit" disabled={loading}>{loading ? <><span className="spinner" /> Please wait…</> : <>{mode === "register" ? "Create account" : "Sign in"} <ArrowRight size={16} /></>}</button>
        </form>
        <button className="auth-mode-toggle" onClick={() => { setError(""); setMode(mode === "register" ? "sign-in" : "register"); }}>
          {mode === "register" ? "Already have an account? Sign in" : "New to CampusFind? Create an account"}
        </button>
        <div className="auth-privacy"><ShieldCheck size={16} />Private ownership details are only shared with you and authorized coordinators.</div>
        {onEnterDemo && (
          <button type="button" className="button button-secondary auth-demo-button" onClick={onEnterDemo}>
            Try interactive Demo Mode (no account needed)
          </button>
        )}
        <small className="auth-demo-note">Firebase is enabled for shared accounts and reports. Demo Mode stays local in your browser.</small>
      </section>
    </main>
  );
}

function VerificationPage({ user, onVerified, onEnterDemo }: { user: User; onVerified: () => void; onEnterDemo?: () => void }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function checkVerification() {
    setLoading(true);
    setError("");
    try {
      await refreshVerifiedUser(user);
      if (!user.emailVerified) {
        setError("Your email is not verified yet. Open the link we sent, then try again.");
      } else {
        onVerified();
      }
    } catch (verificationError) {
      setError(errorMessage(verificationError));
    } finally {
      setLoading(false);
    }
  }

  async function resend() {
    setMessage("");
    setError("");
    try {
      await resendVerification(user);
      setMessage("A new verification email is on its way.");
    } catch (verificationError) {
      setError(errorMessage(verificationError));
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card auth-verify-card">
        <span className="auth-mail-icon"><MailCheck size={27} /></span>
        <div className="eyebrow">One quick security step</div>
        <h1>Verify your email.</h1>
        <p>We sent a verification link to <b>{user.email}</b>. Verified email is required to protect claims and private item details.</p>
        {error && <div className="form-error" role="alert">{error}</div>}
        {message && <div className="inline-success" role="status">{message}</div>}
        <button className="button button-primary auth-submit" onClick={checkVerification} disabled={loading}>{loading ? "Checking…" : "I’ve verified my email"}</button>
        <button className="auth-mode-toggle" onClick={resend}>Resend verification email</button>
        <button className="auth-mode-toggle" onClick={() => void signOutUser()}>Sign out</button>
        {onEnterDemo && (
          <button type="button" className="button button-secondary auth-demo-button" onClick={onEnterDemo}>
            Try interactive Demo Mode (no account needed)
          </button>
        )}
      </section>
    </main>
  );
}
