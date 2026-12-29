// Settings → AI & API: the tab's pure logic (src/components/settings/ApiAccessTab.tsx). Setup
// snippets, plain-word labels, the key form's checks and request bodies, the keys list reducer and
// activity paging. The server re-checks everything (src/lib/services/apiKeys.ts, audit.ts).
//
// Imported by a "use client" component: import-free, erasable TypeScript only. The types below mirror
// ApiKeyView / AuditView / PublishMode structurally. scripts/test-api-setup-snippets.mjs pins it.

export type KeyMode = "read" | "prepare" | "auto";
export type PublishModeValue = "auto" | "approval" | "off";

export type KeyView = {
  id: string;
  name: string;
  key_prefix: string;
  mode: KeyMode;
  allowed_account_ids: string[] | null;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
  user_id: string;
  is_mine: boolean;
};

export type KeyAccount = { id: string; platform: string; display_name: string };

export type ActivityEvent = {
  id: string;
  at: string;
  action: string;
  outcome: string;
  target_type: string | null;
  target_id: string | null;
  key_name: string | null;
  detail: string | null;
  channel: "rest" | "mcp" | null;
};

export const KEY_PLACEHOLDER = "cd_live_YOUR_KEY";
const REAL_KEY = /^cd_live_[A-Za-z0-9_-]{43}$/;

export const PLATFORM_NAMES: Readonly<Record<string, string>> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  linkedin: "LinkedIn",
  bluesky: "Bluesky",
  x: "X",
  pinterest: "Pinterest",
};
const platformName = (p: string) => PLATFORM_NAMES[p] ?? p;

const origin = (siteUrl: string) => siteUrl.replace(/\/+$/, "");
/** The key to print: the just-created key while it is on screen, otherwise the placeholder. */
const keyOrPlaceholder = (key?: string | null) => (key && REAL_KEY.test(key) ? key : KEY_PLACEHOLDER);

export function curlSnippet(siteUrl: string, key?: string | null): string {
  const api = `${origin(siteUrl)}/api/v1`;
  const auth = `-H "Authorization: Bearer ${keyOrPlaceholder(key)}"`;
  return [
    "# 1. Check the key",
    `curl -s ${api}/me ${auth}`,
    "",
    "# 2. List the accounts this key can post to",
    `curl -s ${api}/accounts ${auth}`,
    "",
    "# 3. Start an upload, PUT the file to put.url, then call complete_url",
    `curl -s -X POST ${api}/uploads ${auth} \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"filename":"clip.mp4","size_bytes":12345678,"content_type":"video/mp4"}'`,
    "",
    "# 4. Create the post. If the answer has an approval_url, open it to approve.",
    `curl -s -X POST ${api}/posts ${auth} \\`,
    `  -H "Content-Type: application/json" -H "Idempotency-Key: any-unique-text" \\`,
    `  -d '{"upload_id":"UPLOAD_ID","caption":"Your caption","targets":[{"account_id":"ACCOUNT_ID"}],"schedule":{"type":"now"}}'`,
  ].join("\n");
}

export function agentSnippet(siteUrl: string, key?: string | null): string {
  return [
    "You can post my videos through the ClipDash API.",
    `Base URL: ${origin(siteUrl)}/api/v1. Send the header "Authorization: Bearer ${keyOrPlaceholder(key)}" on every request.`,
    "1. GET /accounts lists the accounts you may use. Always pass an explicit account_id; never guess between accounts.",
    `2. To upload a video file: POST /uploads with filename, size_bytes and content_type. PUT the file to put.url with the headers given, then POST complete_url. If you can't send files, give me browser_upload_url and I will drop the file there; then poll GET /uploads/{id} until status is "completed".`,
    `3. POST /posts with upload_id, caption, targets and schedule ({"type":"now"} or {"type":"at","at":"<ISO-8601 time with a UTC offset>"}). Send an Idempotency-Key header and reuse the same key if you retry.`,
    "4. If the response has an approval_url, show it to me: nothing is published until I approve it there. Check progress with GET /post-groups/{group_id}.",
    "5. Errors have error.code and error.message; the message says what to do next.",
  ].join("\n");
}

// ── MCP connector ──

export const mcpUrl = (siteUrl: string): string => `${origin(siteUrl)}/api/mcp`;

