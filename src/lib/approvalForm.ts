// The approval page's pure logic (src/app/approve/[groupId]/page.tsx): what each row still needs,
// the approve request built from the page's state, the page's status reducer, what a re-fetched
// view does to the choices, the person's own edits, the preview rules, and the time and settings wording. The server re-checks everything
// (src/lib/services/approvals.ts); these rules only decide what the page asks for and when the
// Approve button is enabled. TikTok uses the composer's own rules from tiktokChoices.ts.
//
// Imported by a "use client" page: no server code. Erasable TypeScript; the only runtime import is
// tiktokChoices (itself import-free). scripts/test-approve-middleware.mjs pins the behaviour.
import {
  EMPTY_TIKTOK_CHOICES,
  aggregateCreatorInfo,
  tiktokSettingsForAccount,
  tiktokValidationError,
  withBrandedContentRule,
  type TikTokChoices,
  type TtCreatorInfo,
} from "@/lib/tiktokChoices";
import type { ApprovalRowView, ApprovalView, ApproveResult, EditResult, EditableText } from "@/lib/services/approvals";

export type YouTubePrivacy = "public" | "unlisted" | "private";
export type RowFormState = {
  tiktok?: TikTokChoices;
  /** "" = the person went back to "Choose…", which clears the suggestion too. */
  youtube?: { privacy_status?: YouTubePrivacy | ""; made_for_kids?: boolean };
  pinterest?: { board_id?: string };
  /** The open text editor's content; absent = closed. Only saved text can be approved. */
  draft?: EditableText;
  /** Left out of this approval: the post stays pending. */
  skipped?: boolean;
};
/** The person's choices, by post id. */
export type FormState = Record<string, RowFormState>;

export const YOUTUBE_PRIVACY_OPTIONS: ReadonlyArray<{ value: YouTubePrivacy; label: string }> = [
  { value: "public", label: "Public" },
  { value: "unlisted", label: "Unlisted" },
  { value: "private", label: "Private" },
];

export const CHANGED_NOTICE = "This post changed since you opened it. Please review it again and make your choices again.";
export const REJECT_CONFIRM = "Delete these posts? The video isn't deleted now.";
/** "Yes, delete them" appears where Reject was: a tap this soon after opening is a double tap, not a decision. */
export const REJECT_CONFIRM_DELAY_MS = 500;
export const PREVIEW_RENDERING = "This video is still being processed. Reload in a minute.";
export const PREVIEW_DELETED = "This video is no longer available. Reject this post and create it again.";
export const PREVIEW_MISSING = "This post's video can't be previewed here.";
export const PREVIEW_RETRYING = "The video didn't load. Loading it again…";
export const PREVIEW_UNPLAYABLE = "This browser can't play this video. Open this link on your phone or in another browser to approve.";
export const REFRESHED_NOTICE = "The page was refreshed so the video can still play. Nothing changed; check it and approve again.";
/** The signed preview URL lives 15 minutes; the page fetches the view again before that. */
export const PREVIEW_REFRESH_MS = 13 * 60_000;
export const COVER_UNAVAILABLE = "This post's cover image can't be shown here.";
/** The page's own words for approve errors whose API text is written for an API caller. */
export const PAGE_ERROR_WORDS: Readonly<Record<string, string>> = {
  duplicate_post: "This video is already scheduled for this account. Reject this post, or cancel the other one first.",
  upload_deleted: "This post's video is no longer available. Reject this post and create it again.",
  upload_not_ready: "This video is still being processed. Try again in a minute.",
};
export const UNSAVED_TEXT = "Save or cancel your text changes first";
export const NOTHING_CHOSEN = "Choose at least one post to approve";
const NETWORK_MESSAGE = "Couldn't reach Clip Dash. Check your connection, then try again.";
const GENERIC_MESSAGE = "Something went wrong. Try again in a moment.";

// ---- What each row still needs ----

type RowDecision = { problem: string | null; choice: Record<string, unknown> | null };

/** What the page measured itself: the preview video's own length (loadedmetadata), when known. */
export type Measured = { videoDuration?: number | null };

/**
 * The video length TikTok's limit is checked against: the longer of the server's probe and the
 * preview's own length (older uploads have no probed length).
 */
