"use client";

import { useState } from "react";
import { PostGroup, PostStatus, STATUS_META, providerName, thumbnailUrl, formatTime } from "../types";
import { ProviderIcon } from "./ProviderIcon";
import { Panel } from "./Panel";
import { canApproveGroup, cancelConfirmText } from "@/lib/postGroupStatus";
import { X as XIcon } from "@phosphor-icons/react/dist/ssr";
import { humanizePostError } from "@/lib/postErrorMessages";
import { describeFailures, mayBeLiveQuestion, retryPosts, runPerPost, sendAction } from "@/lib/postActions";
import { PAST_TIME_MESSAGE, isPastTime, toLocalInput } from "@/lib/calendarRange";

type Props = {
  group: PostGroup;
  anchorRect: DOMRect;
  supabaseUrl: string;
  asSheet: boolean;
  /** Account name per platform_account_id, for platforms with more than one account. */
  accountNames: Map<string, string>;
  /** Ids of the accounts the signed-in user connected: only the person who connected a post's account gets "Review and approve". */
  ownAccountIds: string[] | null;
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onRescheduled: (postIds: string[], newIso: string) => void;
  onCancelled: (postIds: string[]) => void;
  onRetried: (postIds: string[], statusOf: (id: string) => PostStatus) => void;
  /** Something was refused: what is on screen may be out of date. */
  onProblem: () => void;
};

const BUTTON = "w-full min-h-[44px] md:min-h-0 rounded-lg px-3 py-2 text-sm md:text-xs transition-colors disabled:opacity-50";

