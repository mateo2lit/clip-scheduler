"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { EnvelopeSimple } from "@phosphor-icons/react/dist/ssr";
import { supabase } from "./supabaseClient";
import { InAppBrowserNotice } from "@/components/InAppBrowserNotice";
import { LogoLink } from "@/components/LogoLink";
import { track } from "@/lib/funnel";
import { authCallbackUrl, INVITES_PATH, isConsentPath, loginModeFromParams, loginRedirectFromParams } from "@/lib/signInFlow";
import { readSignupSource } from "@/lib/signupSource";

type Mode = "login" | "signup" | "forgot";
const RESEND_SECONDS = 60;

export default function LoginClient() {
  const params = useSearchParams();
  const router = useRouter();
  const redirectTo = loginRedirectFromParams(params);
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<Mode>(() => loginModeFromParams(params));
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmationEmail, setConfirmationEmail] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [resendStatus, setResendStatus] = useState<"sent" | "failed" | null>(null);
  const resendAt = useRef(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const error = params.get("error");
    const message = params.get("message");
    if (error) setMsg(decodeURIComponent(error));
    else if (message) setMsg(decodeURIComponent(message));
  }, [params]);

  function startCooldown() {
    resendAt.current = Date.now() + RESEND_SECONDS * 1000;
    setResendIn(RESEND_SECONDS);
  }

  useEffect(() => {
    if (!resendIn) return;
    const timer = setTimeout(() => {
      setResendIn(Math.max(0, Math.ceil((resendAt.current - Date.now()) / 1000)));
    }, 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  async function resendConfirmation() {
    if (!confirmationEmail || loading || resendIn > 0) return;
    setLoading(true);
    setResendStatus(null);
    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: confirmationEmail,
        options: { emailRedirectTo: authCallbackUrl(window.location.origin, redirectTo) },
      });
      if (error) {
        setResendStatus("failed");
      } else {
        setResendStatus("sent");
        startCooldown();
      }
    } catch {
      setResendStatus("failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg(null);

    const origin = typeof window !== "undefined" ? window.location.origin : "";

    if (mode === "login") {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) {
        setMsg(error.message);
      } else {
        // A full page load to the permission page: nothing from this page (analytics) goes along.
        if (isConsentPath(redirectTo)) window.location.assign(redirectTo!);
        else router.push(redirectTo ?? "/dashboard");
        return;
      }
    } else if (mode === "signup") {
      track("sign_up_started", { method: "email" });
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: authCallbackUrl(origin, redirectTo),
          data: { signup_source: readSignupSource() }, // the email may be opened on another device
        },
      });
      if (error) {
        setMsg(error.message);
      } else if (data.session) {
        router.replace(authCallbackUrl("", redirectTo));
        return;
      } else {
        setPassword("");
        setConfirmationEmail(email);
        startCooldown();
      }
    } else if (mode === "forgot") {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${origin}/auth/callback?next=/reset-password`,
      });
      if (error) {
        setMsg(error.message);
      } else {
        setMsg("Check your email for a password reset link.");
      }
    }

    setLoading(false);
  }

  async function handleGoogleSignIn() {
    setLoading(true);
    setMsg(null);
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    if (mode === "signup") track("sign_up_started", { method: "google" });
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: authCallbackUrl(origin, redirectTo) },
    });
    if (error) {
      setMsg(error.message);
      setLoading(false);
    }
  }

  const heading =
    mode === "login"
      ? "Welcome back"
      : mode === "signup"
        ? "Create an account"
        : "Reset password";

  const subtitle =
    mode === "login"
      ? "Sign in with your email and password."
      : mode === "signup"
        ? "Schedule your videos across 8 platforms."
        : "Enter your email and we'll send a reset link.";

  const buttonLabel =
    mode === "login"
      ? loading ? "Signing in…" : "Sign in"
      : mode === "signup"
        ? loading ? "Creating account…" : "Create account"
        : loading ? "Sending…" : "Send reset link";

  const fieldClass = "h-12 w-full rounded-xl border border-white/15 bg-white/[0.04] px-4 text-base text-white placeholder:text-white/55 focus:border-blue-300";
  const headingClass = "text-center text-[28px] font-semibold leading-tight tracking-tight sm:text-4xl";

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#050505] px-4 py-8 text-white sm:px-6 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-blue-300">
      <div className="w-full max-w-[400px]">
        <div className="mb-8 text-center">
          <LogoLink className="inline-flex min-h-11 items-center justify-center" />
        </div>

        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6">
          <div role="status" className="text-center">
            {confirmationEmail && (
              <>
                <EnvelopeSimple aria-hidden="true" size={40} className="mx-auto mb-4 text-blue-300" />
                <h1 className={headingClass}>Check your email</h1>
                <p className="mt-2 text-[15px] text-white/75 sm:text-base">
                  We sent a link to <strong className="font-medium text-white [overflow-wrap:anywhere]">{confirmationEmail}</strong>.
                </p>
                <p className="mt-4 text-pretty text-[15px] text-white/75 sm:text-base">
                  Open the link to finish setting up your account.
                  {isConsentPath(redirectTo) && " Then go back to your AI app and press Connect again."}
                </p>
              </>
            )}
          </div>

          {confirmationEmail ? (
            <div className="mt-6 text-center text-sm">
              <p className="text-white/75">Can&apos;t find it? Check your spam folder.</p>
              <button
                type="button"
                onClick={resendConfirmation}
                disabled={loading || resendIn > 0}
                className="min-h-11 px-2 font-medium text-blue-300 underline-offset-4 enabled:hover:underline disabled:text-white/60"
              >
                {loading ? "Sending…" : "Send it again"}
                {resendIn > 0 && <span className="tabular-nums"> ({resendIn}s)</span>}
              </button>
              <div role="status">
                {resendStatus === "sent" && <p className="text-emerald-300">We sent another link.</p>}
                {resendStatus === "failed" && <p className="text-red-300">We couldn&apos;t send the email. Please try again.</p>}
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => { setEmail(""); setConfirmationEmail(null); setResendIn(0); setResendStatus(null); }}
                className="mt-4 min-h-11 w-full rounded-full border border-white/15 font-medium hover:bg-white/5 disabled:opacity-60"
              >
                Use a different email
              </button>
            </div>
          ) : (
            <>
              <h1 className={headingClass}>{heading}</h1>
              <p className="mt-2 text-balance text-center text-[15px] text-white/70 sm:text-base">{subtitle}</p>

              {redirectTo === INVITES_PATH && mode !== "forgot" && !msg && (
                <div className="mt-6 rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white/70">
                  To answer your team invite, {mode === "signup" ? "create an account" : "sign in"} with the email address it was sent to.
                </div>
              )}

              {isConsentPath(redirectTo) && mode !== "forgot" && !msg && (
                <div className="mt-6 rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white/70">
                  {mode === "signup"
                    ? "You're connecting an AI app. After you confirm your email, go back to the app and press Connect again."
                    : "Sign in to connect your AI app to Clip Dash."}
                </div>
              )}

              <div role="alert">
                {msg && (
                  <div className="mt-6 whitespace-pre-wrap rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white/80 [overflow-wrap:anywhere]">
                    {msg}
                  </div>
                )}
              </div>

              {mode !== "forgot" && (
                <InAppBrowserNotice mode={mode} key={mode}>
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={loading}
                    className="mt-6 flex min-h-11 w-full items-center justify-center gap-3 rounded-full border border-white/15 px-5 text-sm font-medium hover:bg-white/5 disabled:opacity-60"
                  >
                    <svg aria-hidden="true" className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/>
                      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                    </svg>
                    Continue with Google
                  </button>
                  <div className="mt-4 flex items-center gap-3">
                    <div className="h-px flex-1 bg-white/10" />
                    <span className="text-sm text-white/60">or</span>
                    <div className="h-px flex-1 bg-white/10" />
                  </div>
                </InAppBrowserNotice>
              )}

              <form onSubmit={handleSubmit} className={mode === "forgot" ? "mt-6" : "mt-4"}>
                <label className="block">
                  <span className="mb-1.5 block text-sm font-medium text-white/90">Email</span>
                  <input
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    type="email"
                    required
                    placeholder="you@email.com"
                    autoComplete="email"
                    className={fieldClass}
                  />
                </label>

                {mode !== "forgot" && (
                  <label className="mt-4 block">
                    <span className="mb-1.5 block text-sm font-medium text-white/90">Password</span>
                    <input
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      type="password"
                      required
                      minLength={6}
                      autoComplete={mode === "signup" ? "new-password" : "current-password"}
                      className={fieldClass}
                    />
                  </label>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="mt-6 h-12 w-full rounded-full bg-gradient-to-r from-blue-400 to-purple-400 px-5 font-semibold text-black hover:brightness-110 disabled:opacity-60"
                >
                  {buttonLabel}
                </button>
              </form>

              {mode === "signup" && (
                <p className="mt-4 text-balance text-center text-[13px] leading-5 text-white/60">
                  By creating an account, you agree to our{" "}
                  <Link href="/terms" className="whitespace-nowrap underline hover:text-white motion-safe:transition-colors">Terms of Service</Link> and{" "}
                  <Link href="/privacy" className="whitespace-nowrap underline hover:text-white motion-safe:transition-colors">Privacy Policy</Link>.
                </p>
              )}

              <div className="mt-4 text-center text-sm text-white/60">
                {mode === "login" && (
                  <>
                    <button
                      onClick={() => { setMode("forgot"); setMsg(null); }}
                      className="block min-h-11 w-full hover:text-white/90 motion-safe:transition-colors"
                    >
                      Forgot password?
                    </button>
                    <button
                      onClick={() => { setMode("signup"); setMsg(null); }}
                      className="block min-h-11 w-full hover:text-white/90 motion-safe:transition-colors"
                    >
                      Don&apos;t have an account? <span className="text-white/90">Sign up</span>
                    </button>
                  </>
                )}
                {mode === "signup" && (
                  <button
                    onClick={() => { setMode("login"); setMsg(null); }}
                    className="block min-h-11 w-full hover:text-white/90 motion-safe:transition-colors"
                  >
                    Already have an account? <span className="text-white/90">Sign in</span>
                  </button>
                )}
                {mode === "forgot" && (
                  <button
                    onClick={() => { setMode("login"); setMsg(null); }}
                    className="block min-h-11 w-full hover:text-white/90 motion-safe:transition-colors"
                  >
                    &larr; Back to sign in
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        <div className="mt-4 text-center text-sm text-white/60">
          <Link href="/" className="inline-flex min-h-11 items-center hover:text-white">
            &larr; Back to home
          </Link>
        </div>
      </div>
    </main>
  );
}
