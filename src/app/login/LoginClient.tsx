"use client";

import { useEffect, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "./supabaseClient";
import { LogoLink } from "@/components/LogoLink";
import { authCallbackUrl, INVITES_PATH, isConsentPath, loginModeFromParams, loginRedirectFromParams } from "@/lib/signInFlow";
import { readSignupSource } from "@/lib/signupSource";

type Mode = "login" | "signup" | "forgot";

export default function LoginClient() {
  const params = useSearchParams();
  const router = useRouter();
  const redirectTo = loginRedirectFromParams(params);
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<Mode>(() => loginModeFromParams(params));
  const [msg, setMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const error = params.get("error");
    const message = params.get("message");
    if (error) setMsg(decodeURIComponent(error));
    else if (message) setMsg(decodeURIComponent(message));
  }, [params]);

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
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: authCallbackUrl(origin, redirectTo),
          data: { signup_source: readSignupSource() }, // the email may be opened on another device
        },
      });
      if (error) {
        setMsg(error.message);
      } else {
        setMsg(isConsentPath(redirectTo)
          ? "Check your email to confirm your account. Then go back to your AI app and press Connect again."
          : "Check your email to confirm your account.");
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
        ? "Enter your email and a password to get started."
        : "Enter your email and we'll send a reset link.";

  const buttonLabel =
    mode === "login"
      ? loading ? "Signing in…" : "Sign in"
      : mode === "signup"
        ? loading ? "Creating account…" : "Create account"
        : loading ? "Sending…" : "Send reset link";

  return (
    <div className="min-h-screen bg-[#050505] text-white relative overflow-hidden flex items-center justify-center">

      <div className="relative z-10 w-full max-w-md px-6">
        <div className="text-center mb-8">
          <LogoLink className="inline-flex items-center justify-center" />
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-8">
          <h1 className="text-2xl font-bold tracking-tight text-center">{heading}</h1>
          <p className="mt-2 text-sm text-white/60 text-center">{subtitle}</p>

          {redirectTo === INVITES_PATH && mode !== "forgot" && !msg ? (
            <div className="mt-6 rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white/70">
              To answer your team invite, {mode === "signup" ? "create an account" : "sign in"} with the email address it was sent to.
            </div>
          ) : null}

          {isConsentPath(redirectTo) && mode !== "forgot" && !msg ? (
            <div className="mt-6 rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white/70">
              {mode === "signup"
                ? "You're connecting an AI app. After you confirm your email, go back to the app and press Connect again."
                : "Sign in to connect your AI app to Clip Dash."}
            </div>
          ) : null}

          {/* Always in the page, so a new message is read out */}
          <div role="alert">
            {msg ? (
              <div className="mt-6 rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white/80 whitespace-pre-wrap">
                {msg}
              </div>
            ) : null}
          </div>

          {mode !== "forgot" && (
            <div className="mt-6 space-y-3">
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={loading}
                className="w-full flex items-center justify-center gap-3 rounded-full border border-white/10 bg-white/5 px-5 py-3 text-sm font-medium text-white/80 hover:bg-white/10 transition-colors disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/>
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                </svg>
                Continue with Google
              </button>
              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-white/10" />
                <span className="text-xs text-white/60">or</span>
                <div className="h-px flex-1 bg-white/10" />
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className={mode !== "forgot" ? "mt-3 space-y-4" : "mt-6 space-y-4"}>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              required
              placeholder="you@email.com"
              aria-label="Email"
              autoComplete="email"
              className="w-full rounded-full border border-white/10 bg-white/5 px-5 py-3 text-sm text-white placeholder:text-white/50 outline-none focus:border-white/20 transition-colors"
            />

            {mode !== "forgot" && (
              <input
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                type="password"
                required
                minLength={6}
                placeholder="Password"
                aria-label="Password"
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                className="w-full rounded-full border border-white/10 bg-white/5 px-5 py-3 text-sm text-white placeholder:text-white/50 outline-none focus:border-white/20 transition-colors"
              />
            )}

            <button
              disabled={loading}
              className="w-full rounded-full bg-white px-5 py-3 text-sm font-semibold text-black hover:bg-white/90 transition-colors disabled:opacity-60"
            >
              {buttonLabel}
            </button>
          </form>

          {mode === "signup" && (
            <p className="mt-4 text-center text-xs text-white/60">
              By creating an account, you agree to our{" "}
              <Link href="/terms" className="underline hover:text-white transition-colors">Terms of Service</Link> and{" "}
              <Link href="/privacy" className="underline hover:text-white transition-colors">Privacy Policy</Link>.
            </p>
          )}

          <div className="mt-5 space-y-2 text-center text-sm text-white/60">
            {mode === "login" && (
              <>
                <button
                  onClick={() => { setMode("forgot"); setMsg(null); }}
                  className="block w-full hover:text-white/90 transition-colors"
                >
                  Forgot password?
                </button>
                <button
                  onClick={() => { setMode("signup"); setMsg(null); }}
                  className="block w-full hover:text-white/90 transition-colors"
                >
                  Don&apos;t have an account? <span className="text-white/90">Sign up</span>
                </button>
              </>
            )}
            {mode === "signup" && (
              <button
                onClick={() => { setMode("login"); setMsg(null); }}
                className="block w-full hover:text-white/90 transition-colors"
              >
                Already have an account? <span className="text-white/90">Sign in</span>
              </button>
            )}
            {mode === "forgot" && (
              <button
                onClick={() => { setMode("login"); setMsg(null); }}
                className="block w-full hover:text-white/90 transition-colors"
              >
                &larr; Back to sign in
              </button>
            )}
          </div>
        </div>

        <div className="mt-6 text-center text-sm text-white/60">
          <Link href="/" className="hover:text-white/90 transition-colors">
            &larr; Back to home
          </Link>
        </div>
      </div>
    </div>
  );
}
