"use client";

// The approval page: /approve/<groupId>. The person who connected the accounts sees exactly what an
// AI assistant prepared (video, text as it will be published, time, settings), can change the text
// and the AI-generated label, makes the choices the platforms require of a person (TikTok's settings;
// YouTube privacy and made-for-kids and the Pinterest board, with the assistant's values as
// suggestions), then approves all or some of the posts, or removes them. The server re-checks everything
// (src/lib/services/approvals.ts). The page's rules live in src/lib/approvalForm.ts.
//
// Server strings are rendered as text only. The signed preview URL is used as the video's src and
// is never logged or stored.
import { use, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle, Clock, WarningCircle } from "@phosphor-icons/react/dist/ssr";
import { supabase } from "@/app/login/supabaseClient";
import { LogoLink } from "@/components/LogoLink";
import { PLATFORM_COLORS, PLATFORM_LABELS, PlatformIcon } from "@/components/PlatformIcon";
import { YouTubeUploadNotice } from "@/components/YouTubeUploadNotice";
import { Toggle } from "@/components/uploads/Toggle";
import { TikTokPublishControls } from "@/components/tiktok/TikTokPublishControls";
import { useTikTokCreatorInfo } from "@/components/tiktok/useTikTokCreatorInfo";
import {
  PREVIEW_OK,
  REFRESHED_NOTICE,
  REJECT_CONFIRM,
  NOTHING_CHOSEN,
  YOUTUBE_PRIVACY_OPTIONS,
  accountText,
  afterRefetch,
  approvalReducer,
  boardChoice,
  boardsFailure,
  buildApproveRequest,
  confirmAccepted,
  failureOf,
  goesOutText,
  hasUnsavedText,
  includedRows,
  needsRefresh,
  previewErrored,
  previewProblem,
  previewRefetchNow,
  previewRefetched,
  refreshTickAllowed,
  rowProblem,
  settingsList,
  videoDurationFor,
  whenText,
  withEdit,
  withTikTokPatch,
  withoutRows,
  youtubeChoice,
  type ApprovalFailure,
  type ApprovalPageState,
  type FormState,
  type Measured,
  type PreviewState,
  type RowFormState,
  type TimeOptions,
  type YouTubePrivacy,
} from "@/lib/approvalForm";
import { EMPTY_TIKTOK_CHOICES, aggregateCreatorInfo, type TtCreatorInfo } from "@/lib/tiktokChoices";
import type { ApprovalRowView, ApprovalUpload, ApprovalView, ApproveResult, EditResult, RejectResult } from "@/lib/services/approvals";

type Answer<T> = { ok: true; data: T } | { ok: false; failure: ApprovalFailure };

/** Calls a website approval route with the session's token. */
async function callApproval<T>(path: string, method: "GET" | "POST" | "PATCH" = "GET", body?: unknown): Promise<Answer<T>> {
  const { data: sess } = await supabase.auth.getSession();
  const token = sess.session?.access_token;
  if (!token) return { ok: false, failure: { kind: "signed_out" } };
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
  } catch {
    return { ok: false, failure: failureOf(0, null) };
  }
  const json: unknown = await res.json().catch(() => null);
  if (res.ok && json && typeof json === "object" && (json as { ok?: unknown }).ok === true) {
    return { ok: true, data: (json as { data: T }).data };
  }
  return { ok: false, failure: failureOf(res.status, json) };
}

function goToLogin() {
  window.location.href = "/login?redirect=" + encodeURIComponent(window.location.pathname + window.location.search);
}

const platformName = (p: string) => PLATFORM_LABELS[p] ?? p;
const rowLabel = (row: ApprovalRowView) => `${platformName(row.platform)} (${accountText(row.account)})`;
const APPROVE_LABEL = "Approve and schedule";

const card = "rounded-3xl border border-white/10 bg-white/[0.03]";
const primaryButton =
  "min-h-12 rounded-full bg-white px-6 py-3 text-sm font-semibold text-black transition-colors hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40";
const secondaryButton =
  "min-h-12 rounded-full border border-white/15 px-6 py-3 text-sm font-semibold text-white/80 transition-colors hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40";
const smallButton =
  "min-h-11 rounded-full border border-white/15 px-4 py-2 text-sm font-medium text-white/80 transition-colors hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40";
const textField = "w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40";
const sectionLabel = "text-xs font-semibold uppercase tracking-wider text-white/50";

