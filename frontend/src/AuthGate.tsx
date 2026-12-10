import { useEffect, useRef, useState } from "react";
import { ArrowRight, Compass, Github, MailCheck, Phone, ShieldCheck } from "lucide-react";
import type { ConfirmationResult, RecaptchaVerifier, User } from "firebase/auth";
import {
  confirmPhoneCode,
  createAccount,
  errorMessage,
  isVerifiedAccount,
  refreshVerifiedUser,
  resendVerification,
  signIn,
  signInWithProvider,
  signOutUser,
  startPhoneSignIn,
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
  if (isVerifiedAccount(user)) return null;
  if (user) return <VerificationPage user={user} onVerified={onVerified} onEnterDemo={onEnterDemo} />;
  return <SignInPage onEnterDemo={onEnterDemo} />;
}

function SignInPage({ onEnterDemo }: { onEnterDemo?: () => void }) {
  const [authMethod, setAuthMethod] = useState<"email" | "phone">("email");
  const [mode, setMode] = useState<"sign-in" | "register">("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const recaptchaContainerRef = useRef<HTMLDivElement | null>(null);
  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);

  useEffect(() => {
    return () => {
      recaptchaVerifierRef.current?.clear();
      recaptchaVerifierRef.current = null;
    };
  }, []);

  function switchMethod(next: "email" | "phone") {
    setAuthMethod(next);
    setError("");
    setInfo("");
  }

  async function submitEmail(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setInfo("");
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

  async function sendOtp(event?: React.FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setError("");
    setInfo("");
    const normalizedPhone = phoneNumber.trim().replace(/[\s()-]/g, "");
    if (!/^\+[1-9]\d{7,14}$/.test(normalizedPhone)) {
      setError("Enter a phone number with country code starting with +, e.g. +919876543210 or +15551234567.");
      return;
    }
    if (!recaptchaContainerRef.current) {
      setError("Phone verification container is not ready. Please reload and try again.");
      return;
    }
    setLoading(true);
    try {
      recaptchaVerifierRef.current?.clear();
      recaptchaVerifierRef.current = null;
      const result = await startPhoneSignIn(normalizedPhone, recaptchaContainerRef.current);
      recaptchaVerifierRef.current = result.verifier;
      setConfirmation(result.confirmation);
      setOtpCode("");
      setInfo(`Verification code sent to ${normalizedPhone}.`);
    } catch (phoneError) {
      setError(errorMessage(phoneError));
    } finally {
      setLoading(false);
    }
  }

  async function verifyOtp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmation) return;
    setError("");
    setInfo("");
    const cleanedCode = otpCode.trim();
    if (!/^\d{6}$/.test(cleanedCode)) {
      setError("Enter the 6-digit SMS verification code.");
      return;
    }
    setLoading(true);
    try {
      await confirmPhoneCode(confirmation, cleanedCode);
    } catch (verifyError) {
      setError(errorMessage(verifyError));
    } finally {
      setLoading(false);
    }
  }

  async function socialSignIn(provider: "google" | "github") {
    setError("");
    setInfo("");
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
        <h1>{authMethod === "phone" ? "Verify with your phone." : mode === "register" ? "Join your campus community." : "Welcome back."}</h1>
        <p>Sign in securely to report an item, make a claim, and follow its return.</p>
        <div className="social-auth">
          <button type="button" className="social-auth-button" disabled={loading} onClick={() => void socialSignIn("google")}><span className="google-mark">G</span>Continue with Google</button>
          <button type="button" className="social-auth-button" disabled={loading} onClick={() => void socialSignIn("github")}><Github size={17} />Continue with GitHub</button>
        </div>
        <div className="auth-divider"><span>or use email or phone</span></div>
        <div className="auth-method-tabs" role="tablist" aria-label="Sign-in method">
          <button
            type="button"
            role="tab"
            aria-selected={authMethod === "email"}
            className={authMethod === "email" ? "auth-method-tab active" : "auth-method-tab"}
            onClick={() => switchMethod("email")}
          >
            Email & password
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={authMethod === "phone"}
            className={authMethod === "phone" ? "auth-method-tab active" : "auth-method-tab"}
            onClick={() => switchMethod("phone")}
          >
            <Phone size={13} /> Phone SMS code
          </button>
        </div>

        {authMethod === "email" ? (
          <>
            <form className="auth-form" onSubmit={submitEmail} noValidate>
              <label className="field"><span>Email address</span><input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
              <label className="field"><span>Password</span><input type="password" autoComplete={mode === "register" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} required /></label>
              {error && <div className="form-error" role="alert">{error}</div>}
              <button className="button button-primary auth-submit" disabled={loading}>{loading ? <><span className="spinner" /> Please wait…</> : <>{mode === "register" ? "Create account" : "Sign in"} <ArrowRight size={16} /></>}</button>
            </form>
            <button className="auth-mode-toggle" onClick={() => { setError(""); setMode(mode === "register" ? "sign-in" : "register"); }}>
              {mode === "register" ? "Already have an account? Sign in" : "New to CampusFind? Create an account"}
            </button>
          </>
        ) : !confirmation ? (
          <form className="auth-form" onSubmit={sendOtp} noValidate>
            <label className="field">
              <span>Phone number (with country code)</span>
              <input
                type="tel"
                autoComplete="tel"
                value={phoneNumber}
                onChange={(event) => setPhoneNumber(event.target.value)}
                placeholder="+91 98765 43210"
                required
              />
              <small>Include country code starting with + (e.g. +91 or +1).</small>
            </label>
            {error && <div className="form-error" role="alert">{error}</div>}
            {info && <div className="inline-success" role="status">{info}</div>}
            <button className="button button-primary auth-submit" disabled={loading}>
              {loading ? <><span className="spinner" /> Sending code…</> : <>Send verification code <ArrowRight size={16} /></>}
            </button>
          </form>
        ) : (
          <form className="auth-form" onSubmit={verifyOtp} noValidate>
            <label className="field">
              <span>6-digit verification code</span>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otpCode}
                onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, ""))}
                placeholder="123456"
                required
              />
            </label>
            {error && <div className="form-error" role="alert">{error}</div>}
            {info && <div className="inline-success" role="status">{info}</div>}
            <button className="button button-primary auth-submit" disabled={loading}>
              {loading ? <><span className="spinner" /> Verifying…</> : <>Verify & sign in <ArrowRight size={16} /></>}
            </button>
            <div className="auth-phone-actions">
              <button type="button" className="auth-mode-toggle" disabled={loading} onClick={() => void sendOtp()}>
                Resend code
              </button>
              <button
                type="button"
                className="auth-mode-toggle"
                disabled={loading}
                onClick={() => {
                  setConfirmation(null);
                  setOtpCode("");
                  setError("");
                  setInfo("");
                }}
              >
                Change phone number
              </button>
            </div>
          </form>
        )}

        <div ref={recaptchaContainerRef} />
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