export function videoDurationFor(view: ApprovalView, measured: Measured = {}): number | null {
  const known = [view.upload?.duration_seconds, measured.videoDuration].filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n > 0);
  return known.length > 0 ? Math.max(...known) : null;
}

/**
 * The account's creator info is required before a TikTok row can be approved: TikTok's UX needs
 * the creator's nickname shown and the privacy options taken from it. tiktokValidationError also
 * blocks an account that can't post now and a video longer than the account's maximum.
 */
function tiktokDecision(view: ApprovalView, row: ApprovalRowView, choices: TikTokChoices,
  creatorInfo: Record<string, TtCreatorInfo>, creatorErrors: Record<string, string>, measured: Measured): RowDecision {
  const accountId = row.account.id;
  const creatorError = creatorErrors[accountId] ?? null;
  const info = creatorInfo[accountId] ?? null;
  if (!info && !creatorError) return { problem: "Loading this TikTok account's settings from TikTok…", choice: null };
  const aggregate = aggregateCreatorInfo([accountId], creatorInfo, () => row.account.display_name);
  let problem = tiktokValidationError({ creatorError, aggregate, choices, videoDuration: videoDurationFor(view, measured) });
  // The server's two extra checks (approvals.ts tiktokChoiceSettings), so the button never enables for a sure refusal.
  if (!problem && withBrandedContentRule(choices) !== choices) problem = "Branded content can't be private. Choose who can see this post again.";
  if (!problem && aggregate && !aggregate.privacyOptions.includes(choices.privacyLevel)) {
    problem = "This account can't post with that privacy level. Choose another one.";
  }
  if (problem) return { problem, choice: null };
  const s = tiktokSettingsForAccount(choices, info);
  return {
    problem: null,
    choice: {
      tiktok: {
        privacy_level: s.privacy_level,
        allow_comments: s.allow_comments,
        allow_duet: s.allow_duet,
        allow_stitch: s.allow_stitch,
        commercial: choices.commercialToggle,
        // The approve body refuses brand flags with the disclosure off.
        brand_organic: choices.commercialToggle && s.brand_organic_toggle,
        brand_content: choices.commercialToggle && s.brand_content_toggle,
        music_consent: choices.consentChecked,
        rights_consent: choices.contentRightsChecked,
      },
    },
  };
}

/** The YouTube choices as the page shows them: the person's own, else what the API suggested. */
export function youtubeChoice(row: ApprovalRowView, state: RowFormState | undefined): { privacy_status: YouTubePrivacy | ""; made_for_kids: boolean | undefined } {
  return {
    privacy_status: state?.youtube?.privacy_status ?? row.suggested?.privacy_status ?? "",
    made_for_kids: state?.youtube?.made_for_kids ?? row.suggested?.made_for_kids,
  };
}

/** The Pinterest board as the page shows it: the person's own choice, else the suggested one ("" = none). */
export const boardChoice = (row: ApprovalRowView, state: RowFormState | undefined): string =>
  state?.pinterest?.board_id ?? row.suggested?.board?.id ?? "";

/** True while the open editor holds text that was not saved. */
export function hasUnsavedText(row: ApprovalRowView, state: RowFormState | undefined): boolean {
  const d = state?.draft;
  return !!d && (d.caption !== row.edit_text?.caption || (d.title ?? null) !== (row.edit_text?.title ?? null));
}

