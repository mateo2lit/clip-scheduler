"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/app/login/supabaseClient";
import { readPinList, type PinList } from "@/lib/pinterestBoardChoice";

export const sectionsKey = (accountId: string, boardId: string) => `${accountId}:${boardId}`;

/** Reads each list once and keeps it. `retry` forgets one, so it is read again. */
function usePinLists(keys: string[], urlFor: (key: string) => string, field: "boards" | "sections") {
  const [lists, setLists] = useState<Record<string, PinList>>({});
  const asked = useRef(new Set<string>());
  const wanted = keys.join(",");

  useEffect(() => {
    for (const key of keys) {
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      (async () => {
        let json: any = null;
        try {
          const { data: sess } = await supabase.auth.getSession();
          const res = await fetch(urlFor(key), { headers: { Authorization: `Bearer ${sess.session?.access_token ?? ""}` } });
          json = await res.json();
        } catch {}
        setLists((prev) => ({ ...prev, [key]: readPinList(json, field) }));
      })();
    }
    // `lists` is here so a list forgotten by retry is asked for again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, lists]);

  const retry = useCallback((key: string) => {
    asked.current.delete(key);
    setLists(({ [key]: _, ...rest }) => rest);
  }, []);
  return { lists, retry };
}

/** The boards of each Pinterest account, by account id. */
export function usePinterestBoards(accountIds: string[]) {
  return usePinLists(accountIds, (id) => `/api/pinterest/boards?accountId=${encodeURIComponent(id)}`, "boards");
}

/** The sections of each chosen board, by sectionsKey. */
export function usePinterestSections(chosen: Array<{ accountId: string; boardId: string }>) {
  return usePinLists(
    chosen.filter((c) => c.boardId).map((c) => sectionsKey(c.accountId, c.boardId)),
    (key) => {
      const [accountId, boardId] = key.split(":");
      return `/api/pinterest/board-sections?boardId=${encodeURIComponent(boardId)}&accountId=${encodeURIComponent(accountId)}`;
    },
    "sections"
  );
}
