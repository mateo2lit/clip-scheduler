"use client";

import { useState } from "react";
import { supabase } from "@/app/login/supabaseClient";

/** Shown while the team's last payment has failed. Only the owner can open billing. */
export function PastDueBanner({ isOwner, className = "" }: { isOwner: boolean; className?: string }) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function updateCard() {
    setOpening(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const res = await fetch("/api/stripe/portal", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}`, "Content-Type": "application/json" },
        body: "{}",
      });
      const json = await res.json().catch(() => ({}));
      if (json.url) {
        window.location.href = json.url;
        return;
      }
      setError("Billing didn't open. Please try again.");
    } catch {
      setError("Billing didn't open. Please try again.");
    }
    setOpening(false);
  }

  return (
    <div
      role="status"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-300 ${className}`}
    >
      <div>
        <p>
          {isOwner
            ? "Your last payment failed. Update your card to keep scheduling."
            : "Your team's last payment failed. Ask the team owner to update the card to keep scheduling."}
        </p>
        {error && <p role="alert" className="mt-1 text-red-400">{error}</p>}
      </div>
      {isOwner && (
        <button
          type="button"
          onClick={updateCard}
          disabled={opening}
          className="shrink-0 rounded-full bg-amber-400 px-4 py-1.5 text-xs font-semibold text-black transition-colors hover:bg-amber-300 disabled:opacity-50"
        >
          {opening ? "Opening..." : "Update card"}
        </button>
      )}
    </div>
  );
}