function rowDecision(view: ApprovalView, row: ApprovalRowView, state: RowFormState | undefined,
  creatorInfo: Record<string, TtCreatorInfo>, creatorErrors: Record<string, string>, measured: Measured): RowDecision {
  if (row.unavailable_reason) return { problem: `${row.unavailable_reason} Leave it out, or post this video from the Clip Dash website.`, choice: null };
  // What is published is the saved text, so approving with other text on the screen is never allowed.
  if (hasUnsavedText(row, state)) return { problem: UNSAVED_TEXT, choice: null };
  const willFail = row.published_text?.will_fail;
  if (willFail) return { problem: willFail, choice: null };
  if (row.cover_unavailable) return { problem: COVER_UNAVAILABLE, choice: null };
  const needs = row.needs ?? [];
  if (needs.includes("tiktok")) return tiktokDecision(view, row, state?.tiktok ?? EMPTY_TIKTOK_CHOICES, creatorInfo, creatorErrors, measured);

  const choice: Record<string, unknown> = {};
  const yt = youtubeChoice(row, state);
  const youtube: Record<string, unknown> = {};
  if (needs.includes("privacy_status")) {
    if (!yt.privacy_status) return { problem: "Choose who can watch this YouTube video", choice: null };
    youtube.privacy_status = yt.privacy_status;
  }
  if (needs.includes("made_for_kids")) {
    if (typeof yt.made_for_kids !== "boolean") return { problem: "Say whether this video is made for kids", choice: null };
    youtube.made_for_kids = yt.made_for_kids;
  }
  if (Object.keys(youtube).length > 0) choice.youtube = youtube;
  if (needs.includes("board_id")) {
    const board = boardChoice(row, state);
    if (!board) return { problem: "Choose a Pinterest board", choice: null };
    choice.pinterest = { board_id: board };
  }
  return { problem: null, choice: Object.keys(choice).length > 0 ? choice : null };
}

/** Why this row can't be approved yet, or null when it is ready. */
export function rowProblem(view: ApprovalView, row: ApprovalRowView, state: RowFormState | undefined,
  creatorInfo: Record<string, TtCreatorInfo>, creatorErrors: Record<string, string>, measured: Measured = {}): string | null {
  return rowDecision(view, row, state, creatorInfo, creatorErrors, measured).problem;
}

/** The posts the person left ticked, in page order. A post alone on the page has no box to un-tick, so it always counts. */
export const includedRows = (view: ApprovalView, state: FormState): ApprovalRowView[] =>
  view.rows.length === 1 ? view.rows : view.rows.filter((r) => !state[r.post_id]?.skipped);

/**
 * The approve request from the page's state: content_version, the choices each ticked row's platform
 * asks for (the server refuses any other) and, when some rows are left out, post_ids. `problems`
 * lists the ticked rows that are not ready, in page order; the page keeps Approve disabled while any
 * remain (and while previewProblem says the video can't be watched). A row with a problem sends no
 * choice, and a row left out has neither.
 */
export function buildApproveRequest(view: ApprovalView, state: FormState,
  creatorInfo: Record<string, TtCreatorInfo>, creatorErrors: Record<string, string>, measured: Measured = {}):
  { body: { content_version: string; choices: Record<string, unknown>; post_ids?: string[] }; problems: Array<{ post_id: string; message: string }> } {
  const choices: Record<string, unknown> = {};
  const problems: Array<{ post_id: string; message: string }> = [];
  const included = includedRows(view, state);
  for (const row of included) {
    const d = rowDecision(view, row, state[row.post_id], creatorInfo, creatorErrors, measured);
    if (d.problem) problems.push({ post_id: row.post_id, message: d.problem });
    else if (d.choice) choices[row.post_id] = d.choice;
  }
  const some = included.length < view.rows.length ? { post_ids: included.map((r) => r.post_id) } : {};
  return { body: { content_version: view.content_version, choices, ...some }, problems };
}

/**
 * The preview video's load state. `failedUrl`: the URL that last failed; `retried`: the view was
 * already fetched again after a failure; `unplayable`: the fresh URL failed too (this browser
 * can't play the file), so the page stops fetching.
 */
export type PreviewState = { failedUrl: string | null; retried: boolean; unplayable: boolean };
/** Nothing failed (also the state after the video loads its metadata). */
export const PREVIEW_OK: PreviewState = { failedUrl: null, retried: false, unplayable: false };

/**
 * The video at `url` failed to load. The first failure asks for one re-fetch of the view (the
 * signed URL may have expired); a failure after that means this browser can't play it. An error
 * from a URL the page no longer shows changes nothing.
 */
export function previewErrored(state: PreviewState, url: string, currentUrl: string | null): { state: PreviewState; refetch: boolean } {
  if (url !== currentUrl || state.unplayable) return { state, refetch: false };
  if (state.retried) return { state: { failedUrl: url, retried: true, unplayable: true }, refetch: false };
  return { state: { failedUrl: url, retried: true, unplayable: false }, refetch: true };
}

/** The view was fetched again after a failure: the same URL back means it can't be played here. */
export function previewRefetched(state: PreviewState, newUrl: string | null): PreviewState {
  if (state.failedUrl && newUrl === state.failedUrl) return { ...state, unplayable: true };
  return state;
}

