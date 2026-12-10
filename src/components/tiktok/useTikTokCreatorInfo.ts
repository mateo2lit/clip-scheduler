"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/app/login/supabaseClient";
import type { TtCreatorInfo } from "@/lib/tiktokChoices";

// Fetch TikTok creator info for each given TikTok account (moved unchanged from the composer).
// Multiple accounts are fetched in parallel; results are cached per-account id so toggling
// a checkbox doesn't refetch what we already have. Each account's failure is tracked
// independently — one bad token shouldn't block the other account's UI.
//
// `rerunOn`: the fetch effect also re-runs when this value's identity changes. The composer
// passes its selectedPlatforms array, so it refetches missing creator info whenever the
// platform selection changes, exactly as it did before this hook existed. Other callers omit it.
export function useTikTokCreatorInfo(
  accountIds: string[],
  enabled: boolean,
  rerunOn?: unknown
): { infoMap: Record<string, TtCreatorInfo>; errorsMap: Record<string, string>; loading: boolean; reset: () => void } {
  const [infoMap, setInfoMap] = useState<Record<string, TtCreatorInfo>>({});
  const [loading, setLoading] = useState(false);
  const [errorsMap, setErrorsMap] = useState<Record<string, string>>({});

  const selectedTtAccountIdsKey = accountIds.join(",");
  useEffect(() => {
    if (!enabled) return;
    const ids = accountIds.filter(Boolean);
    if (ids.length === 0) return;
    const missing = ids.filter((id) => !infoMap[id] && !errorsMap[id]);
    if (missing.length === 0) return;

    let cancelled = false;

    async function fetchAll() {
      setLoading(true);
      try {
        const { data: sess } = await supabase.auth.getSession();
        const token = sess.session?.access_token;
        if (!token) return;

        await Promise.all(
          missing.map(async (accountId) => {
            try {
              const res = await fetch(`/api/tiktok/creator-info?accountId=${encodeURIComponent(accountId)}`, {
                headers: { Authorization: `Bearer ${token}` },
              });
              const json = await res.json();
              if (cancelled) return;
              if (!json.ok) {
                setErrorsMap((prev) => ({ ...prev, [accountId]: json.error || "Failed to load TikTok creator info" }));
                return;
              }
              setInfoMap((prev) => ({ ...prev, [accountId]: json.creator_info }));
            } catch (e: any) {
              if (!cancelled) {
                setErrorsMap((prev) => ({ ...prev, [accountId]: e?.message || "Failed to load TikTok creator info" }));
              }
            }
          })
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchAll();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, rerunOn, selectedTtAccountIdsKey]);

  // Clears the cache so creator info is fetched fresh (the next time the effect runs).
  const reset = useCallback(() => {
    setInfoMap({});
    setErrorsMap({});
  }, []);

  return { infoMap, errorsMap, loading, reset };
}