export type McpClientId = "claude" | "claude_code" | "grok" | "cursor" | "codex" | "chatgpt";

/** A separately labelled, separately copyable block. It holds only lines that run in one shell. */
export type SnippetBlock = { label: string; text: string };

/**
 * One AI app's setup. With `blocks`, the tab copies each block on its own (never `text`, which is then
 * only a lead-in line), and `note` is shown under them.
 */
export type McpClientSnippet = { id: McpClientId; label: string; text: string; blocks?: SnippetBlock[]; note?: string };

/** Setup text per AI app, in tab order. The key follows curlSnippet's rule (keyOrPlaceholder). */
export function mcpClientSnippets(siteUrl: string, key?: string | null): McpClientSnippet[] {
  const mcp = mcpUrl(siteUrl);
  const k = keyOrPlaceholder(key);
  return [
    {
      id: "claude",
      label: "Claude",
      text: [
        "Claude (claude.ai or the desktop app):",
        "1. Settings → Connectors → Add custom connector.",
        `2. Name: ClipDash. URL: ${mcp}`,
        `3. Add a request header: Authorization = Bearer ${k}`,
        "4. Save, then turn the connector on in a chat.",
      ].join("\n"),
    },
    {
      id: "claude_code",
      label: "Claude Code",
      // Like Cursor and Codex: the key sits in an environment variable, not on the command line. One
      // block per shell, so copying a block never runs the other shell's lines.
      text: "In a terminal, run the block for your computer:",
      blocks: [
        {
          label: "macOS / Linux (bash, zsh)",
          text: [
            `export CLIPDASH_API_KEY=${k}`,
            `claude mcp add --transport http clipdash ${mcp} --header "Authorization: Bearer $CLIPDASH_API_KEY"`,
          ].join("\n"),
        },
        {
          label: "Windows (PowerShell)",
          text: [
            `$env:CLIPDASH_API_KEY = "${k}"`,
            `claude mcp add --transport http clipdash ${mcp} --header "Authorization: Bearer $env:CLIPDASH_API_KEY"`,
          ].join("\n"),
        },
      ],
      note: "This saves the key in Claude Code's settings on this computer. Revoke the key here if that computer is shared or lost.",
    },
    {
      id: "grok",
      label: "Grok",
      text: [
        "Grok → Settings → Connectors → Add custom connector:",
        "Name: ClipDash",
        `URL: ${mcp}`,
        `Authentication: API key (Bearer) = ${k}`,
      ].join("\n"),
    },
    {
      id: "cursor",
      label: "Cursor",
      text: [
        `Add to ~/.cursor/mcp.json, then set CLIPDASH_API_KEY=${k} in your environment and restart Cursor:`,
        "{",
        '  "mcpServers": {',
        '    "clipdash": {',
        `      "url": "${mcp}",`,
        '      "headers": { "Authorization": "Bearer ${env:CLIPDASH_API_KEY}" }',
        "    }",
        "  }",
        "}",
      ].join("\n"),
    },
    {
      id: "codex",
      label: "Codex",
      text: [
        "Add to ~/.codex/config.toml:",
        "[mcp_servers.clipdash]",
        `url = "${mcp}"`,
        'bearer_token_env_var = "CLIPDASH_API_KEY"',
        "",
        "Then, in the shell that starts Codex:",
        `export CLIPDASH_API_KEY=${k}`,
      ].join("\n"),
    },
    {
      id: "chatgpt",
      label: "ChatGPT",
      text: "ChatGPT connects to tools only through sign-in, not with an API key. ClipDash does not offer that sign-in yet.",
    },
  ];
}