/**
 * Approval needs a video the person can watch: why it can't be watched (approval stays blocked),
 * or null. The server's preview_unavailable says why there is no URL.
 */
export function previewProblem(view: ApprovalView, preview: PreviewState = PREVIEW_OK): string | null {
  const upload = view.upload;
  if (!upload?.preview_url) {
    if (upload?.preview_unavailable === "rendering") return PREVIEW_RENDERING;
    if (upload?.preview_unavailable === "deleted") return PREVIEW_DELETED;
    return PREVIEW_MISSING;
  }
  if (preview.unplayable) return PREVIEW_UNPLAYABLE;
  if (preview.failedUrl === upload.preview_url) return PREVIEW_RETRYING;
  return null;
}

/**
 * Whether the one re-fetch a video error asked for (`pending`) may run now. It waits while an approve
 * or reject is in flight or the reject confirmation is open, so it is neither lost nor closes the
 * confirmation; the page runs it as soon as that is over.
 */
export function previewRefetchNow(pending: boolean, state: ApprovalPageState): boolean {
  return pending && state.phase === "ready" && state.busy === null && !state.confirmingReject;
}

/** True once the preview URL is close to expiring: fetch the view again before approving. */
export function needsRefresh(loadedAtMs: number, nowMs: number): boolean {
  return nowMs - loadedAtMs >= PREVIEW_REFRESH_MS;
}

/**
 * Whether the periodic refresh may fetch the view now. Not while the video plays (the new URL
 * would restart it), the reject confirmation is open, or anything is in flight; Approve
 * re-fetches on demand anyway.
 */
export function refreshTickAllowed(state: ApprovalPageState, videoPlaying: boolean): boolean {
  return state.phase === "ready" && state.busy === null && !state.confirmingReject && !videoPlaying;
}

/** Whether a "Yes, delete them" tap at `nowMs` counts, for a confirmation opened at `openedAtMs` (null = not open). */
export function confirmAccepted(openedAtMs: number | null, nowMs: number): boolean {
  return openedAtMs !== null && nowMs - openedAtMs >= REJECT_CONFIRM_DELAY_MS;
}

/**
 * What a failed board list means: a sign-in failure goes to login; otherwise the boards route's
 * own error text (it says when to reconnect), cut to a readable length.
 */
export function boardsFailure(status: number, body: unknown): { kind: "signed_out" } | { kind: "message"; message: string } {
  if (status === 401) return { kind: "signed_out" };
  if (status === 0) return { kind: "message", message: NETWORK_MESSAGE };
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  if (typeof error === "string" && error.trim()) {
    const text = error.trim();
    return { kind: "message", message: text.length > 300 ? `${text.slice(0, 299)}…` : text };
  }
  return { kind: "message", message: "Couldn't load this account's Pinterest boards. Try again." };
}

/** A TikTok control change for one row: starts from empty choices, keeps the branded-content rule. */
export function withTikTokPatch(state: RowFormState, patch: Partial<TikTokChoices>): RowFormState {
  return { ...state, tiktok: withBrandedContentRule({ ...(state.tiktok ?? EMPTY_TIKTOK_CHOICES), ...patch }) };
}

