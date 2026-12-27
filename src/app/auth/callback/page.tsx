// src/app/auth/callback/page.tsx
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../../login/supabaseClient";
import { safeRedirectPath, sessionIsFresh } from "@/lib/authLinks";
import { afterSignInDestination, isConsentPath, loginUrl, signInProblem } from "@/lib/signInFlow";
import { track } from "@/lib/funnel";
import { readSignupSource } from "@/lib/signupSource";

export default function AuthCallbackPage() {
  const router = useRouter();
  const [msg, setMsg] = useState("Finishing sign-in...");
  const [failed, setFailed] = useState(false);
  const [backToLogin, setBackToLogin] = useState("/login");

  useEffect(() => {
    let finishing = false;

    // Google was cancelled or refused: say so at once, and keep the page the person was on their way to.
    const asked = safeRedirectPath(new URLSearchParams(window.location.search).get("next"));
    const login = loginUrl(asked === "/reset-password" ? null : asked);
    setBackToLogin(login);
    const problem = signInProblem(window.location.search, window.location.hash);
    if (problem) {
      setFailed(true);
      setMsg(problem);
      return;
    }

    /** Makes sure the user has a team (idempotent), then moves on. Runs once per visit. */
    async function finish(accessToken: string) {
      if (finishing) return;
      finishing = true;
      let isNew = false;
      let pendingInvites = 0;
      try {
        const r = await fetch("/api/auth/after-signup", {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ signup_source: readSignupSource() }),
        });
        const json = await r.json().catch(() => ({}));
        isNew = Boolean(json.is_new);
        pendingInvites = Number(json.pending_invites) || 0;
      } catch {
        // Non-fatal: the next page sets the team up.
      }
      if (isNew) track("sign_up");
      const next = safeRedirectPath(new URLSearchParams(window.location.search).get("next"));
      const to = afterSignInDestination({ next, isNew, pendingInvites });
      if (isConsentPath(to)) window.location.assign(to); // a full page load: analytics stays out of that page
      else router.replace(to);
    }

    const { data: listener } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (event === "PASSWORD_RECOVERY") {
          // Supabase detected a recovery token — send to reset form
          router.replace("/reset-password");
          return;
        }

        if (event === "SIGNED_IN" && session) {
          await finish(session.access_token);
        }
      }
    );

    // Fallback: if no auth event fires within 5 seconds, check session manually
    const fallbackTimer = setTimeout(async () => {
      if (finishing) return;
      const hash = window.location.hash || "";
      const params = new URLSearchParams(window.location.search);

      // Check hash or query params for recovery type
      if (hash.includes("type=recovery") || params.get("next") === "/reset-password") {
        router.replace("/reset-password");
        return;
      }

      const { data } = await supabase.auth.getSession();

      // A ?code= link only works in the browser that asked for it. If it couldn't be
      // used, an older sign-in may still be here; don't pretend the link worked.
      const hadCode = params.has("code");
      if (hadCode && !sessionIsFresh(data.session?.user?.last_sign_in_at)) {
        setFailed(true);
        setMsg("This link couldn't be used. Links only work in the browser you requested them from and expire after an hour. Request a new one from the login page.");
        return;
      }

      if (data.session) {
        await finish(data.session.access_token);
      } else {
        setMsg("Session expired. Redirecting to login...");
        setTimeout(() => router.replace(login), 1500);
      }
    }, 5000);

    return () => {
      listener.subscription.unsubscribe();
      clearTimeout(fallbackTimer);
    };
  }, [router]);

  return (
    <main className="min-h-screen w-full flex items-center justify-center p-6 bg-[#050505]">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/[0.02] p-6 text-white">
        <h1 className="text-xl font-semibold">{failed ? "Sign-in didn't finish" : "Working..."}</h1>
        <p className="mt-2 text-sm text-white/50">{msg}</p>
        {failed && (
          <a href={backToLogin} className="mt-4 inline-block text-sm text-blue-400 hover:text-blue-300">Go to login</a>
        )}
      </div>
    </main>
  );
}
