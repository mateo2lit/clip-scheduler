"use client";

// Where the "Approved from Claude" email leads: the posts that were approved in a chat, and one button
// that stops those that have not gone out. Opening the page changes nothing.
import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/app/login/supabaseClient";
import { PLATFORM_LABELS, PlatformIcon } from "@/components/PlatformIcon";
import { failureOf, formatLocalTime } from "@/lib/approvalForm";
import type { ApprovedPost, ApprovedView } from "@/lib/services/stopApproved";

const CARD = "rounded-3xl border border-white/10 bg-white/[0.03]";
const PRIMARY = "min-h-12 rounded-full bg-white px-6 py-3 text-sm font-semibold text-black transition-colors hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40";
const SECONDARY = "inline-flex min-h-12 items-center rounded-full border border-white/15 px-6 py-3 text-sm font-semibold text-white/80 transition-colors hover:bg-white/[0.06]";
const STATES: Record<ApprovedPost["state"], string> = {
  scheduled: "Goes out", going_out: "Going out now, too late to stop", posted: "Already posted", failed: "Didn't go out", waiting: "Not approved, so it won't go out",
};

type State = { phase: "loading" } | { phase: "failed"; message: string } | { phase: "ready"; view: ApprovedView; stopped: number | null };

export default function StopPage({ params: pending }: { params: Promise<{ groupId: string }> }) {
  const params = use(pending);
  const [state, setState] = useState<State>({ phase: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const call = useCallback(async (method: "GET" | "POST"): Promise<{ view?: ApprovedView & { stopped?: number }; message?: string } | null> => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    const login = () => {
      window.location.href = "/login?redirect=" + encodeURIComponent(window.location.pathname);
      return null;
    };
    if (!token) return login();
    const failed = "Couldn't reach ClipDash. Check your connection and try again.";
    try {
      const res = await fetch(`/api/approvals/${encodeURIComponent(params.groupId)}/stop`, { method, headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) return { view: json.data };
      if (res.status === 404) return { message: "There is nothing to stop here. The posts may have been removed, or they belong to another ClipDash login." };
      const failure = failureOf(res.status, json);
      if (failure.kind === "signed_out") return login();
      return { message: failure.kind === "message" ? failure.message : failed };
    } catch {
      return { message: failed };
    }
  }, [params.groupId]);

  const load = useCallback(async () => {
    const r = await call("GET");
    if (r) setState(r.view ? { phase: "ready", view: r.view, stopped: null } : { phase: "failed", message: r.message! });
  }, [call]);
  useEffect(() => { void load(); }, [load]);

  async function stop() {
    setBusy(true);
    setError(null);
    const r = await call("POST");
    if (r?.view) setState({ phase: "ready", view: r.view, stopped: r.view.stopped ?? 0 });
    else if (r) setError(r.message ?? null);
    setBusy(false);
  }

  if (state.phase === "loading") return <Shell><p className="text-sm text-white/60" role="status">Loading your posts…</p></Shell>;
  if (state.phase === "failed") {
    return (
      <Shell>
        <p className={`${CARD} p-5 text-sm text-white/80`} role="alert">{state.message}</p>
        <Link href="/scheduled" className={SECONDARY}>See your scheduled posts</Link>
      </Shell>
    );
  }
  const { posts } = state.view;
  const left = posts.filter((p) => p.state === "scheduled").length;
  const waiting = posts.some((p) => p.state === "waiting");
  return (
    <Shell>
      <ul className={`${CARD} divide-y divide-white/5`}>
        {posts.map((p) => (
          <li key={p.post_id} className="flex items-start gap-3 p-4 sm:p-5">
            <PlatformIcon provider={p.platform} className="mt-0.5 h-5 w-5 shrink-0 text-white/70" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-white/90">{PLATFORM_LABELS[p.platform] ?? p.platform} <span className="font-normal text-white/60">{p.account}</span></p>
              {p.title && <p className="mt-0.5 break-words text-sm text-white/70">{p.title}</p>}
              <p className="mt-1 text-xs text-white/60">
                {STATES[p.state]}{p.state === "scheduled" && p.scheduled_for ? ` ${formatLocalTime(p.scheduled_for)}` : ""}
                {p.post_url && <> · <a href={p.post_url} target="_blank" rel="noopener noreferrer" className="text-blue-300 underline underline-offset-2">View it</a></>}
              </p>
            </div>
          </li>
        ))}
      </ul>
      <div role="status">
        {state.stopped !== null && (
          <p className="text-sm text-white/85">
            {state.stopped > 0 ? `Stopped ${state.stopped === 1 ? "1 post" : `${state.stopped} posts`}. Nothing is deleted: ${state.stopped === 1 ? "it waits" : "they wait"} for your approval again.` : "There was nothing left to stop."}
          </p>
        )}
      </div>
      {error && <p className="text-sm text-red-300" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-3">
        {left > 0 && <button type="button" className={PRIMARY} disabled={busy} onClick={() => void stop()}>{busy ? "Stopping…" : left === 1 ? "Stop this post" : `Stop these ${left} posts`}</button>}
        {waiting && <Link href={`/approve/${encodeURIComponent(params.groupId)}`} className={SECONDARY}>Review the waiting posts</Link>}
        <Link href="/scheduled" className={SECONDARY}>See your scheduled posts</Link>
      </div>
      <p className="text-xs leading-relaxed text-white/60">
        Did someone or something else approve these? Turn off approving in the chat, or disconnect the app, in <Link href="/settings?tab=api" className="underline underline-offset-2 hover:text-white">Settings, under AI &amp; API</Link>.
      </p>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-[#050505] px-4 py-8 text-white sm:py-12">
      <div className="mx-auto max-w-2xl space-y-5">
        <h1 className="text-2xl font-semibold">Approved posts</h1>
        {children}
      </div>
    </main>
  );
}