// ---- After a reload (the post changed) ----

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${stable(obj[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function rowContent(view: ApprovalView, row: ApprovalRowView): string {
  return stable([view.upload?.id ?? null, row.account.id, row.upload_id ?? null, row.title, row.caption, row.published_text,
    row.scheduled_for, row.posts_when_approved, row.privacy_status, row.settings, row.needs, row.suggested ?? null]);
}

/** What a changed post never clears: text the person is still typing (unsaved text blocks approval) and leaving a post out. */
function keptParts(state: RowFormState | undefined): RowFormState | null {
  if (!state?.draft && !state?.skipped) return null;
  return { ...(state.draft ? { draft: state.draft } : {}), ...(state.skipped ? { skipped: true } : {}) };
}

/**
 * After the view was fetched again (a 409, an expiring or failed preview). Same content_version:
 * nothing the person saw changed, so their choices are kept (only a fresh preview URL). A
 * different content_version: every choice is cleared and the person reviews again from scratch
 * (keptParts stay); `changed` lists the rows that are new or differ, in page order, for marking them.
 */
export function afterRefetch(before: ApprovalView | null, after: ApprovalView, state: FormState):
  { state: FormState; contentChanged: boolean; changed: string[] } {
  if (before && before.content_version === after.content_version) {
    const kept: FormState = {};
    for (const row of after.rows) if (state[row.post_id]) kept[row.post_id] = state[row.post_id];
    return { state: kept, contentChanged: false, changed: [] };
  }
  const old = new Map((before?.rows ?? []).map((r) => [r.post_id, before ? rowContent(before, r) : ""]));
  const changed = after.rows.filter((row) => old.get(row.post_id) !== rowContent(after, row)).map((row) => row.post_id);
  const kept: FormState = {};
  for (const row of after.rows) {
    const parts = keptParts(state[row.post_id]);
    if (parts) kept[row.post_id] = parts;
  }
  return { state: kept, contentChanged: true, changed };
}

// ---- The person's own changes ----

/** The view after the server saved the person's change to one post. Every other choice on the page still holds. */
export function withEdit(view: ApprovalView, edit: EditResult): ApprovalView {
  const { post_id, content_version, ...content } = edit;
  return { ...view, content_version, rows: view.rows.map((r) => (r.post_id === post_id ? { ...r, ...content } : r)) };
}

/** The view after some posts were approved or removed: the rest, with the version the server gave for them. Null = none left. */
export function withoutRows(view: ApprovalView, gone: readonly string[], remainingVersion: string | null): ApprovalView | null {
  const rows = view.rows.filter((r) => !gone.includes(r.post_id));
  return rows.length > 0 && remainingVersion ? { ...view, content_version: remainingVersion, rows } : null;
}

/** How an account is named to the person: its real name on the platform, with their own label when it differs. */
export function accountText(account: { display_name: string; profile_name?: string | null }): string {
  const real = account.profile_name?.trim();
  return real && real !== account.display_name ? `${real}, labelled "${account.display_name}"` : account.display_name;
}

// ---- Server answers ----

export type ApprovalFailure =
  | { kind: "not_found" }
  | { kind: "changed" }
  | { kind: "signed_out" }
  | { kind: "message"; message: string };

const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * What a failed approval call means for the page. Status 0 = no answer (network). Every "not
 * approvable" answer is the same 404 group_not_found; nothing_pending means it was handled
 * meanwhile. A sign-in failure (website shape, `error` is a string) with 401 = signed out.
 */
export function failureOf(status: number, body: unknown): ApprovalFailure {
  if (status === 0) return { kind: "message", message: NETWORK_MESSAGE };
  if (status === 401) return { kind: "signed_out" };
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  const envelope = error && typeof error === "object" ? (error as { code?: unknown; message?: unknown; details?: unknown }) : null;
  const code = typeof envelope?.code === "string" ? envelope.code : null;
  if (status === 404 || code === "group_not_found" || code === "nothing_pending") return { kind: "not_found" };
  if (code === "content_changed") return { kind: "changed" };
  if (code && Object.hasOwn(PAGE_ERROR_WORDS, code)) return { kind: "message", message: PAGE_ERROR_WORDS[code] };
  if (code === "validation_failed") {
    const issues = (envelope?.details as { issues?: unknown } | undefined)?.issues;
    const messages = Array.isArray(issues)
      ? issues.map((i) => (i && typeof i === "object" ? (i as { message?: unknown }).message : null)).filter((m): m is string => typeof m === "string" && m !== "")
      : [];
    if (messages.length > 0) return { kind: "message", message: messages.map(capitalize).join(" ") };
  }
  const details = envelope?.details as { reason?: unknown } | undefined;
  if (code === "platform_disabled" && typeof details?.reason === "string") {
    return { kind: "message", message: `${details.reason} Leave it out, or post this video from the Clip Dash website.` };
  }
  if (code === "caption_too_long" && typeof envelope?.message === "string") {
    // The API's advice about other targets means nothing on this page.
    return { kind: "message", message: envelope.message.replace(/ Shorten it, or give this target.*$/, " Shorten it.") };
  }
  if (typeof envelope?.message === "string" && envelope.message) return { kind: "message", message: envelope.message };
  if (typeof error === "string" && error) return { kind: "message", message: error };
  return { kind: "message", message: GENERIC_MESSAGE };
}

// ---- The page's status ----

export type ApprovalPageState =
  | { phase: "loading" }
  | {
      phase: "ready";
      view: ApprovalView;
      /** "reload": the post changed and the view is being fetched again. "edit": one post is being saved or removed. */
      busy: "approve" | "reject" | "reload" | "edit" | null;
      confirmingReject: boolean;
      notice: string | null;
      error: string | null;
      /** Rows that changed in the last reload. */
      changed: string[];
    }
  | { phase: "not_found" }
  | { phase: "signed_out" }
  | { phase: "failed"; message: string }
  | { phase: "approved"; view: ApprovalView; result: ApproveResult }
  | { phase: "rejected" };

export type ApprovalPageAction =
  /**
   * A view arrived. contentChanged/changed come from afterRefetch; `notice` replaces the current
   * notice when the content did not change (undefined keeps it).
   */
  | { type: "loaded"; view: ApprovalView; contentChanged?: boolean; changed?: string[]; notice?: string | null }
  | { type: "refresh_started" }
  | { type: "load_failed"; failure: ApprovalFailure }
  | { type: "approve_started" }
  | { type: "approve_succeeded"; result: ApproveResult }
  /** A change to one post is on its way to the server. */
  | { type: "edit_started" }
  /** The server saved a change, or some posts were approved or removed: `view` is what is left. */
  | { type: "view_updated"; view: ApprovalView; notice?: string }
  /** The change was refused; the post itself says why. */
  | { type: "edit_refused" }
  | { type: "reject_asked" }
  | { type: "reject_cancelled" }
  | { type: "reject_started" }
  | { type: "reject_succeeded" }
  | { type: "action_failed"; failure: ApprovalFailure };

function afterFailure(state: ApprovalPageState, failure: ApprovalFailure): ApprovalPageState {
  if (failure.kind === "not_found") return { phase: "not_found" };
  if (failure.kind === "signed_out") return { phase: "signed_out" };
  if (state.phase !== "ready") return state;
  if (failure.kind === "changed") return { ...state, busy: "reload", confirmingReject: false, notice: CHANGED_NOTICE, error: null };
  return { ...state, busy: null, error: failure.message };
}

export function approvalReducer(state: ApprovalPageState, action: ApprovalPageAction): ApprovalPageState {
  switch (action.type) {
    case "loaded": {
      const was = state.phase === "ready" ? state : null;
      const notice = action.contentChanged ? CHANGED_NOTICE : action.notice !== undefined ? action.notice : (was?.notice ?? null);
      const changed = action.contentChanged ? (action.changed ?? []) : (was?.changed ?? []);
      return { phase: "ready", view: action.view, busy: null, confirmingReject: false, notice, error: null, changed };
    }
    case "refresh_started":
      if (state.phase !== "ready" || state.busy) return state;
      return { ...state, busy: "reload", confirmingReject: false };
    case "load_failed":
      if (action.failure.kind === "not_found") return { phase: "not_found" };
      if (action.failure.kind === "signed_out") return { phase: "signed_out" };
      return { phase: "failed", message: action.failure.kind === "message" ? action.failure.message : GENERIC_MESSAGE };
    case "approve_started":
      if (state.phase !== "ready" || state.busy) return state;
      return { ...state, busy: "approve", confirmingReject: false, error: null };
    case "approve_succeeded":
      return state.phase === "ready" ? { phase: "approved", view: state.view, result: action.result } : state;
    case "edit_started":
      if (state.phase !== "ready" || state.busy) return state;
      return { ...state, busy: "edit", confirmingReject: false, error: null };
    case "view_updated":
      if (state.phase !== "ready") return state;
      return { ...state, view: action.view, busy: null, error: null, notice: action.notice ?? state.notice };
    case "edit_refused":
      return state.phase === "ready" ? { ...state, busy: null } : state;
    case "reject_asked":
      if (state.phase !== "ready" || state.busy) return state;
      return { ...state, confirmingReject: true, error: null };
    case "reject_cancelled":
      return state.phase === "ready" && !state.busy ? { ...state, confirmingReject: false } : state;
    case "reject_started":
      if (state.phase !== "ready" || state.busy || !state.confirmingReject) return state;
      return { ...state, busy: "reject", error: null };
    case "reject_succeeded":
      return { phase: "rejected" };
    case "action_failed":
      return afterFailure(state, action.failure);
  }
}

// ---- Wording ----

export type TimeOptions = { timeZone?: string; locale?: string };

/**
 * e.g. "Fri, Dec 11, 2026, 10:30 AM EST", in the viewer's zone (or the given one); null when not a
 * time. ICU's narrow and ordinary no-break spaces become plain spaces.
 */
export function formatLocalTime(iso: string | null | undefined, opts: TimeOptions = {}): string | null {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return null;
  return new Intl.DateTimeFormat(opts.locale, {
    timeZone: opts.timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  })
    .format(new Date(t))
    .replace(/[  ]/g, " ");
}

/** When a row goes out if approved now. */
export function whenText(row: ApprovalRowView, opts: TimeOptions = {}): string {
  if (row.posts_when_approved === "now") return "As soon as you approve";
  return formatLocalTime(row.scheduled_for, opts) ?? "As soon as you approve";
}

/** After approval: when the post goes out (the worker runs every minute). */
export function goesOutText(iso: string | undefined, nowMs: number, opts: TimeOptions = {}): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t) || t <= nowMs + 60_000) return "Now, usually within a minute or two";
  return formatLocalTime(iso, opts) ?? "Now, usually within a minute or two";
}

