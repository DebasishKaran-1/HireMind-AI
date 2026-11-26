"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { signIn, useSession } from "next-auth/react";

export type AuthView = "signup" | "login";

type AuthModalProps = {
  open: boolean;
  onClose: () => void;
  defaultView?: AuthView;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_COOLDOWN_SECONDS = 45;

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615Z" fill="#4285F4"/>
      <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18Z" fill="#34A853"/>
      <path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332Z" fill="#FBBC05"/>
      <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58Z" fill="#EA4335"/>
    </svg>
  );
}

type Stage = "form" | "otp";

export function AuthModal({ open, onClose, defaultView = "signup" }: AuthModalProps) {
  const [view, setView] = useState<AuthView>(defaultView);
  const [stage, setStage] = useState<Stage>("form");
  const [toast, setToast] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const firstInputRef = useRef<HTMLInputElement>(null);
  const { data: session } = useSession();
  const router = useRouter();

  // Pending signup kept only in memory between the details step and OTP step.
  const pending = useRef<{ name: string; email: string; password: string } | null>(null);

  // Auto-close when the user successfully signs in
  useEffect(() => {
    if (session && open) onClose();
  }, [session, open, onClose]);

  // Sync view when modal opens with a new defaultView
  useEffect(() => {
    if (open) {
      setView(defaultView);
      setStage("form");
      setToast("");
      setSubmitting(false);
      pending.current = null;
      window.setTimeout(() => firstInputRef.current?.focus(), 50);
    }
  }, [open, defaultView]);

  // Body scroll lock
  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ""; };
  }, [open]);

  // Resend cooldown countdown
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  if (!open) return null;

  async function requestCode(name: string, email: string, password: string) {
    const res = await fetch("/api/auth/send-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setToast(data.error || "Something went wrong. Please try again.");
      return false;
    }
    return true;
  }

  async function handleDetailsSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");

    if (!name || !email || !password) {
      setToast("Please fill in all fields.");
      return;
    }
    if (!EMAIL_RE.test(email)) {
      setToast("Enter a valid email address.");
      return;
    }
    if (password.length < 6) {
      setToast("Password must be at least 6 characters.");
      return;
    }

    setSubmitting(true);
    setToast("");
    try {
      const ok = await requestCode(name, email, password);
      if (!ok) {
        setSubmitting(false);
        return;
      }
      pending.current = { name, email, password };
      setStage("otp");
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setSubmitting(false);
      window.setTimeout(() => firstInputRef.current?.focus(), 50);
    } catch {
      setToast("Something went wrong. Please try again.");
      setSubmitting(false);
    }
  }

  async function handleOtpSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!pending.current) { setStage("form"); return; }
    const form = new FormData(e.currentTarget);
    const code = String(form.get("code") ?? "").trim();
    if (!/^\d{6}$/.test(code)) {
      setToast("Enter the 6-digit code from your email.");
      return;
    }

    setSubmitting(true);
    setToast("");
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: pending.current.email, code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast(data.error || "Something went wrong. Please try again.");
        setSubmitting(false);
        return;
      }
      const { email, password } = pending.current;
      const result = await signIn("credentials", { email, password, redirect: false });
      if (result?.error) {
        setToast("Account created — please log in.");
        setView("login");
        setStage("form");
        setSubmitting(false);
        return;
      }
      router.push("/workspace");
      onClose();
    } catch {
      setToast("Something went wrong. Please try again.");
      setSubmitting(false);
    }
  }

  async function handleResend() {
    if (!pending.current || cooldown > 0) return;
    setSubmitting(true);
    setToast("");
    const { name, email, password } = pending.current;
    const ok = await requestCode(name, email, password);
    setSubmitting(false);
    if (ok) {
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setToast("We sent a new code.");
    }
  }

  async function handleLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");

    if (!email || !password) {
      setToast("Please enter your email and password.");
      return;
    }

    setSubmitting(true);
    setToast("");
    try {
      const result = await signIn("credentials", { email, password, redirect: false });
      if (result?.error) {
        setToast("Invalid email or password.");
        setSubmitting(false);
        return;
      }
      router.push("/workspace");
      onClose();
    } catch {
      setToast("Something went wrong. Please try again.");
      setSubmitting(false);
    }
  }

  const signupOtpStage = view === "signup" && stage === "otp";

  return (
    <div
      className="auth-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="auth-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-heading"
        onClick={(e) => e.stopPropagation()}
      >
        <button className="auth-close" type="button" onClick={onClose} aria-label="Close">✕</button>

        {view === "signup" ? (
          signupOtpStage ? (
            <>
              <h2 id="auth-heading" className="auth-heading">Check your email</h2>
              <p className="auth-sub">Enter the 6-digit code we sent to {pending.current?.email}</p>
              <form className="auth-form" key="otp" onSubmit={handleOtpSubmit} noValidate>
                <label className="auth-label">
                  Verification code
                  <input
                    ref={firstInputRef}
                    name="code"
                    className="auth-input auth-otp-input"
                    type="text"
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    placeholder="123456"
                    autoComplete="one-time-code"
                  />
                </label>
                {toast && <p className="auth-toast" role="status">{toast}</p>}
                <button className="auth-primary-btn" type="submit" disabled={submitting}>
                  {submitting ? "Verifying…" : "Verify & create account"}
                </button>
              </form>
              <p className="auth-footer">
                Didn&rsquo;t get a code?{" "}
                <button className="auth-toggle" type="button" onClick={handleResend} disabled={cooldown > 0 || submitting}>
                  {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
                </button>
              </p>
              <p className="auth-footer">
                <button className="auth-toggle" type="button" onClick={() => { setStage("form"); setToast(""); }}>
                  Use a different email
                </button>
              </p>
            </>
          ) : (
            <>
              <h2 id="auth-heading" className="auth-heading">Start interviewing smarter</h2>
              <p className="auth-sub">Set up your workspace in under a minute</p>
              <form className="auth-form" key="signup-details" onSubmit={handleDetailsSubmit} noValidate>
                <label className="auth-label">
                  Full name
                  <input ref={firstInputRef} name="name" className="auth-input" type="text" placeholder="Your name" autoComplete="name" />
                </label>
                <label className="auth-label">
                  Work email
                  <input name="email" className="auth-input" type="email" placeholder="you@company.com" autoComplete="email" />
                </label>
                <label className="auth-label">
                  Password
                  <input name="password" className="auth-input" type="password" placeholder="••••••••" autoComplete="new-password" />
                </label>
                {toast && <p className="auth-toast" role="status">{toast}</p>}
                <button className="auth-primary-btn" type="submit" disabled={submitting}>{submitting ? "Sending code…" : "Send verification code"}</button>
              </form>
              <div className="auth-divider"><span>OR CONTINUE WITH</span></div>
              <button className="auth-google-btn" type="button" onClick={() => signIn("google", { callbackUrl: "/workspace" })}>
                <GoogleIcon /> Continue with Google
              </button>
              <p className="auth-footer">
                Already have an account?{" "}
                <button className="auth-toggle" type="button" onClick={() => setView("login")}>Log in</button>
              </p>
            </>
          )
        ) : (
          <>
            <h2 id="auth-heading" className="auth-heading">Welcome back</h2>
            <p className="auth-sub">Sign in to your HireMind workspace</p>
            <form className="auth-form" key="login" onSubmit={handleLogin} noValidate>
              <label className="auth-label">
                Work email
                <input ref={firstInputRef} name="email" className="auth-input" type="email" placeholder="you@company.com" autoComplete="email" />
              </label>
              <label className="auth-label auth-label--password">
                <span className="auth-label-row">
                  Password
                  <button className="auth-forgot" type="button">Forgot password?</button>
                </span>
                <input name="password" className="auth-input" type="password" placeholder="••••••••" autoComplete="current-password" />
              </label>
              {toast && <p className="auth-toast" role="status">{toast}</p>}
              <button className="auth-primary-btn" type="submit" disabled={submitting}>{submitting ? "Signing in…" : "Sign in"}</button>
            </form>
            <div className="auth-divider"><span>OR CONTINUE WITH</span></div>
            <button className="auth-google-btn" type="button" onClick={() => signIn("google", { callbackUrl: "/workspace" })}>
              <GoogleIcon /> Continue with Google
            </button>
            <p className="auth-footer">
              Don&rsquo;t have an account?{" "}
              <button className="auth-toggle" type="button" onClick={() => setView("signup")}>Sign up</button>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