export default function ApprovePage({ params: pending }: { params: Promise<{ groupId: string }> }) {
  const params = use(pending);
  const groupId = params.groupId;
  const [state, dispatch] = useReducer(approvalReducer, { phase: "loading" });
  // Choices live only in this page's memory and are never stored. Only what the API may suggest is pre-filled (row.suggested).
  const [form, setForm] = useState<FormState>({});
  const viewRef = useRef<ApprovalView | null>(null);
  const loadedAt = useRef(0);
  const stateRef = useRef<ApprovalPageState>(state);
  stateRef.current = state;
  const timeOpts = useMemo<TimeOptions>(() => ({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }), []);
  // The preview's own length (TikTok's limit), its load state, and whether it is playing.
  const [measured, setMeasured] = useState<{ uploadId: string; seconds: number } | null>(null);
  const [previewState, setPreviewState] = useState<PreviewState>(PREVIEW_OK);
  const previewRef = useRef<PreviewState>(previewState);
  previewRef.current = previewState;
  const playing = useRef(false);
  // A preview re-fetch a video error asked for, waiting until nothing is in flight (previewRefetchNow).
  const pendingRefetch = useRef(false);

  /**
   * Fetches the view. "refetch" (after a 409, or to renew the preview URL): the same
   * content_version keeps the choices; a different one clears them and asks for a fresh review.
   */
  const load = useCallback(
    async (mode: "initial" | "refetch", notice?: string | null) => {
      const answer = await callApproval<ApprovalView>(`/api/approvals/${encodeURIComponent(groupId)}`);
      if (!answer.ok) {
        dispatch(mode === "refetch" ? { type: "action_failed", failure: answer.failure } : { type: "load_failed", failure: answer.failure });
        return;
      }
      const before = viewRef.current;
      const view = answer.data;
      pendingRefetch.current = false; // this fetch brought a fresh preview URL
      const { contentChanged, changed } = afterRefetch(before, view, {});
      viewRef.current = view;
      loadedAt.current = Date.now();
      playing.current = false;
      setForm((prev) => afterRefetch(before, view, prev).state);
      setPreviewState((p) => previewRefetched(p, view.upload?.preview_url ?? null));
      if (mode === "initial") dispatch({ type: "loaded", view });
      else dispatch({ type: "loaded", view, contentChanged, changed, notice: contentChanged ? undefined : notice });
    },
    [groupId],
  );

  /** Fetches the view again for a fresh preview URL. Never approves anything by itself. */
  const refresh = useCallback(
    async (notice?: string | null) => {
      const s = stateRef.current;
      if (s.phase !== "ready" || s.busy) return;
      dispatch({ type: "refresh_started" });
      await load("refetch", notice);
    },
    [load],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!data.session) {
        goToLogin();
        return;
      }
      await load("initial");
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  useEffect(() => {
    if (state.phase === "signed_out") goToLogin();
  }, [state.phase]);

  const view = state.phase === "ready" ? state.view : null;

  // Renew the signed preview URL before it expires; a tick is skipped while the video plays or the
  // reject confirmation is open (Approve re-fetches on demand).
  const hasView = view !== null;
  useEffect(() => {
    if (!hasView) return;
    const timer = window.setInterval(() => {
      if (needsRefresh(loadedAt.current, Date.now()) && refreshTickAllowed(stateRef.current, playing.current)) void refresh();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [hasView, refresh]);

  const measuredNow: Measured = { videoDuration: measured && view?.upload && measured.uploadId === view.upload.id ? measured.seconds : null };
  const onVideoMetadata = useCallback((seconds: number) => {
    setPreviewState(PREVIEW_OK);
    const uploadId = viewRef.current?.upload?.id;
    if (uploadId && Number.isFinite(seconds) && seconds > 0) setMeasured({ uploadId, seconds });
  }, []);
  const onVideoError = useCallback(
    (url: string) => {
      playing.current = false;
      // Fetch the view once (the signed URL may have expired); a second failure means this browser can't play it.
      const next = previewErrored(previewRef.current, url, viewRef.current?.upload?.preview_url ?? null);
      previewRef.current = next.state;
      setPreviewState(next.state);
      if (next.refetch) {
        pendingRefetch.current = true;
        if (previewRefetchNow(true, stateRef.current)) {
          pendingRefetch.current = false;
          void refresh();
        }
      }
    },
    [refresh],
  );
  // Runs a deferred preview re-fetch once the approve/reject in flight or the reject confirmation is over.
  useEffect(() => {
    if (previewRefetchNow(pendingRefetch.current, state)) {
      pendingRefetch.current = false;
      void refresh();
    }
  }, [state, refresh]);
  const onVideoPlaying = useCallback((isPlaying: boolean) => {
    playing.current = isPlaying;
  }, []);
  const preview = view ? previewProblem(view, previewState) : null;

  // Creator info for every TikTok account in the group (one choice set per TikTok row).
  const tiktokAccountIds = useMemo(
    () => (view ? [...new Set(view.rows.filter((r) => r.needs.includes("tiktok")).map((r) => r.account.id))] : []),
    [view],
  );
  const [ttRetry, setTtRetry] = useState(0);
  const tt = useTikTokCreatorInfo(tiktokAccountIds, tiktokAccountIds.length > 0, ttRetry);
  const ttReset = tt.reset;
  const retryCreatorInfo = useCallback(() => {
    ttReset();
    setTtRetry((n) => n + 1);
  }, [ttReset]);

  const measuredSeconds = measuredNow.videoDuration ?? null;
  const request = useMemo(
    () => (view ? buildApproveRequest(view, form, tt.infoMap, tt.errorsMap, { videoDuration: measuredSeconds }) : null),
    [view, form, tt.infoMap, tt.errorsMap, measuredSeconds],
  );

  const setRow = useCallback((postId: string, update: (prev: RowFormState) => RowFormState) => {
    setForm((f) => ({ ...f, [postId]: update(f[postId] ?? {}) }));
  }, []);

  // Why the last change to one post was refused, shown on that post.
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  /** Goes on with a view the server's answer made: never a silent re-fetch, so anything else that changed is caught on approve. */
  const showView = useCallback((next: ApprovalView, notice?: string) => {
    viewRef.current = next;
    dispatch({ type: "view_updated", view: next, notice });
    if (notice) window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  /** Runs one change to a single post. A post that changed meanwhile reloads the page's view, as approve does. */
  async function changeOne<T>(postId: string, path: string, method: "POST" | "PATCH", change: (view: ApprovalView) => unknown, done: (view: ApprovalView, data: T) => void) {
    const current = viewRef.current;
    if (state.phase !== "ready" || state.busy || !current) return;
    setRowErrors((e) => ({ ...e, [postId]: "" }));
    dispatch({ type: "edit_started" });
    const answer = await callApproval<T>(`/api/approvals/${encodeURIComponent(groupId)}/${path}`, method, change(current));
    if (answer.ok) {
      done(current, answer.data);
      return;
    }
    if (answer.failure.kind === "message") {
      setRowErrors((e) => ({ ...e, [postId]: answer.failure.kind === "message" ? answer.failure.message : "" }));
      dispatch({ type: "edit_refused" });
      return;
    }
    dispatch({ type: "action_failed", failure: answer.failure });
    if (answer.failure.kind === "changed") await load("refetch");
  }

  const editPost = (postId: string, change: { title?: string; caption?: string; ai_generated?: boolean }) =>
    changeOne<EditResult>(postId, `posts/${encodeURIComponent(postId)}`, "PATCH", (v) => ({ content_version: v.content_version, ...change }), (v, edit) => {
      if (change.caption !== undefined) setRow(postId, ({ draft: _saved, ...rest }) => rest);
      showView(withEdit(v, edit));
    });

  const removePost = (row: ApprovalRowView) =>
    changeOne<RejectResult>(row.post_id, "reject", "POST", () => ({ post_ids: [row.post_id] }), (v, result) => {
      const rest = withoutRows(v, [row.post_id], result.remaining_content_version);
      if (rest) showView(rest, `Removed: ${rowLabel(row)}. It won't be posted.`);
      else dispatch({ type: "reject_succeeded" });
    });

  async function approve() {
    if (state.phase !== "ready" || state.busy || !request || request.problems.length > 0 || preview || includedRows(state.view, form).length === 0) return;
    // The preview URL is about to expire: refresh first and let the person approve again.
    if (needsRefresh(loadedAt.current, Date.now())) {
      await refresh(REFRESHED_NOTICE);
      return;
    }
    dispatch({ type: "approve_started" });
    const answer = await callApproval<ApproveResult>(`/api/approvals/${encodeURIComponent(groupId)}/approve`, "POST", request.body);
    if (answer.ok) {
      const { approved, remaining_content_version } = answer.data;
      const rest = withoutRows(state.view, approved, remaining_content_version);
      if (rest) {
        const done = state.view.rows.filter((r) => approved.includes(r.post_id)).map(rowLabel).join(", ");
        // What is left was left out of this approval; it is now all there is to approve.
        setForm((f) => Object.fromEntries(rest.rows.map((r) => [r.post_id, { ...f[r.post_id], skipped: false }])));
        showView(rest, `Scheduled: ${done}. The rest still waits for you below.`);
      } else dispatch({ type: "approve_succeeded", result: answer.data });
      return;
    }
    dispatch({ type: "action_failed", failure: answer.failure });
    if (answer.failure.kind === "changed") await load("refetch");
  }

  // The reject confirmation: when it opened, and focus moved to "Keep them" on open and back to
  // Reject on close.
  const rejectOpenedAt = useRef<number | null>(null);
  const keepButton = useRef<HTMLButtonElement | null>(null);
  const rejectButton = useRef<HTMLButtonElement | null>(null);
  const confirming = state.phase === "ready" && state.confirmingReject;
  const wasConfirming = useRef(false);
  useEffect(() => {
    if (confirming) keepButton.current?.focus();
    else if (wasConfirming.current) {
      rejectOpenedAt.current = null;
      rejectButton.current?.focus();
    }
    wasConfirming.current = confirming;
  }, [confirming]);

  async function reject() {
    if (state.phase !== "ready" || state.busy || !state.confirmingReject) return;
    dispatch({ type: "reject_started" });
    const answer = await callApproval<unknown>(`/api/approvals/${encodeURIComponent(groupId)}/reject`, "POST");
    dispatch(answer.ok ? { type: "reject_succeeded" } : { type: "action_failed", failure: answer.failure });
  }

  let body: React.ReactNode;
  switch (state.phase) {
    case "loading":
    case "signed_out":
      body = <p className="py-16 text-center text-sm text-white/50">Loading what is waiting for your approval…</p>;
      break;
    case "not_found":
      body = (
        <StatusCard icon={<WarningCircle className="mx-auto h-10 w-10 text-white/60" weight="duotone" />} title="Nothing waiting here">
          <p className="mt-2 text-sm text-white/60">It may already be approved, rejected or expired.</p>
        </StatusCard>
      );
      break;
    case "failed":
      body = (
        <StatusCard icon={<WarningCircle className="mx-auto h-10 w-10 text-red-400" weight="duotone" />} title="Couldn't load this page">
          <p className="mt-2 text-sm text-white/70">{state.message}</p>
          <button type="button" onClick={() => void load("initial")} className={`mt-6 ${primaryButton}`}>
            Try again
          </button>
        </StatusCard>
      );
      break;
    case "rejected":
      body = (
        <StatusCard icon={<CheckCircle className="mx-auto h-10 w-10 text-white/50" weight="duotone" />} title="Rejected">
          <p className="mt-2 text-sm text-white/60">Nothing will be posted. The video isn&apos;t deleted now.</p>
        </StatusCard>
      );
      break;
    case "approved":
      body = <ApprovedCard view={state.view} result={state.result} timeOpts={timeOpts} />;
      break;
    case "ready": {
      const v = state.view;
      const rows = v.rows;
      const problems = request?.problems ?? [];
      const included = includedRows(v, form);
      const blocked = problems.length > 0 || preview !== null || included.length === 0;
      const rowById = new Map(rows.map((r) => [r.post_id, r]));
      body = (
        <div className="space-y-5">
          <header>
            <h1 className="text-2xl font-bold tracking-tight">Review before publishing</h1>
            <p className="mt-2 text-sm text-white/60">
              {v.created_by.key_name ? (
                <>
                  Prepared by {v.created_by.app ? "" : "API key "}<span className="text-white/85">&ldquo;{v.created_by.key_name}&rdquo;</span>.{" "}
                </>
              ) : v.created_by.source !== "web" ? (
                "Prepared through the ClipDash API. "
              ) : null}
              Nothing is posted until you approve.
            </p>
            {timeOpts.timeZone && <p className="mt-1 text-xs text-white/60">Times are shown in your time zone ({timeOpts.timeZone}).</p>}
          </header>

          {state.notice && (
            <p role="status" className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              {state.notice}
            </p>
          )}

          <VideoPreview upload={v.upload} problem={preview} onMetadata={onVideoMetadata} onError={onVideoError} onPlaying={onVideoPlaying} />

          {rows.map((row) => (
            <RowCard
              key={row.post_id}
              view={v}
              row={row}
              rowState={form[row.post_id]}
              setRow={setRow}
              changed={state.changed.includes(row.post_id)}
              problem={rowProblem(v, row, form[row.post_id], tt.infoMap, tt.errorsMap, measuredNow)}
              videoDuration={measuredSeconds}
              creatorInfo={tt.infoMap[row.account.id] ?? null}
              infoMap={tt.infoMap}
              creatorError={tt.errorsMap[row.account.id] ?? null}
              creatorLoading={tt.loading}
              onRetryCreatorInfo={retryCreatorInfo}
              timeOpts={timeOpts}
              several={rows.length > 1}
              busy={state.busy !== null}
              error={rowErrors[row.post_id] || null}
              onEdit={(change) => void editPost(row.post_id, change)}
              onRemove={() => void removePost(row)}
            />
          ))}

          <section className={`${card} space-y-4 p-5`}>
            {blocked && (
              <div>
                <p className="text-sm font-medium text-white/80">Before you can approve:</p>
                <ul className="mt-2 space-y-1.5">
                  {preview && <li className="text-sm text-amber-300/90">{preview}</li>}
                  {included.length === 0 && <li className="text-sm text-amber-300/90">{NOTHING_CHOSEN}</li>}
                  {problems.map((p) => {
                    const r = rowById.get(p.post_id);
                    return (
                      <li key={p.post_id} className="text-sm text-amber-300/90">
                        {r ? `${rowLabel(r)}: ` : ""}
                        {p.message}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {state.error && (
              <p role="alert" className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-200">
                {state.error}
              </p>
            )}
            {state.confirmingReject ? (
              <div className="space-y-3">
                <p className="text-sm text-white/85">{REJECT_CONFIRM}</p>
                <ul className="space-y-1 text-sm text-white/70">
                  {rows.map((r) => (
                    <li key={r.post_id}>{rowLabel(r)}</li>
                  ))}
                </ul>
                {/* The safe button comes first, where the Reject button was. */}
                <div className="flex flex-col gap-3 sm:flex-row">
                  <button
                    ref={keepButton}
                    type="button"
                    onClick={() => dispatch({ type: "reject_cancelled" })}
                    disabled={state.busy !== null}
                    className={secondaryButton}
                  >
                    Keep them
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      // A tap within 500 ms of opening is the second half of a double tap on Reject.
                      if (confirmAccepted(rejectOpenedAt.current, Date.now())) void reject();
                    }}
                    disabled={state.busy !== null}
                    className="min-h-12 rounded-full bg-red-500 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {state.busy === "reject" ? "Rejecting…" : "Yes, delete them"}
                  </button>
                </div>
              </div>
            ) : (
              <>
              {included.some((r) => r.platform === "youtube") && <YouTubeUploadNotice buttonLabel={APPROVE_LABEL} />}
              <div className="flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={() => void approve()}
                  disabled={blocked || state.busy !== null}
                  className={`${primaryButton} sm:flex-1`}
                >
                  {state.busy === "approve" ? "Approving…" : state.busy === "reload" ? "Reloading…" : state.busy === "edit" ? "Saving…" : included.length > 0 && included.length < rows.length ? `${APPROVE_LABEL} ${included.length} of ${rows.length}` : APPROVE_LABEL}
                </button>
                <button
                  ref={rejectButton}
                  type="button"
                  onClick={() => {
                    rejectOpenedAt.current = Date.now();
                    dispatch({ type: "reject_asked" });
                  }}
                  disabled={state.busy !== null}
                  className={secondaryButton}
                >
                  {rows.length > 1 ? "Reject all" : "Reject"}
                </button>
              </div>
              </>
            )}
          </section>
        </div>
      );
      break;
    }
  }

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <nav className="border-b border-white/5">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-4 sm:px-6">
          <LogoLink className="flex items-center" />
          <Link href="/scheduled" className="flex min-h-11 items-center text-sm text-white/50 transition-colors hover:text-white/80">
            Scheduled
          </Link>
        </div>
      </nav>
      <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
        {body}
      </div>
    </main>
  );
}

function StatusCard({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className={`${card} p-8 text-center`}>
      {icon}
      <h1 className="mt-4 text-2xl font-bold tracking-tight">{title}</h1>
      {children}
      <div className="mt-6">
        <Link href="/scheduled" className="inline-flex min-h-11 items-center text-sm text-white/60 underline underline-offset-4 hover:text-white/90">
          Go to Scheduled
        </Link>
      </div>
    </div>
  );
}

function ApprovedCard({ view, result, timeOpts }: { view: ApprovalView; result: ApproveResult; timeOpts: TimeOptions }) {
  const approved = view.rows.filter((r) => result.approved.includes(r.post_id));
  const now = Date.now();
  return (
    <div className={`${card} p-6 sm:p-8`}>
      <div className="text-center">
        <CheckCircle className="mx-auto h-10 w-10 text-emerald-400" weight="duotone" />
        <h1 className="mt-4 text-2xl font-bold tracking-tight">Scheduled</h1>
        <p className="mt-2 text-sm text-white/60">ClipDash posts each one at the time below.</p>
      </div>
      <ul className="mt-6 divide-y divide-white/5">
        {approved.map((r) => (
          <li key={r.post_id} className="flex items-start gap-3 py-3">
            <PlatformIcon provider={r.platform} className="mt-0.5 h-5 w-5 shrink-0" style={{ color: PLATFORM_COLORS[r.platform] }} />
            <div className="min-w-0">
              <p className="text-sm text-white/85">{rowLabel(r)}</p>
              <p className="text-sm text-white/55">{goesOutText(result.scheduled_for[r.post_id], now, timeOpts)}</p>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-6 text-center">
        <Link href="/scheduled" className={`inline-flex items-center ${primaryButton}`}>
          See it on the Scheduled page
        </Link>
      </div>
    </div>
  );
}

/**
 * Muted, paused and never autoplayed; the person presses play. Reports the video's own length
 * (TikTok's limit) and a load failure (the signed URL may have expired).
 */
function VideoPreview({ upload, problem, onMetadata, onError, onPlaying }: {
  upload: ApprovalUpload | null;
  problem: string | null;
  onMetadata: (seconds: number) => void;
  onError: (url: string) => void;
  onPlaying: (playing: boolean) => void;
}) {
  const muteOnMount = useCallback((el: HTMLVideoElement | null) => {
    if (!el) return;
    el.muted = true;
    el.defaultMuted = true;
  }, []);
  const url = upload?.preview_url ?? null;
  const aspect = upload?.width && upload?.height ? `${upload.width} / ${upload.height}` : "9 / 16";
  return (
    <div className={`${card} overflow-hidden`}>
      {url && (
        <video
          key={url}
          ref={muteOnMount}
          src={url}
          controls
          muted
          playsInline
          preload="metadata"
          onLoadedMetadata={(e) => onMetadata(e.currentTarget.duration)}
          onError={() => onError(url)}
          onPlay={() => onPlaying(true)}
          onPause={() => onPlaying(false)}
          onEnded={() => onPlaying(false)}
          className="mx-auto block max-h-[70vh] w-full bg-black object-contain"
          style={{ aspectRatio: aspect }}
        />
      )}
      {problem && <p className="p-5 text-sm text-amber-200">{problem}</p>}
    </div>
  );
}

type RowCardProps = {
  view: ApprovalView;
  row: ApprovalRowView;
  rowState: RowFormState | undefined;
  setRow: (postId: string, update: (prev: RowFormState) => RowFormState) => void;
  changed: boolean;
  problem: string | null;
  /** The preview's own length, when it has loaded. */
  videoDuration: number | null;
  creatorInfo: TtCreatorInfo | null;
  infoMap: Record<string, TtCreatorInfo>;
  creatorError: string | null;
  creatorLoading: boolean;
  onRetryCreatorInfo: () => void;
  timeOpts: TimeOptions;
  /** More than one post waits here, so this one can be left out or removed on its own. */
  several: boolean;
  busy: boolean;
  /** Why the last change to this post was refused. */
  error: string | null;
  onEdit: (change: { title?: string; caption?: string; ai_generated?: boolean }) => void;
  onRemove: () => void;
};

function RowCard({ view, row, rowState, setRow, changed, problem, videoDuration, creatorInfo, infoMap, creatorError, creatorLoading, onRetryCreatorInfo, timeOpts, several, busy, error, onEdit, onRemove }: RowCardProps) {
  const text = row.published_text;
  const settings = settingsList(row);
  const needs = row.needs;
  const isTikTok = needs.includes("tiktok");
  const skipped = several && rowState?.skipped === true;
  const draft = rowState?.draft;
  const aiSwitch = row.ai_generated === null ? null : <AiLabelSwitch checked={row.ai_generated} platform={row.platform} disabled={busy} onChange={(on) => onEdit({ ai_generated: on })} />;

  return (
    <article className={`${card} overflow-hidden`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-white/10 bg-white/[0.02] p-4">
        <PlatformIcon provider={row.platform} className="h-5 w-5 shrink-0" style={{ color: PLATFORM_COLORS[row.platform] }} />
        <span className="font-medium">{platformName(row.platform)}</span>
        <span className="min-w-0 break-words text-sm text-white/60">{accountText(row.account)}</span>
        {changed && <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs text-amber-300">Changed</span>}
        {several && (
          <label className="ml-auto flex min-h-11 cursor-pointer items-center gap-2 text-sm text-white/80">
            <input
              type="checkbox"
              checked={!skipped}
              disabled={busy}
              onChange={(e) => setRow(row.post_id, (r) => ({ ...r, skipped: !e.target.checked }))}
              className="h-4 w-4 shrink-0 accent-blue-400"
            />
            Approve this one
          </label>
        )}
      </div>

      {skipped ? (
        <p className="p-5 text-sm text-white/60">Left out. It isn&apos;t posted, and stays here until you approve or remove it.</p>
      ) : (<>
      <div className="space-y-4 p-5">
        <p className="flex items-center gap-2 text-sm text-white/75">
          <Clock className="h-4 w-4 shrink-0 text-white/60" />
          {whenText(row, timeOpts)}
        </p>

        {text.will_fail && (
          <p className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-200">
            This post can&apos;t be approved as it is: {text.will_fail}
          </p>
        )}
        {text.truncated && (
          <p className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-200">
            This text is longer than {platformName(row.platform)} allows, so it will be cut. Below is exactly what will be posted.
          </p>
        )}

        {draft ? (
          <TextEditor
            postId={row.post_id}
            platform={row.platform}
            draft={draft}
            unsaved={hasUnsavedText(row, rowState)}
            busy={busy}
            onChange={(next) => setRow(row.post_id, (r) => ({ ...r, draft: next }))}
            onSave={() => onEdit({ ...(draft.title === null ? {} : { title: draft.title }), caption: draft.caption })}
            onCancel={() => setRow(row.post_id, ({ draft: _closed, ...rest }) => rest)}
          />
        ) : (<>
        {text.title ? (
          <div>
            <p className={sectionLabel}>Title</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-white/90">{text.title}</p>
          </div>
        ) : null}
        <div>
          <p className={sectionLabel}>{text.title ? "Description" : "Caption"}</p>
          {text.caption ? (
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-white/90">{text.caption}</p>
          ) : (
            <p className="mt-1 text-sm text-white/60">No text</p>
          )}
        </div>
        {row.edit_text && (
          <button type="button" disabled={busy} onClick={() => setRow(row.post_id, (r) => ({ ...r, draft: { ...row.edit_text! } }))} className={smallButton}>
            Edit text
          </button>
        )}
        </>)}

        {row.cover_url ? (
          <div>
            <p className={sectionLabel}>Cover image</p>
            {/* Short-lived signed URL, used only as the src: never a link, never logged or stored. */}
            <img src={row.cover_url} alt="Cover image" className="mt-2 max-h-40 max-w-[12rem] rounded-xl border border-white/10 object-contain" />
          </div>
        ) : null}

        {settings.length > 0 && (
          <div>
            <p className={sectionLabel}>Settings</p>
            <dl className="mt-2 space-y-1.5">
              {settings.map((s, i) => (
                <div key={`${s.label}-${i}`} className="flex flex-wrap gap-x-2 text-sm">
                  <dt className="text-white/50">{s.label}:</dt>
                  <dd className="min-w-0 break-words text-white/85">{s.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {(needs.includes("privacy_status") || needs.includes("made_for_kids")) && (
          <YouTubeChoices row={row} rowState={rowState} setRow={setRow} />
        )}
        {needs.includes("board_id") && (
          <PinterestBoardPicker
            accountId={row.account.id}
            suggested={row.suggested.board ?? null}
            value={boardChoice(row, rowState)}
            onChange={(boardId) => setRow(row.post_id, (r) => ({ ...r, pinterest: { board_id: boardId } }))}
          />
        )}
        {!isTikTok && aiSwitch}
      </div>

      {isTikTok && (
        <div className="border-t border-white/10">
          <div className="flex flex-wrap items-center gap-2 px-5 pt-4">
            <p className={sectionLabel}>TikTok settings</p>
            {!creatorInfo && !creatorError && creatorLoading ? (
              <span className="ml-auto text-xs text-white/60">Loading creator info...</span>
            ) : (
              <span className="ml-auto text-xs text-white/50">
                Posting as <span className="font-medium text-white/80">{creatorInfo?.nickname || row.account.display_name}</span>
              </span>
            )}
          </div>
          <TikTokPublishControls
            choices={rowState?.tiktok ?? EMPTY_TIKTOK_CHOICES}
            onChange={(patch) => setRow(row.post_id, (r) => withTikTokPatch(r, patch))}
            aggregate={aggregateCreatorInfo([row.account.id], infoMap, () => row.account.display_name)}
            creatorError={creatorError}
            videoDuration={videoDurationFor(view, { videoDuration })}
            aiLabelSlot={aiSwitch}
          >
            {(creatorError || creatorInfo?.can_post === false) && (
              <button type="button" onClick={onRetryCreatorInfo} className={secondaryButton}>
                Load TikTok settings again
              </button>
            )}
          </TikTokPublishControls>
        </div>
      )}

      {problem && (
        <p className="border-t border-white/10 px-5 py-3 text-sm text-amber-300/90">{problem}</p>
      )}
      </>)}
      {error && <p role="alert" className="border-t border-white/10 px-5 py-3 text-sm text-red-300">{error}</p>}
      {several && <RemoveOne busy={busy} onRemove={onRemove} />}
    </article>
  );
}

/** Edits the text in place. Nothing is approved until it is saved: the card then shows exactly what will be posted. */
function TextEditor({ postId, platform, draft, unsaved, busy, onChange, onSave, onCancel }: {
  postId: string;
  platform: string;
  draft: NonNullable<RowFormState["draft"]>;
  unsaved: boolean;
  busy: boolean;
  onChange: (next: NonNullable<RowFormState["draft"]>) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-4">
      {draft.title !== null && (
        <div className="space-y-2">
          <label htmlFor={`title-${postId}`} className={sectionLabel}>{platform === "youtube" ? "Title" : "Title (optional)"}</label>
          <input id={`title-${postId}`} value={draft.title} maxLength={300} onChange={(e) => onChange({ ...draft, title: e.target.value })} className={`${textField} min-h-11`} />
        </div>
      )}
      <div className="space-y-2">
        <label htmlFor={`caption-${postId}`} className={sectionLabel}>{platform === "youtube" ? "Description" : "Caption"}</label>
        <textarea id={`caption-${postId}`} value={draft.caption} rows={6} maxLength={10_000} onChange={(e) => onChange({ ...draft, caption: e.target.value })} className={textField} />
      </div>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={unsaved ? onSave : onCancel} disabled={busy} className="min-h-11 rounded-full bg-white px-5 py-2 text-sm font-semibold text-black transition-colors hover:bg-white/90 disabled:opacity-40">
          Save text
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className={smallButton}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** The platform's own AI-generated label. The assistant's value is only where the switch starts. */
function AiLabelSwitch({ checked, platform, disabled, onChange }: { checked: boolean; platform: string; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <div>
        <p className="text-sm text-white/80">Label as AI-generated</p>
        <p className="mt-0.5 text-xs text-white/60">
          {platform === "youtube"
            ? "Turn on if AI made or changed something that looks real. YouTube shows it as altered or synthetic content."
            : `Turn on if this video was made or significantly changed with AI. ${platformName(platform)} shows a label on it.`}
        </p>
      </div>
      <Toggle checked={checked} onChange={onChange} disabled={disabled} label={`Label as AI-generated on ${platformName(platform)}`} />
    </div>
  );
}

/** Removes one post of several, after asking. The safe button comes first, where Remove was. */
function RemoveOne({ busy, onRemove }: { busy: boolean; onRemove: () => void }) {
  const [askedAt, setAskedAt] = useState<number | null>(null);
  return (
    <div className="border-t border-white/10 px-5 py-3">
      {askedAt === null ? (
        <button type="button" disabled={busy} onClick={() => setAskedAt(Date.now())} className="min-h-11 text-sm text-white/60 underline underline-offset-4 transition-colors hover:text-white/90 disabled:opacity-40">
          Remove this post
        </button>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={busy} onClick={() => setAskedAt(null)} className={smallButton}>
            Keep it
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (!confirmAccepted(askedAt, Date.now())) return;
              setAskedAt(null);
              onRemove();
            }}
            className="min-h-11 rounded-full bg-red-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-400 disabled:opacity-40"
          >
            Yes, remove it
          </button>
          <span className="text-sm text-white/60">It won&apos;t be posted.</span>
        </div>
      )}
    </div>
  );
}

const SUGGESTED_NOTE = "Suggested by the app that prepared this post. The choice is yours.";

function YouTubeChoices({ row, rowState, setRow }: { row: ApprovalRowView; rowState: RowFormState | undefined; setRow: RowCardProps["setRow"] }) {
  const postId = row.post_id;
  const needs = row.needs;
  const value = youtubeChoice(row, rowState);
  const suggestedPrivacy = rowState?.youtube?.privacy_status === undefined && row.suggested.privacy_status !== undefined;
  const suggestedKids = rowState?.youtube?.made_for_kids === undefined && row.suggested.made_for_kids !== undefined;
  const update = (patch: NonNullable<RowFormState["youtube"]>) => setRow(postId, (r) => ({ ...r, youtube: { ...r.youtube, ...patch } }));
  return (
    <div className="space-y-4 rounded-xl border border-white/10 bg-white/[0.02] p-4">
      {needs.includes("privacy_status") && (
        <label className="block space-y-2">
          <span className={sectionLabel}>Who can watch this video</span>
          <select
            value={value.privacy_status}
            onChange={(e) => update({ privacy_status: e.target.value as YouTubePrivacy | "" })}
            className={`min-h-11 w-full rounded-lg border px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40 ${value.privacy_status ? "border-white/10 bg-white/5" : "border-amber-500/30 bg-amber-500/5"}`}
          >
            <option value="" className="bg-neutral-900">Choose…</option>
            {YOUTUBE_PRIVACY_OPTIONS.map((o) => (
              <option key={o.value} value={o.value} className="bg-neutral-900">{o.label}</option>
            ))}
          </select>
          {suggestedPrivacy && <span className="block text-xs text-white/60">{SUGGESTED_NOTE}</span>}
        </label>
      )}
      {needs.includes("made_for_kids") && (
        <fieldset className="space-y-2">
          <legend className={sectionLabel}>Is this video made for kids?</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[
              { v: true, label: "Yes, it's made for kids" },
              { v: false, label: "No, it's not made for kids" },
            ].map((o) => {
              const selected = value.made_for_kids === o.v;
              return (
                <label
                  key={String(o.v)}
                  className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors ${selected ? "border-blue-500/40 bg-blue-500/10 text-white" : "border-white/10 bg-white/5 text-white/75"}`}
                >
                  {/* Checked only by the person, or where the API suggested an answer. */}
                  <input
                    type="radio"
                    name={`made-for-kids-${postId}`}
                    checked={selected}
                    onChange={() => update({ made_for_kids: o.v })}
                    className="h-4 w-4 shrink-0 accent-blue-400"
                  />
                  {o.label}
                </label>
              );
            })}
          </div>
          {suggestedKids && <p className="text-xs text-white/60">{SUGGESTED_NOTE}</p>}
        </fieldset>
      )}
    </div>
  );
}

type BoardsState = { status: "loading" } | { status: "ready"; boards: Array<{ id: string; name: string }> } | { status: "error"; message: string };

function PinterestBoardPicker({ accountId, suggested, value, onChange }: {
  accountId: string;
  suggested: { id: string; name: string } | null;
  value: string;
  onChange: (boardId: string) => void;
}) {
  const [boards, setBoards] = useState<BoardsState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setBoards({ status: "loading" });
    (async () => {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (cancelled) return;
      if (!token) {
        goToLogin();
        return;
      }
      let status = 0;
      let json: unknown = null;
      try {
        const res = await fetch(`/api/pinterest/boards?accountId=${encodeURIComponent(accountId)}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        status = res.status;
        json = await res.json().catch(() => null);
      } catch {
        status = 0;
      }
      if (cancelled) return;
      const answer = json as { ok?: boolean; boards?: Array<{ id: string; name: string }> } | null;
      if (status >= 200 && status < 300 && answer?.ok && Array.isArray(answer.boards)) {
        setBoards({ status: "ready", boards: answer.boards });
        return;
      }
      const failure = boardsFailure(status, json);
      if (failure.kind === "signed_out") goToLogin();
      else setBoards({ status: "error", message: failure.message });
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId, attempt]);

  // A chosen board that is no longer in the list can't be shown, so it is not chosen any more.
  const gone = boards.status === "ready" && value !== "" && !boards.boards.some((b) => b.id === value);
  useEffect(() => {
    if (gone) onChange("");
    // onChange is a new function on every render; only the board going matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);

  return (
    <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <label htmlFor={`board-${accountId}`} className={sectionLabel}>Pinterest board</label>
      {boards.status !== "ready" && suggested && value === suggested.id && <p className="text-sm text-white/85">{suggested.name}</p>}
      {boards.status === "loading" && <p className="text-sm text-white/50">Loading boards…</p>}
      {boards.status === "error" && (
        <div className="space-y-2">
          <p className="text-sm text-red-300">{boards.message}</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)} className={secondaryButton}>
            Try again
          </button>
        </div>
      )}
      {boards.status === "ready" &&
        (boards.boards.length === 0 ? (
          <p className="text-sm text-white/60">This account has no boards. Create one on Pinterest, then reload this page.</p>
        ) : (
          <select
            id={`board-${accountId}`}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={`min-h-11 w-full rounded-lg border px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40 ${value ? "border-white/10 bg-white/5" : "border-amber-500/30 bg-amber-500/5"}`}
          >
            <option value="" className="bg-neutral-900">Choose a board…</option>
            {boards.boards.map((b) => (
              <option key={b.id} value={b.id} className="bg-neutral-900">{b.name || b.id}</option>
            ))}
          </select>
        ))}
      {suggested && value === suggested.id && <p className="text-xs text-white/60">{SUGGESTED_NOTE}</p>}
    </div>
  );
}