const SETTING_LABELS: Record<string, string> = {
  // YouTube
  is_short: "Short",
  category: "Category",
  notify_subscribers: "Notify subscribers",
  allow_embedding: "Allow embedding",
  made_for_kids: "Made for kids",
  public_stats_viewable: "Public stats",
  has_paid_product_placement: "Paid product placement",
  tags: "Tags",
  default_language: "Language",
  license: "License",
  recording_date: "Recording date",
  localizations: "Localizations",
  playlist_id: "Playlist",
  // Instagram
  ig_type: "Post type",
  first_comment: "First comment",
  collaborators: "Collaborators",
  share_to_feed: "Share to feed",
  user_tags: "Tagged people",
  audio_name: "Audio name",
  // LinkedIn, Bluesky, X
  visibility: "Visibility",
  disable_reshare: "Resharing turned off",
  alt_text: "Alt text",
  language: "Language",
  reply_gate: "Who can reply",
  adult_label: "Adult content label",
  graphic_media: "Graphic media",
  allow_quotes: "Allow quotes",
  reply_settings: "Who can reply",
  paid_partnership: "Paid partnership",
  // Pinterest
  board_id: "Board",
  board_section_id: "Board section",
  link: "Link",
  // Covers
  cover_timestamp_ms: "Cover frame",
  cover_offset_ms: "Cover frame",
  // AI labels (src/lib/postOptions.ts)
  aigc_disclosure: "Labelled as AI-generated",
  contains_synthetic_media: "Labelled as AI-generated",
  ai_generated: "Labelled as AI-generated",
  made_with_ai: "Labelled as AI-generated",
};