/** Text the person pastes into their assistant's instructions (the server never sends it). */
export function mcpAgentInstructions(): string {
  return [
    "You can post my videos with the ClipDash tools.",
    "- When I want to post, call open_post_box with what I told you: it shows me a ClipDash box where I choose the rest. If this app can't show it, or I say to skip it, use create_post as below.",
    "- Call list_accounts first and use only account_id values from it. If I have two accounts on one platform and didn't say which, ask me; never guess.",
    `- To get a video in, call create_upload. If you can run commands on the computer that has the file, PUT the file to put.url with the headers given (the curl field has a ready command), then call complete_upload. If you can't, give me browser_upload_url; I'll drop the file there within 2 hours. Then call get_upload until its status is "completed" and usable is true.`,
    "- Call validate_post before create_post and fix what it reports, including each target's warnings and published_text.will_fail.",
    "- Give create_post a new idempotency_key for each new post, and reuse the same key if you retry after an error or a timeout. If create_post says duplicate_post, the post already exists: use get_post instead of posting again.",
    "- If the result says the post is waiting for approval, show me approval_url. Nothing is published until I approve it there. Editing a post, moving it to another time or retrying it can send it back for approval: check approval_required in the result.",
    '- Times need a UTC offset, like 2026-12-10T15:00:00Z. {"type":"now"} posts as soon as it\'s approved.',
    "- TikTok privacy and interaction choices are mine to make on the approval page; don't send them.",
    "- When a tool returns an error, read error.message and error.tool_hint: they say what to do next.",
  ].join("\n");
}

// ── Modes ──

export const DEFAULT_MODE: KeyMode = "prepare";

const MODE_LABELS: Readonly<Record<KeyMode, string>> = {
  read: "Read only",
  prepare: "Prepare posts — you approve each one",
  auto: "Auto-publish where allowed",
};

export const modeLabel = (mode: string): string => MODE_LABELS[mode as KeyMode] ?? mode;

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The three choices with honest explanations. Auto names only the platforms whose publish mode is auto. */
export function modeOptions(publishModes: Record<string, string>): Array<{ value: KeyMode; label: string; description: string }> {
  const autoNames = Object.keys(PLATFORM_NAMES)
    .filter((p) => publishModes[p] === "auto")
    .map(platformName);
  const auto =
    autoNames.length === 0
      ? "Like Prepare posts, for platforms that allow publishing without approval. No platform allows this yet, so every post still waits for your approval."
      : `Like Prepare posts, but ${joinNames(autoNames)} ${autoNames.length === 1 ? "publishes" : "publish"} without your approval. Every other platform needs your approval or isn't available through the API yet. A post you approved or made yourself waits for you again if it is moved earlier.`;
  return [
    { value: "read", label: MODE_LABELS.read, description: "Can look at your accounts, uploads and posts. Can't create or change anything." },
    { value: "prepare", label: MODE_LABELS.prepare, description: "Can upload videos and prepare posts. Nothing is published until you approve it, and a post it edits, moves or retries waits for you again. It can't cancel posts you made on the website." },
    { value: "auto", label: MODE_LABELS.auto, description: auto },
  ];
}

export function publishModeText(mode: string, offReason?: string): string {
  if (mode === "auto") return "Publishes without approval with an Auto key";
  if (mode === "approval") return "Needs your approval";
  return offReason ?? "Not available through the API right now";
}

export const EXPIRY_OPTIONS: ReadonlyArray<{ value: 30 | 90 | 365 | null; label: string }> = [
  { value: null, label: "Never" },
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
  { value: 365, label: "365 days" },
];

// ── Activity wording ──

const ACTION_LABELS: Readonly<Record<string, string>> = {
  request_denied: "Request refused",
  connection_created: "App connected",
  connection_updated: "App's access changed",
  connection_revoked: "App disconnected",
  connection_token_reuse: "App disconnected to be safe",
  connection_code_reuse: "App disconnected to be safe",
  key_created: "Key created",
  key_updated: "Key changed",
  key_revoked: "Key revoked",
  upload_ticket_created: "Upload started",
  upload_completed: "Upload finished",
  upload_rejected: "Upload refused",
  post_created: "Post created",
  post_updated: "Post edited",
  post_cancelled: "Post cancelled",
  post_retried: "Post retried",
  group_approved: "Posts approved",
  group_rejected: "Posts rejected",
  group_expired: "Approval expired, posts removed",
  group_stopped: "Approved posts stopped",
  approval_denied: "Approval refused",
  ai_consent: "Agreed to let an app use the account",
};

