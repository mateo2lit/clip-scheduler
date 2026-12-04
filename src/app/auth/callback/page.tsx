// src/app/auth/callback/page.tsx
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../../login/supabaseClient";
import { sessionIsFresh } from "@/lib/authLinks";
import { trackOnce } from "@/lib/analytics";

// GA4 sign_up. after-signup answers is_new only when it creates the user's team, and trackOnce
// keeps the two code paths below from both sending it.
function trackSignUp(session: { user: { id: string; app_metadata?: { provider?: string } } }) {
  trackOnce(`sign_up:${session.user.id}`, "sign_up", {
    method: session.user.app_metadata?.provider,
  });
}

export default function AuthCallbackPage() {
  const router = useRouter();
  const [msg, setMsg] = useState("Finishing sign-in...");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const { data: listener } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (event === "PASSWORD_RECOVERY") {
          // Supabase detected a recovery token — send to reset form
          router.replace("/reset-password");
          return;
        }

        if (event === "SIGNED_IN" && session) {
          // Ensure the user has a team (idempotent)
          try {
            const r = await fetch("/api/auth/after-signup", {
              method: "POST",
              headers: { Authorization: `Bearer ${session.access_token}` },
            });
            const json = await r.json().catch(() => ({}));
            if (json.is_new) trackSignUp(session);
            router.replace(json.is_new ? "/onboarding" : "/dashboard");
          } catch {
            router.replace("/dashboard");
          }
        }
      }
    );

    // Fallback: if no auth event fires within 5 seconds, check session manually
    const fallbackTimer = setTimeout(async () => {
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
        try {
          const r2 = await fetch("/api/auth/after-signup", {
            method: "POST",
            headers: { Authorization: `Bearer ${data.session.access_token}` },
          });
          const json2 = await r2.json().catch(() => ({}));
          if (json2.is_new) trackSignUp(data.session);
          router.replace(json2.is_new ? "/onboarding" : "/dashboard");
        } catch {
          router.replace("/dashboard");
        }
      } else {
        setMsg("Session expired. Redirecting to login...");
        setTimeout(() => router.replace("/login"), 1500);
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
        <h1 className="text-xl font-semibold">{failed ? "Link didn't work" : "Working..."}</h1>
        <p className="mt-2 text-sm text-white/50">{msg}</p>
        {failed && (
          <a href="/login" className="mt-4 inline-block text-sm text-blue-400 hover:text-blue-300">Go to login</a>
        )}
      </div>
    </main>
  );
}