/** Shown as the published text instead. */
const TEXT_KEYS = ["title_override", "description_override"];
/** TikTok's settings chosen on the page, and its AI label (shown inside the TikTok controls). */
const TIKTOK_IN_CONTROLS = ["privacy_level", "allow_comments", "allow_duet", "allow_stitch", "brand_organic_toggle", "brand_content_toggle",
  "commercial", "brand_organic", "brand_content", "music_consent", "rights_consent", "aigc_disclosure"];
const PRIVACY_WORDS: Record<string, string> = { public: "Public", unlisted: "Unlisted", private: "Private" };

/**
 * The composer's names for YouTube's categories (src/app/uploads/page.tsx); the keys are the API's
 * YOUTUBE_CATEGORIES. scripts/test-approve-middleware.mjs keeps all three in step.
 */
export const YOUTUBE_CATEGORY_NAMES: Readonly<Record<string, string>> = {
  gaming: "Gaming",
  entertainment: "Entertainment",
  education: "Education",
  music: "Music",
  sports: "Sports",
  news: "News & Politics",
  howto: "How-to & Style",
  travel: "Travel & Events",
  autos: "Autos & Vehicles",
  pets: "Pets & Animals",
  comedy: "Comedy",
  film: "Film & Animation",
  science: "Science & Technology",
  nonprofit: "Nonprofits & Activism",
};

