// Pure logic for the no-login drop page (/drop#<token>): file checks, the token hand-off from the
// URL fragment, error wording and the page's state machine. Import-free and erasable TypeScript
// only: the "use client" page imports it, and node tests load it directly.

const VIDEO_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  m4v: "video/x-m4v",
  webm: "video/webm",
};
const BYTES_PER_MB = 1048576;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

/** The file picker's accept list. */
export const DROP_ACCEPT = "video/mp4,video/quicktime,video/x-m4v,video/webm,.mp4,.mov,.m4v,.webm";

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

function videoTypeFor(ext: string): string | null {
  return Object.prototype.hasOwnProperty.call(VIDEO_TYPES, ext) ? VIDEO_TYPES[ext] : null;
}

/** Why this file cannot be sent to this link, or null when it can. Runs before any network call. */
export function checkDropFile(
  file: { name: string; size: number },
  session: { filename: string; max_bytes: number },
): string | null {
  const ext = extensionOf(file.name);
  if (!videoTypeFor(ext)) return "That file isn't a video Clip Dash can post. Choose an .mp4, .mov, .m4v or .webm file.";
  const wantsWebm = extensionOf(session.filename) === "webm";
  if ((ext === "webm") !== wantsWebm) return wantsWebm ? "This link expects a WebM video." : "This link expects an MP4 or MOV video.";
  if (file.size <= 0) return "That file is empty.";
  if (file.size > session.max_bytes) {
    const mb = Math.round(file.size / BYTES_PER_MB);
    const maxMb = Math.round(session.max_bytes / BYTES_PER_MB);
    return `That file is ${mb} MB, but this link accepts up to ${maxMb} MB. Ask for a new link for a bigger file.`;
  }
  return null;
}

/** The browser's content type when it is one of ours, else the one the extension implies. */
export function contentTypeFor(file: { name: string; type: string }): string {
  const known = Object.keys(VIDEO_TYPES).map((ext) => VIDEO_TYPES[ext]);
  if (known.includes(file.type)) return file.type;
  return videoTypeFor(extensionOf(file.name)) ?? "application/octet-stream";
}

/** Headers for the PUT: the session's own (its Content-Type wins), else the file's content type. */
export function uploadHeaders(headers: Record<string, string>, file: { name: string; type: string }): Record<string, string> {
  const named = Object.keys(headers).some((h) => h.toLowerCase() === "content-type");
  return named ? { ...headers } : { ...headers, "Content-Type": contentTypeFor(file) };
}

// ---- The token: read once from the fragment, then removed from the address bar ----

/** Where the capture script parks the fragment until the page takes it. */
export const DROP_TOKEN_GLOBAL = "__clipDashDropToken";

/**
 * Inline script rendered before the page hydrates. It moves the fragment into a window property
 * and clears it from the address bar before Next's router or any analytics script can read the URL.
 */
export const DROP_TOKEN_CAPTURE_SCRIPT =
  "(function(){try{var w=window,h=w.location.hash;if(h&&h.length>1){w." +
  DROP_TOKEN_GLOBAL +
  '=h;w.history.replaceState(w.history.state,"",w.location.pathname+w.location.search);}}catch(e){}})();';

/** The token in a fragment ("#…" or bare), or null when it is missing or malformed. */
export function tokenFromHash(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  return TOKEN_FORMAT.test(raw) ? raw : null;
}

type TokenWindow = {
  location: { hash: string; pathname: string; search: string };
  history: { state: unknown; replaceState(state: unknown, unused: string, url: string): void };
};

/**
 * Takes the token exactly once: from the capture script's window property, or (if that did not run)
 * from the fragment, which is then cleared from the address bar.
 */
export function takeDropToken(win: TokenWindow): string | null {
  const slots = win as unknown as Record<string, unknown>;
  const captured = slots[DROP_TOKEN_GLOBAL];
  delete slots[DROP_TOKEN_GLOBAL];
  const raw = typeof captured === "string" ? captured : win.location.hash;
  if (win.location.hash) win.history.replaceState(win.history.state, "", win.location.pathname + win.location.search);
  return tokenFromHash(raw);
}

// ---- Wording ----

/** `code`: the server's error code when the problem came from a drop endpoint. */
export type DropProblem = { message: string; canRetry: boolean; code?: string };

export const INCOMPLETE_LINK: DropProblem = {
  message: "This upload link is incomplete. Open the full link again, or ask for a new one.",
  canRetry: false,
};
export const NETWORK_PROBLEM: DropProblem = { message: "Couldn't reach Clip Dash. Check your connection, then try again.", canRetry: true };
export const UPLOAD_FAILED: DropProblem = { message: "The upload didn't finish. Check your connection, then try again.", canRetry: true };
export const ONE_FILE_ONLY = "This link takes one video. Choose a single file.";

const SERVER_FAULT: DropProblem = { message: "Something went wrong on Clip Dash's side. Wait a minute, then try again.", canRetry: true };

/** Plain wording for an error answer from /api/drop/session or /api/drop/complete, with its code. */
export function dropProblem(status: number, body: unknown): DropProblem {
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : null;
  // An answer without our envelope (a proxy's 429, an HTML error page) is read by its status.
  const sent = error && typeof error === "object" ? (error as { code?: unknown }).code : null;
  const code = typeof sent === "string" ? sent : status === 429 ? "rate_limited" : null;
  const rawDetails = error && typeof error === "object" ? (error as { details?: unknown }).details : null;
  const details = (rawDetails && typeof rawDetails === "object" ? rawDetails : {}) as Record<string, unknown>;
  const problem = describeDropError(code, details);
  return code ? { ...problem, code } : problem;
}

