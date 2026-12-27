/** The dashboard's "get your first post out" checklist. Import-free so it can be unit-tested. */

export const CHECKLIST_DISMISSED_KEY = "clipdash_getting_started_dismissed";

export type ChecklistFacts = {
  loading: boolean;
  dismissed: boolean;
  /** Posts published. Null, here and below: it couldn't be read, which is not the same as none. */
  posted: number | null;
  /** Posts on their way out. */
  waiting: number | null;
  waitingGroupId?: string | null;
  failed?: number;
  failedGroupId?: string | null;
  accounts: number | null;
  hasUpload: boolean | null;
  canConnect: boolean;
};

export type ChecklistStep = {
  key: "connect" | "upload" | "publish";
  label: string;
  hint: string;
  done: boolean;
  href: string | null;
  waiting?: boolean;
  retry?: boolean;
};

/**
 * The three steps, or null when the checklist must not show: while loading, once something has been
 * published, when it was closed, and when any answer is missing, because then a step could be shown
 * as open that is really done.
 */
export function gettingStarted(f: ChecklistFacts): ChecklistStep[] | null {
  if (f.loading || f.dismissed) return null;
  if (f.posted === null || f.waiting === null || f.accounts === null || f.hasUpload === null) return null;
  if (f.posted > 0) return null;
  const samePost = f.waiting === 1 && !!f.failedGroupId && f.failedGroupId === f.waitingGroupId;
  const retry = samePost || (f.waiting === 0 && (!!f.failedGroupId || (f.failed ?? 0) > 0));
  const uploaded = f.hasUpload || f.waiting > 0 || retry;
  return [
    {
      key: "connect",
      label: "Connect an account",
      hint: f.canConnect ? "YouTube, TikTok, Instagram or any other you post to." : "Ask your team's owner or an admin to connect one.",
      done: f.accounts > 0,
      href: f.canConnect ? "/settings?tab=connected" : null,
    },
    { key: "upload", label: "Upload a video", hint: "Pick a clip from this device, or paste a link.", done: uploaded, href: "/uploads" },
    retry
      ? {
          key: "publish",
          label: "Try your post again",
          retry: true,
          hint: "See what went wrong and how to fix it.",
          done: false,
          href: f.failedGroupId ? `/uploads/done?group=${encodeURIComponent(f.failedGroupId)}` : "/scheduled",
        }
      : f.waiting > 0
        ? {
            key: "publish",
            label: "Your post is on its way",
            waiting: true,
            hint: "View post",
            done: false,
            href: f.waiting === 1 && f.waitingGroupId ? `/uploads/done?group=${encodeURIComponent(f.waitingGroupId)}` : "/scheduled",
          }
        : {
            key: "publish",
            label: "Publish it",
            hint: f.hasUpload ? "Your video is saved. Pick it up from Drafts." : "Post it right away, or pick a time.",
            done: false,
            href: f.hasUpload ? "/drafts" : "/uploads",
          },
  ];
}