/** Stored codes in the composer's words, per setting key. A value not listed is shown as stored. */
export const VALUE_WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  category: YOUTUBE_CATEGORY_NAMES,
  license: { youtube: "Standard YouTube License", creativeCommon: "Creative Commons (Attribution)" },
  ig_type: { post: "Post", reel: "Reel", story: "Story" },
  visibility: { PUBLIC: "Anyone, on or off LinkedIn", LOGGED_IN: "Anyone signed in to LinkedIn", CONNECTIONS: "Connections only" },
  reply_gate: { everyone: "Everyone", following: "People you follow", followers: "Your followers", mentioned: "People you mention", nobody: "Nobody" },
  adult_label: { sexual: "Suggestive", nudity: "Nudity", porn: "Adult" },
  reply_settings: { everyone: "Everyone", following: "Accounts you follow", verified: "Verified accounts", mentionedUsers: "Only accounts you mention", subscribers: "Subscribers only" },
};
const LANGUAGE_KEYS = new Set(["language", "default_language"]);

const humanize = (key: string) => capitalize(key.replace(/_/g, " "));

function languageName(code: string, locale: string | undefined): string {
  try {
    const name = new Intl.DisplayNames(locale ? [locale] : undefined, { type: "language", fallback: "none" }).of(code);
    return name || code;
  } catch {
    return code;
  }
}

/**
 * A stored value as text, in full: codes in words, booleans as Yes/No, lists joined, objects as
 * "Name: value" pairs. Never a count. Null when there is nothing to show.
 */
function settingValue(key: string, value: unknown, locale: string | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return key.endsWith("_ms") ? `${Math.round(value / 100) / 10} s` : String(value);
  if (typeof value === "string") {
    if (value === "") return null;
    if (LANGUAGE_KEYS.has(key)) return languageName(value, locale);
    return VALUE_WORDS[key]?.[value] ?? value;
  }
  if (Array.isArray(value)) {
    const parts = value.map((v) => settingValue(key, v, locale)).filter((v): v is string => v !== null);
    if (parts.length === 0) return null;
    const flat = value.every((v) => v === null || typeof v !== "object");
    return parts.join(flat ? ", " : "; ");
  }
  if (typeof value === "object") {
    const parts = Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => {
      const text = settingValue(k, v, locale);
      return text === null ? [] : [`${humanize(k)}: ${text}`];
    });
    return parts.length ? parts.join(", ") : null;
  }
  return null;
}

/** Shown as the AI label's own switch (row.ai_generated). */
const AI_LABEL_SETTINGS = ["aigc_disclosure", "contains_synthetic_media", "ai_generated", "made_with_ai"];

/**
 * The row's stored settings in plain words (label → value), as they will be sent: privacy when
 * it was decided before, then each setting with a value, in full. Left out: the text overrides
 * (shown as the published text) and whatever the person chooses on the page. `locale` names
 * languages (the browser's own when absent).
 */
export function settingsList(row: ApprovalRowView, opts: { locale?: string } = {}): Array<{ label: string; value: string }> {
  const needs = row.needs ?? [];
  const skip = new Set(TEXT_KEYS);
  if (row.platform === "tiktok" || needs.includes("tiktok")) for (const k of TIKTOK_IN_CONTROLS) skip.add(k);
  if (needs.includes("privacy_status")) skip.add("privacy_status");
  if (needs.includes("made_for_kids")) skip.add("made_for_kids");
  if (needs.includes("board_id")) skip.add("board_id");
  if (typeof row.ai_generated === "boolean") for (const k of AI_LABEL_SETTINGS) skip.add(k);

  const out: Array<{ label: string; value: string }> = [];
  if (row.privacy_status && !skip.has("privacy_status")) out.push({ label: "Privacy", value: PRIVACY_WORDS[row.privacy_status] ?? row.privacy_status });
  for (const [key, value] of Object.entries(row.settings ?? {})) {
    if (skip.has(key) || key === "privacy_status") continue;
    const shown = settingValue(key, value, opts.locale);
    if (shown === null) continue;
    out.push({ label: SETTING_LABELS[key] ?? humanize(key), value: shown });
  }
  return out;
}