/** The wording for one error code. Never echoes server text except a rejection reason. */
function describeDropError(code: string | null, details: Record<string, unknown>): DropProblem {
  switch (code) {
    case "drop_link_invalid":
      return { message: "This upload link isn't valid. Ask for a new link.", canRetry: false };
    case "drop_link_expired":
      return { message: "This upload link has expired. Ask for a new link.", canRetry: false };
    case "drop_link_used":
      return { message: "A video has already been uploaded with this link. Each link takes one video; ask for a new link to send another.", canRetry: false };
    case "upload_rejected": {
      const reason = typeof details.reason === "string" && details.reason ? details.reason : "it could not be checked as a video";
      return { message: `Clip Dash couldn't accept that file because ${reason}. Ask for a new link to send a video again.`, canRetry: false };
    }
    case "rate_limited": {
      const wait = Number(details.retry_after);
      const when = Number.isFinite(wait) && wait > 0 ? `${Math.ceil(wait)} seconds` : "a minute";
      return { message: `Too many tries with this link. Wait ${when}, then try again.`, canRetry: true };
    }
    case "rate_limit_unavailable":
      return { message: "Clip Dash is busy right now. Wait a few seconds, then try again.", canRetry: true };
    case "upload_completing":
      return { message: "Your video is still being checked. Wait a few seconds, then try again.", canRetry: true };
    case "upload_missing_file":
      return { message: "Clip Dash didn't receive the video. Try uploading it again.", canRetry: true };
    case "api_access_disabled":
      return { message: "This upload link isn't available right now. Ask for a new link later.", canRetry: false };
    default:
      return SERVER_FAULT;
  }
}

/**
 * True when the link answers "already used" after this page asked Clip Dash to check the upload:
 * the earlier check went through (its answer was lost), so the video was received.
 */
export function receivedAfterComplete(problem: DropProblem, completeAttempted: boolean): boolean {
  return completeAttempted && problem.code === "drop_link_used";
}

/** Generous enough for a 1 GB file on a slow connection. */
export const UPLOAD_TIMEOUT_MS = 2 * 3_600_000;
/** No upload progress for this long shows a "still trying" hint. */
export const STALL_MS = 60_000;

/** Why the PUT to storage failed: no connection, the 2-hour timeout, or an HTTP status from storage. */
export function uploadProblem(outcome: "network" | "timeout" | number): DropProblem {
  if (outcome === "network") return UPLOAD_FAILED;
  if (outcome === "timeout") {
    return { message: "The upload took too long and was stopped. Check your connection, then try again.", canRetry: true };
  }
  return { message: `The upload was refused (error ${outcome}). Try again; if it keeps happening, ask for a new link.`, canRetry: true };
}

// ---- State ----

export type DropSessionView = {
  filename: string;
  max_bytes: number;
  team_name: string;
  status: string;
  expires_at: string;
  upload: { url: string; method: string; headers: Record<string, string> } | null;
};

export type DropState =
  | { phase: "loading" }
  | { phase: "ready"; session: DropSessionView; fileError: string | null }
  | { phase: "already_uploaded"; session: DropSessionView }
  | { phase: "uploading"; fileName: string; percent: number; lastProgressAt: number; stalled: boolean }
  | { phase: "checking" }
  | { phase: "done" }
  | { phase: "error"; message: string; canRetry: boolean };

export type DropAction =
  | { type: "session"; session: DropSessionView }
  | { type: "file_refused"; message: string }
  | { type: "upload_started"; fileName: string; at: number }
  | { type: "progress"; loaded: number; total: number; at: number }
  | { type: "tick"; now: number }
  | { type: "checking" }
  | { type: "done" }
  | { type: "failed"; problem: DropProblem }
  | { type: "retry" };

function percentOf(loaded: number, total: number): number {
  if (!(total > 0) || !(loaded > 0)) return 0;
  return Math.min(100, Math.floor((loaded * 100) / total));
}

export function dropReducer(state: DropState, action: DropAction): DropState {
  switch (action.type) {
    case "session":
      return action.session.upload
        ? { phase: "ready", session: action.session, fileError: null }
        : { phase: "already_uploaded", session: action.session };
    case "file_refused":
      return state.phase === "ready" ? { ...state, fileError: action.message } : state;
    case "upload_started":
      return state.phase === "ready"
        ? { phase: "uploading", fileName: action.fileName, percent: 0, lastProgressAt: action.at, stalled: false }
        : state;
    case "progress":
      return state.phase === "uploading"
        ? { ...state, percent: percentOf(action.loaded, action.total), lastProgressAt: action.at, stalled: false }
        : state;
    case "tick": {
      if (state.phase !== "uploading") return state;
      const stalled = action.now - state.lastProgressAt >= STALL_MS;
      return stalled === state.stalled ? state : { ...state, stalled };
    }
    case "checking":
      return state.phase === "uploading" || state.phase === "already_uploaded" ? { phase: "checking" } : state;
    case "done":
      return { phase: "done" };
    case "failed":
      return { phase: "error", message: action.problem.message, canRetry: action.problem.canRetry };
    case "retry":
      return state.phase === "error" && state.canRetry ? { phase: "loading" } : state;
  }
}

/** Leaving now would abort the upload, so the page asks first. */
export function warnBeforeLeaving(state: DropState): boolean {
  return state.phase === "uploading";
}