export function PostPopover({ group, anchorRect, supabaseUrl, asSheet, accountNames, ownAccountIds, getToken, onClose, onRescheduled, onCancelled, onRetried, onProblem }: Props) {
  const [rescheduling, setRescheduling] = useState(false);
  const [newDateTime, setNewDateTime] = useState(() => toLocalInput(group.scheduled_for));
  const [busy, setBusy] = useState<"reschedule" | "cancel" | "retry" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const thumb = thumbnailUrl(group.thumbnail_path, supabaseUrl);
  const status = STATUS_META[group.status] ?? STATUS_META.scheduled;
  const scheduledIds = group.posts.filter(p => p.status === "scheduled").map(p => p.id);
  // What "Cancel" removes: posts that haven't started going out, approved or not.
  const waiting = group.posts.filter(p => p.status === "scheduled" || p.status === "pending_approval");
  const failedIds = group.posts.filter(p => p.status === "failed").map(p => p.id);
  const nameOf = (id: string) => providerName(group.posts.find(p => p.id === id)?.provider ?? null);

  const top = Math.max(8, Math.min(anchorRect.top, window.innerHeight - 420));
  const style: React.CSSProperties = {
    top,
    left: Math.max(4, Math.min(anchorRect.right + 8, window.innerWidth - 280)),
    width: 268,
    maxHeight: window.innerHeight - top - 8,
  };

  async function handleReschedule() {
    if (!newDateTime) return;
    const date = new Date(newDateTime);
    if (isPastTime(date)) { setError(PAST_TIME_MESSAGE); return; }
    setBusy("reschedule");
    setError(null);
    const iso = date.toISOString();
    const result = await sendAction(getToken, "/api/scheduled-posts/reschedule", "PATCH", { groupId: group.groupId, scheduledFor: iso });
    setBusy(null);
    if (!result.ok) {
      setError(`Not rescheduled. ${result.message}`);
      onProblem();
      return;
    }
    onRescheduled(scheduledIds, iso);
    onClose();
  }

  async function handleCancel() {
    if (!confirm(cancelConfirmText(waiting.map(p => p.status)))) return;
    setBusy("cancel");
    setError(null);
    const { done, failed } = await runPerPost(waiting.map(p => p.id), id => sendAction(getToken, `/api/scheduled-posts/${id}`, "DELETE"));
    setBusy(null);
    if (done.length > 0) onCancelled(done);
    if (failed.length > 0) {
      setError(`Not cancelled. ${describeFailures(failed, nameOf)}`);
      onProblem();
      return;
    }
    onClose();
  }

  async function handleRetry() {
    setBusy("retry");
    setError(null);
    const { done, failed, statusOf } = await retryPosts(getToken, failedIds, id => confirm(mayBeLiveQuestion(nameOf(id))));
    setBusy(null);
    if (done.length > 0) onRetried(done, statusOf);
    if (failed.length > 0) {
      setError(`Not retried. ${describeFailures(failed, nameOf)}`);
      onProblem();
      return;
    }
    // Nothing was sent: the answer was "no" to sending a post that may already be live.
    if (done.length === 0) return;
    onClose();
  }

  return (
    <Panel label={group.title || "Untitled"} style={style} asSheet={asSheet} onClose={onClose}>
      <div className="relative h-20 w-full bg-white/5 overflow-hidden">
        {thumb ? <img src={thumb} alt="" className="w-full h-full object-cover" /> : <div className="w-full h-full bg-gradient-to-br from-white/5 to-white/10" />}
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent" />
        <button onClick={onClose} aria-label="Close" className="absolute top-2 right-2 w-10 h-10 md:w-6 md:h-6 rounded-full bg-black/50 flex items-center justify-center text-white/80 hover:text-white transition-colors">
          <XIcon className="w-4 h-4 md:w-3 md:h-3" weight="bold" />
        </button>
      </div>
      <div className="p-4 space-y-3">
        <h3 className="text-base md:text-sm font-semibold text-white leading-snug break-words">{group.title || "Untitled"}</h3>
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm md:text-xs text-white/60">
            {new Date(group.scheduled_for).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} at {formatTime(group.scheduled_for)}
          </span>
          <span className={`shrink-0 text-xs md:text-[10px] px-2 py-0.5 rounded-full ${status.badgeClass}`}>{status.label}</span>
        </div>
        {/* One line per platform, so a failure on one of them is never hidden */}
        <ul className="space-y-1.5">
          {group.posts.map(post => {
            const postStatus = STATUS_META[post.status] ?? STATUS_META.scheduled;
            const account = post.platform_account_id ? accountNames.get(post.platform_account_id) : undefined;
            return (
              <li key={post.id} className="text-sm md:text-[11px]">
                <div className="flex items-center gap-1.5 text-white/70">
                  <ProviderIcon provider={post.provider} className="w-3 h-3 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{providerName(post.provider)}{account ? ` · ${account}` : ""}</span>
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${postStatus.dotClass}`} />
                  <span className="shrink-0 text-white/60">{postStatus.label}</span>
                </div>
                {post.status === "failed" && (
                  <p className="mt-0.5 break-words pl-[18px] text-red-300">{humanizePostError(post.provider, post.last_error)}</p>
                )}
              </li>
            );
          })}
        </ul>
        {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm md:text-xs text-red-300 break-words">{error}</p>}
        <div className="border-t border-white/[0.06] pt-3 space-y-2">
          {failedIds.length > 0 && (
            <>
              <button onClick={handleRetry} disabled={busy !== null} className={`${BUTTON} bg-blue-500 font-medium text-white hover:bg-blue-400`}>
                {busy === "retry" ? "Retrying…" : group.status === "partial_failure" ? "Retry failed platforms" : "Retry"}
              </button>
              <a href="/settings?tab=connected" className={`${BUTTON} flex items-center justify-center border border-white/10 text-white/70 hover:bg-white/[0.04]`}>Reconnect account</a>
            </>
          )}
          {scheduledIds.length > 0 && (
            <>
              {rescheduling ? (
                <div className="space-y-2">
                  <input type="datetime-local" aria-label="New date and time" value={newDateTime} min={toLocalInput(new Date().toISOString())} onChange={e => { setNewDateTime(e.target.value); setError(null); }} className="w-full min-h-[44px] md:min-h-0 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white [color-scheme:dark]" />
                  <div className="flex gap-2">
                    <button onClick={handleReschedule} disabled={busy !== null} className={`${BUTTON} bg-blue-500 font-medium text-white hover:bg-blue-400`}>{busy === "reschedule" ? "Saving…" : "Confirm"}</button>
                    <button onClick={() => { setRescheduling(false); setError(null); }} className={`${BUTTON} border border-white/10 text-white/70 hover:text-white`}>Back</button>
                  </div>
                </div>
              ) : (
                <button onClick={() => setRescheduling(true)} disabled={busy !== null} className={`${BUTTON} border border-white/10 bg-white/[0.04] text-white/80 hover:bg-white/[0.08] text-left`}>Reschedule</button>
              )}
            </>
          )}
          {group.status === "pending_approval" && canApproveGroup(group.posts, ownAccountIds) && (
            <a href={`/approve/${group.groupId}`} className={`${BUTTON} flex items-center justify-center bg-amber-500/90 font-medium text-black hover:bg-amber-400`}>Review and approve</a>
          )}
          {waiting.length > 0 && (
            <>
              <button onClick={handleCancel} disabled={busy !== null} className={`${BUTTON} border border-red-500/20 bg-red-500/5 text-red-400 hover:bg-red-500/10 text-left`}>
                {busy === "cancel" ? "Cancelling…" : waiting.length < group.posts.length ? "Cancel platforms still waiting" : "Cancel post"}
              </button>
            </>
          )}
          {group.status === "posted" && (
            <a href="/posted" className={`${BUTTON} flex items-center justify-center border border-white/10 text-white/70 hover:bg-white/[0.04]`}>View on Posted page →</a>
          )}
          {group.status === "posting" && scheduledIds.length === 0 && (
            <p className="text-xs text-amber-300/80 text-center py-1">Publishing now…</p>
          )}
        </div>
      </div>
    </Panel>
  );
}
