"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { supabase } from "@/app/login/supabaseClient";
import { AppNav } from "@/components/AppNav";
import { PLATFORM_LABELS } from "@/components/PlatformIcon";
import { PostResult } from "@/components/uploads/PostResult";
import { track } from "@/lib/funnel";
import { describeFailures, mayBeLiveQuestion, retryPosts } from "@/lib/postActions";
import { RESULT_COLUMNS, checkOnReturn, nextCheckMs, resultState, type ResultRow } from "@/lib/postResult";

const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token ?? null;

/** Opened after someone's first post (/uploads/done?group=...): whether it's out, and if not, why. */
export default function PostDonePage() {
  const [rows, setRows] = useState<ResultRow[] | null>(null);
  const [accountNames, setAccountNames] = useState<Map<string, string>>(new Map());
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  const [stalled, setStalled] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const askingSince = useRef(Date.now());
  const latest = useRef<ResultRow[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const run = useRef(0);
  const recorded = useRef(false);

  const check = useCallback(async () => {
    const mine = ++run.current;
    if (timer.current) clearTimeout(timer.current);
    const group = new URLSearchParams(window.location.search).get("group") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(group)) { setProblem("missing"); return; }
    const token = await getToken();
    if (mine !== run.current) return;
    if (!token) { window.location.href = "/login"; return; }

    // Account names are optional and don't need to be polled with the post.
    if (!latest.current) {
      fetch("/api/platform-accounts", { headers: { Authorization: `Bearer ${token}` } })
        .then((res) => res.json())
        .then((json) => {
          if (!json.ok) return;
          const names = new Map<string, string>();
          for (const a of json.data ?? []) {
            const name = a.profile_name || a.label;
            if (name) names.set(a.id, name);
          }
          setAccountNames(names);
        }).catch(() => {});
    }

    const { data, error } = await supabase.from("scheduled_posts").select(RESULT_COLUMNS).eq("group_id", group).order("provider", { ascending: true });
    if (mine !== run.current) return; // the page closed, or a newer check has started
    if (error) setProblem("failed"); // the last good answer stays on screen
    else if (!data?.length) { latest.current = null; setRows(null); setProblem("missing"); return; }
    else {
      latest.current = data as unknown as ResultRow[];
      setRows(latest.current);
      setProblem(null);
    }

    const now = Date.now();
    const states = (latest.current ?? []).map((r) => resultState(r, now));
    if (!recorded.current && states.length > 0 && states.every((s) => s === "live" || s === "only_you" || s === "failed")) {
      recorded.current = true;
      track(states.every((s) => s === "failed") ? "first_post_failed" : "first_post_live");
    }
    const wait = latest.current ? nextCheckMs(latest.current, askingSince.current, now) : null;
    setStalled(wait === null && states.includes("processing"));
    // Looks again only while the page is in front; coming back to it looks at once (below).
    if (wait !== null) timer.current = setTimeout(() => { if (document.visibilityState === "visible") check(); }, wait);
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !latest.current) return;
      if (checkOnReturn(latest.current, Date.now())) check();
    };
    check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      run.current++;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [check]);

  function checkAgain() {
    askingSince.current = Date.now();
    setStalled(false);
    check();
  }

  async function retry(ids: string[]) {
    setRetrying(true);
    setRetryError(null);
    const nameOf = (id: string) => {
      const provider = latest.current?.find((r) => r.id === id)?.provider ?? "";
      return PLATFORM_LABELS[provider] ?? "The platform";
    };
    const { failed } = await retryPosts(getToken, ids, (id) => confirm(mayBeLiveQuestion(nameOf(id))));
    if (failed.length > 0) setRetryError(`Not retried. ${describeFailures(failed, nameOf)}`);
    recorded.current = false;
    setRetrying(false);
    checkAgain();
  }

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#050505] text-white">
      <AppNav />
      <div className="relative z-10 mx-auto max-w-2xl px-4 pb-20 pt-6 sm:px-6 sm:pt-10">
        {rows ? (
          <PostResult
            rows={rows}
            accountNames={accountNames}
            now={Date.now()}
            stalled={stalled}
            checkFailed={problem === "failed"}
            retrying={retrying}
            retryError={retryError}
            onRetry={retry}
            onCheckAgain={checkAgain}
          />
        ) : problem ? (
          <section role="alert" className="rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6">
            <h1 className="text-[28px] font-semibold tracking-tight sm:text-4xl">{problem === "failed" ? "Couldn't load your post" : "Post not found"}</h1>
            <p className="mt-2 text-sm text-white/70">
              {problem === "failed"
                ? "Your post isn't affected. Check your connection and try again."
                : "It may have been deleted, or it belongs to another account."}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              {problem === "failed" && (
                <button type="button" onClick={checkAgain} className="min-h-12 rounded-full bg-gradient-to-r from-blue-400 to-purple-400 px-6 text-sm font-semibold text-black focus-visible:outline-2 focus-visible:outline-offset-4">
                  Try again
                </button>
              )}
              <Link href="/scheduled" className="flex min-h-[44px] items-center rounded-full border border-white/15 bg-white/5 px-6 text-sm text-white/90 transition-colors hover:bg-white/10">
                Scheduled posts
              </Link>
            </div>
          </section>
        ) : (
          <div className="flex justify-center py-24" role="status">
            <span className="sr-only">Loading your post</span>
            <div className="h-8 w-8 motion-safe:animate-spin rounded-full border-2 border-white/10 border-t-white/60" />
          </div>
        )}
      </div>
    </main>
  );
}