export function actionLabel(action: string): string {
  const known = ACTION_LABELS[action];
  if (known) return known;
  const words = action.replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function outcomeLabel(outcome: string): string {
  if (outcome === "ok") return "Done";
  if (outcome === "denied") return "Refused";
  if (outcome === "error") return "Failed";
  return outcome;
}

/** rest = API, mcp = AI app; null is the website, except group_expired, which the nightly worker writes. */
export function channelLabel(channel: string | null, action: string): string {
  if (channel === "rest") return "API";
  if (channel === "mcp") return "AI app (MCP)";
  return action === "group_expired" ? "" : "Website";
}

/** The activity endpoint with the previous page's opaque next_cursor passed back unchanged as `before`. */
export const activityUrl = (path: string, before: string | null): string =>
  before ? `${path}?before=${encodeURIComponent(before)}` : path;

/** The next page goes after the ones shown; an event already shown is not repeated. */
export function appendEvents(shown: ActivityEvent[], page: ActivityEvent[]): ActivityEvent[] {
  const seen = new Set(shown.map((e) => e.id));
  return [...shown, ...page.filter((e) => !seen.has(e.id))];
}

// ── Keys ──

/** An unparseable expiry counts as expired, as on the server. */
export function keyState(key: Pick<KeyView, "revoked_at" | "expires_at">, nowMs: number): "active" | "revoked" | "expired" {
  if (key.revoked_at) return "revoked";
  if (key.expires_at === null) return "active";
  const t = Date.parse(key.expires_at);
  return Number.isFinite(t) && t > nowMs ? "active" : "expired";
}

/** "All my accounts", the names when they are all mine, else a count (a teammate's key names their own accounts). */
export function accountsSummary(allowed: string[] | null, mine: KeyAccount[]): string {
  if (allowed === null) return "All my accounts";
  const byId = new Map(mine.map((a) => [a.id, a]));
  const named = allowed.map((id) => byId.get(id));
  if (named.every((a) => a !== undefined)) {
    return named.map((a) => `${platformName(a!.platform)} · ${a!.display_name}`).join(", ");
  }
  return `${allowed.length} account${allowed.length === 1 ? "" : "s"}`;
}

type Envelope = { ok?: boolean; error?: unknown } | null | undefined;

export type KeysState = { keys: KeyView[]; activeCount: number; limit: number };
export const EMPTY_KEYS: KeysState = { keys: [], activeCount: 0, limit: 0 };

export type KeysAction =
  | { type: "loaded"; keys: KeyView[]; activeCount: number; limit: number }
  | { type: "created"; key: KeyView }
  | { type: "updated"; key: KeyView }
  | { type: "revoked"; id: string; revokedAt: string };

export function keysReducer(state: KeysState, action: KeysAction, nowMs: number): KeysState {
  switch (action.type) {
    case "loaded":
      return { keys: action.keys, activeCount: action.activeCount, limit: action.limit };
    case "created": {
      if (state.keys.some((k) => k.id === action.key.id)) return state;
      const counted = keyState(action.key, nowMs) === "active" ? 1 : 0;
      return { ...state, keys: [action.key, ...state.keys], activeCount: state.activeCount + counted };
    }
    case "updated":
      return { ...state, keys: state.keys.map((k) => (k.id === action.key.id ? action.key : k)) };
    case "revoked": {
      const target = state.keys.find((k) => k.id === action.id);
      if (!target || target.revoked_at) return state;
      const wasActive = keyState(target, nowMs) === "active";
      return {
        ...state,
        keys: state.keys.map((k) => (k.id === action.id ? { ...k, revoked_at: action.revokedAt } : k)),
        activeCount: wasActive ? Math.max(0, state.activeCount - 1) : state.activeCount,
      };
    }
  }
}

// ── The key form ──

export type KeyForm = {
  name: string;
  mode: KeyMode;
  allAccounts: boolean;
  accountIds: string[];
  expiresInDays: 30 | 90 | 365 | null;
  /** The consent box (creating only). Never pre-ticked. */
  consent: boolean;
};

export type CreateKeyBody = {
  name: string;
  mode: KeyMode;
  allowed_account_ids: string[] | null;
  expires_in_days: 30 | 90 | 365 | null;
};
export type UpdateKeyBody = { name?: string; mode?: KeyMode; allowed_account_ids?: string[] | null };

const NAME_MAX = 60;

export const emptyKeyForm = (): KeyForm => ({ name: "", mode: DEFAULT_MODE, allAccounts: true, accountIds: [], expiresInDays: null, consent: false });

/**
 * The edit form for a key. With `mine` (the person's own accounts), allow-list ids that are no longer
 * among them are dropped, so saving never sends back an account that is gone.
 */
export const formFromKey = (key: KeyView, mine?: KeyAccount[]): KeyForm => {
  const known = mine ? new Set(mine.map((a) => a.id)) : null;
  return {
    name: key.name,
    mode: key.mode,
    allAccounts: key.allowed_account_ids === null,
    accountIds: key.allowed_account_ids ? key.allowed_account_ids.filter((id) => !known || known.has(id)) : [],
    expiresInDays: null,
    consent: false,
  };
};

export const STALE_ACCOUNT_MESSAGE =
  "An account you picked is no longer connected to you, so it was taken off the list. Check the accounts and try again.";

/** After account_not_allowed: the form without the refused account (details.account_id); unchanged when none is named. */
export function withoutRefusedAccount(form: KeyForm, json: Envelope): KeyForm {
  const e = json?.error;
  const details = e && typeof e === "object" ? (e as { details?: unknown }).details : undefined;
  const id = details && typeof details === "object" ? (details as { account_id?: unknown }).account_id : undefined;
  return typeof id === "string" ? { ...form, accountIds: form.accountIds.filter((a) => a !== id) } : form;
}

// ── The new-key panel and the key list ──

export const NEW_KEY_TEXT_WARNING = "Anyone who sees this text can use the key. Revoke it here if it leaks.";

export const revokePrompt = (name: string): string => `Revoke \u201c${name}\u201d? Anything using it stops working at once.`;

/** The accessible name of a per-key button ("Edit key Night bot"). */
export const keyButtonLabel = (action: "Edit" | "Revoke", name: string): string => `${action} key ${name}`;

/** The name and account choice, checked the way the server checks them. null = all accounts, never []. */
function checkCommon(form: KeyForm): { ok: true; name: string; accounts: string[] | null } | { ok: false; error: string } {
  const name = form.name.trim();
  if (!name) return { ok: false, error: "Give the key a name, for example the app that will use it." };
  if (name.length > NAME_MAX) return { ok: false, error: `Keep the name to ${NAME_MAX} characters or fewer.` };
  if (form.allAccounts) return { ok: true, name, accounts: null };
  const accounts = [...new Set(form.accountIds)];
  if (accounts.length === 0) return { ok: false, error: "Pick at least one account, or choose All my accounts." };
  return { ok: true, name, accounts };
}

/** The create request, minus consent_version (the tab adds the version of the text it shows). */
export function validateKeyForm(form: KeyForm): { ok: true; body: CreateKeyBody } | { ok: false; error: string } {
  const c = checkCommon(form);
  if (!c.ok) return c;
  if (!form.consent) return { ok: false, error: "Tick the box to agree before creating a key." };
  return { ok: true, body: { name: c.name, mode: form.mode, allowed_account_ids: c.accounts, expires_in_days: form.expiresInDays } };
}

const sameIds = (a: string[] | null, b: string[] | null) =>
  a === null || b === null ? a === b : a.length === b.length && a.every((id) => b.includes(id));

/** Only what changed. The secret and the expiry cannot be edited. */
export function keyUpdateBody(key: KeyView, form: KeyForm): { ok: true; body: UpdateKeyBody } | { ok: false; error: string } {
  const c = checkCommon(form);
  if (!c.ok) return c;
  const body: UpdateKeyBody = {};
  if (c.name !== key.name) body.name = c.name;
  if (form.mode !== key.mode) body.mode = form.mode;
  if (!sameIds(c.accounts, key.allowed_account_ids)) body.allowed_account_ids = c.accounts;
  if (Object.keys(body).length === 0) return { ok: false, error: "Nothing changed." };
  return { ok: true, body };
}

// ── Errors ──

/** The v1 envelope's error.code, else null (website routes send a plain string). */
export function errorCode(json: Envelope): string | null {
  const e = json?.error;
  return e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : null;
}

/** The server's message (v1 envelope or a website string error), else the fallback. */
export function errorText(json: Envelope, fallback: string): string {
  const e = json?.error;
  if (typeof e === "string" && e.trim()) return e;
  if (e && typeof e === "object") {
    const message = (e as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return fallback;
}
