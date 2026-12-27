// src/app/reset-password/page.tsx
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../login/supabaseClient";
import { LogoLink } from "@/components/LogoLink";
import { resetPassword } from "@/lib/oauth/passwordReset";

export default function ResetPasswordPage() {
  const router = useRouter();

  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [canSkip, setCanSkip] = useState(false);

  useEffect(() => {
    const init = async () => {
      setError(null);

      // If user landed here from a recovery link, session should be available
      const { data, error } = await supabase.auth.getSession();
      if (error) {
        setError(error.message);
      } else if (!data.session) {
        setError("No recovery session found. Please request a new reset email from the login page.");
      }

      setReady(true);
    };

    init();
  }, []);

  /** `skipApps`: go on although the connected AI apps could not be disconnected. */
  const change = async (skipApps: boolean) => {
    setError(null);
    setOk(null);
    setCanSkip(false);

    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      // The AI apps first, then the password.
      const result = await resetPassword(password, { skipApps });
      if (!result.ok) {
        setError(result.message);
        setCanSkip(result.canSkip === true);
        return;
      }
      setOk(`${result.message}Redirecting to login...`);
      setTimeout(() => router.push("/login"), result.message.includes("AI app") ? 4000 : 900);
    } catch (err: any) {
      setError(err?.message ?? "Failed to update password.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen w-full flex-col items-center justify-center bg-[#050505] p-6 text-white">
      <LogoLink className="mb-8 inline-flex items-center justify-center" />
      <div
        className="w-full max-w-sm rounded-2xl border border-white/10 bg-white/[0.02] p-8"
        style={{ position: "relative", zIndex: 999999, pointerEvents: "auto" }}
      >
        <h1 className="text-center text-2xl font-bold tracking-tight">Reset password</h1>
        <p className="mt-2 text-center text-sm text-white/60">
          Set a new password for your account.
        </p>

        {!ready ? (
          <p className="mt-6 text-center text-sm text-white/60">Loading...</p>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void change(false); }} className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="new-password" className="block text-sm font-medium text-white/80">New password</label>
              <input
                id="new-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-full border border-white/10 bg-white/5 px-5 py-3 text-sm text-white outline-none transition-colors focus:border-white/20"
                autoComplete="new-password"
                required
                minLength={6}
                style={{ pointerEvents: "auto", position: "relative", zIndex: 999999 }}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="confirm-password" className="block text-sm font-medium text-white/80">Confirm password</label>
              <input
                id="confirm-password"
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="w-full rounded-full border border-white/10 bg-white/5 px-5 py-3 text-sm text-white outline-none transition-colors focus:border-white/20"
                autoComplete="new-password"
                required
                minLength={6}
                style={{ pointerEvents: "auto", position: "relative", zIndex: 999999 }}
              />
            </div>

            {/* Always in the page, so a new message is read out */}
            <div role="alert">
              {error && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
                  {error}
                </div>
              )}
            </div>
            <div role="status">
              {ok && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">
                  {ok}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-full bg-white px-5 py-3 text-sm font-semibold text-black transition-colors hover:bg-white/90 disabled:opacity-60"
              style={{ pointerEvents: "auto", position: "relative", zIndex: 999999 }}
            >
              {loading ? "Updating..." : canSkip ? "Try again" : "Update password"}
            </button>
            {canSkip && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void change(true)}
                className="w-full rounded-full border border-white/15 px-5 py-3 text-sm font-semibold text-white/80 transition-colors hover:bg-white/[0.06] disabled:opacity-60"
                style={{ pointerEvents: "auto", position: "relative", zIndex: 999999 }}
              >
                Change it anyway
              </button>
            )}
          </form>
        )}
      </div>
    </main>
  );
}
