"use client";

// Settings → AI & API: API keys (create, edit, revoke), setup text for an AI app, publishing by
// platform and the activity log. Pure logic lives in src/lib/apiSetupSnippets.ts.
// A new key is shown once: it lives only in this component's state, is never written to browser
// storage or logged, and is cleared when its panel closes.
import { useCallback, useEffect, useRef, useState } from "react";
import { ConnectedApps, SignInSetup, useConnectedApps } from "@/components/settings/ConnectedApps";
import { supabase } from "@/app/login/supabaseClient";
import { Modal } from "@/components/Modal";
import { AI_CONSENT_VERSION, aiConsentText } from "@/lib/aiConsent";
import { Check, Copy, Key, PencilSimple, Plus } from "@phosphor-icons/react/dist/ssr";
import {
  EMPTY_KEYS,
  EXPIRY_OPTIONS,
  NEW_KEY_TEXT_WARNING,
  PLATFORM_NAMES,
  STALE_ACCOUNT_MESSAGE,
  accountsSummary,
  actionLabel,
  activityUrl,
  agentSnippet,
  appendEvents,
  channelLabel,
  curlSnippet,
  emptyKeyForm,
  errorCode,
  errorText,
  formFromKey,
  keyButtonLabel,
  keyState,
  keyUpdateBody,
  keysReducer,
  mcpAgentInstructions,
  mcpClientSnippets,
  mcpUrl,
  modeLabel,
  modeOptions,
  outcomeLabel,
  publishModeText,
  revokePrompt,
  validateKeyForm,
  withoutRefusedAccount,
  type ActivityEvent,
  type KeyAccount,
  type KeyForm,
  type KeyView,
  type KeysAction,
  type KeysState,
  type McpClientId,
  type SnippetBlock,
} from "@/lib/apiSetupSnippets";

const CARD = "rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)]";
const HEADING = "text-sm font-medium text-white/60 uppercase tracking-wider";
const INPUT =
  "w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white placeholder-white/25 outline-none focus:border-white/20 transition-colors";
const PRIMARY = "rounded-full bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-white/90 transition-colors disabled:opacity-40";
const SMALL =
  "text-xs text-white/50 hover:text-white/80 border border-white/10 bg-white/[0.04] hover:bg-white/10 rounded-full px-2.5 py-1 transition-colors disabled:opacity-40";
const SMALL_DANGER =
  "text-xs text-red-400/70 hover:text-red-400 border border-red-500/15 bg-red-500/[0.04] hover:bg-red-500/10 rounded-full px-2.5 py-1 transition-colors disabled:opacity-40";
// The revoke confirmation's buttons: larger targets, apart from each other.
const CONFIRM_KEEP =
  "text-sm text-white/80 border border-white/15 bg-white/[0.06] hover:bg-white/10 rounded-full px-4 py-2 transition-colors disabled:opacity-40";
const CONFIRM_REVOKE =
  "text-sm text-red-300 border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 rounded-full px-4 py-2 transition-colors disabled:opacity-40";
const ACTIVITY_PATH = "/api/api-keys/activity";
const DISABLED_NOTE = "AI & API isn't available for your workspace yet.";

type Fetched = { status: number; json: any };

/** Calls a website endpoint with the session token. null = the person is being sent to /login. */
async function apiFetch(path: string, init?: { method?: string; body?: unknown }): Promise<Fetched | null> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    window.location.href = "/login";
    return null;
  }
  const res = await fetch(path, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (res.status === 401) {
    window.location.href = "/login";
    return null;
  }
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the textarea fallback
  }
  const ta = document.createElement("textarea");
  try {
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    ta.remove();
  }
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state !== "copied") return;
    const t = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button type="button" className={SMALL} onClick={async () => setState((await copyText(text)) ? "copied" : "failed")}>
        <span className="inline-flex items-center gap-1">
          {state === "copied" ? <Check className="w-3.5 h-3.5" weight="bold" /> : <Copy className="w-3.5 h-3.5" />}
          {state === "copied" ? "Copied" : label}
        </span>
      </button>
      <span className="sr-only" aria-live="polite">
        {state === "copied" ? "Copied" : ""}
      </span>
      {state === "failed" && <span className="text-[11px] text-amber-300/80">Couldn&apos;t copy. Select the text and copy it yourself.</span>}
    </span>
  );
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

type SnippetTab = "agent" | "curl" | McpClientId | "mcp_instructions";

function SetupSnippets({ apiKey, signIn = false }: { apiKey: string | null; signIn?: boolean }) {
  const [tab, setTab] = useState<SnippetTab>("agent");
  const [site, setSite] = useState("");
  useEffect(() => setSite(window.location.origin), []);
  const tabs: Array<{ id: SnippetTab; label: string; text: string; blocks?: SnippetBlock[]; note?: string }> = [
    { id: "agent", label: "Tell your AI assistant", text: agentSnippet(site, apiKey) },
    { id: "curl", label: "curl", text: curlSnippet(site, apiKey) },
    // ChatGPT only signs in, so with that switched on it is under "Sign in" and has no key setup.
    ...mcpClientSnippets(site, apiKey).filter((c) => !(signIn && c.id === "chatgpt")),
    { id: "mcp_instructions", label: "MCP instructions", text: mcpAgentInstructions() },
  ];
  const current = tabs.find((t) => t.id === tab) ?? tabs[0];
  const { text, blocks } = current;
  const isMcpTab = tab !== "agent" && tab !== "curl";
  const serverUrl = mcpUrl(site);
  const PRE = "max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-2xl border border-white/[0.07] bg-black/40 p-4 text-xs leading-relaxed text-white/75 font-mono";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap gap-0.5 rounded-2xl border border-white/10 bg-white/[0.03] p-0.5" role="tablist">
          {tabs.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`rounded-full px-3 py-1 text-xs transition-colors ${tab === id ? "bg-white/15 text-white" : "text-white/50 hover:text-white/80"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {!blocks && <CopyButton text={text} />}
      </div>
      {isMcpTab && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/50">
          <span>
            MCP server URL: <span className="font-mono text-white/70 break-all">{serverUrl}</span>
          </span>
          <CopyButton text={serverUrl} label="Copy URL" />
        </div>
      )}
      {blocks ? (
        <>
          <p className="text-xs text-white/60">{text}</p>
          {blocks.map((b) => (
            <div key={b.label} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-white/70">{b.label}</span>
                <CopyButton text={b.text} />
              </div>
              <pre className={PRE}>{b.text}</pre>
            </div>
          ))}
          {current.note && <p className="text-xs text-white/50">{current.note}</p>}
        </>
      ) : (
        <pre className={PRE}>{text}</pre>
      )}
    </div>
  );
}

function KeyFormFields({
  form,
  setForm,
  accounts,
  publishModes,
  showExpiry,
  idPrefix,
}: {
  form: KeyForm;
  setForm: (f: KeyForm) => void;
  accounts: KeyAccount[];
  publishModes: Record<string, string>;
  showExpiry: boolean;
  idPrefix: string;
}) {
  const toggleAccount = (id: string) =>
    setForm({ ...form, accountIds: form.accountIds.includes(id) ? form.accountIds.filter((a) => a !== id) : [...form.accountIds, id] });
  return (
    <div className="space-y-5">
      <div>
        <label htmlFor={`${idPrefix}-name`} className="block text-xs font-medium text-white/50 mb-1.5">
          Name
        </label>
        <input
          id={`${idPrefix}-name`}
          value={form.name}
          maxLength={60}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder="For example: My assistant"
          className={INPUT}
          autoComplete="off"
        />
      </div>

      <fieldset>
        <legend className="text-xs font-medium text-white/50 mb-1.5">What this key may do</legend>
        <div className="grid gap-2 md:grid-cols-3">
          {modeOptions(publishModes).map((opt) => (
            <label
              key={opt.value}
              className={`cursor-pointer rounded-2xl border px-3.5 py-3 transition-colors ${
                form.mode === opt.value ? "border-white/30 bg-white/[0.07]" : "border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.04]"
              }`}
            >
              <span className="flex items-start gap-2">
                <input
                  type="radio"
                  name={`${idPrefix}-mode`}
                  value={opt.value}
                  checked={form.mode === opt.value}
                  onChange={() => setForm({ ...form, mode: opt.value })}
                  className="mt-0.5 accent-white"
                />
                <span>
                  <span className="block text-sm font-medium text-white/90">{opt.label}</span>
                  <span className="block text-xs text-white/60 mt-0.5">{opt.description}</span>
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-xs font-medium text-white/50 mb-1.5">Accounts it can use</legend>
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm text-white/80">
            <input
              type="radio"
              name={`${idPrefix}-accounts`}
              checked={form.allAccounts}
              onChange={() => setForm({ ...form, allAccounts: true })}
              className="accent-white"
            />
            All my accounts
          </label>
          <label className="flex items-center gap-2 text-sm text-white/80">
            <input
              type="radio"
              name={`${idPrefix}-accounts`}
              checked={!form.allAccounts}
              onChange={() => setForm({ ...form, allAccounts: false })}
              className="accent-white"
            />
            Only the accounts I pick
          </label>
          {!form.allAccounts && (
            <div className="ml-6 space-y-1.5">
              {accounts.length === 0 ? (
                <p className="text-xs text-white/60">You haven&apos;t connected any accounts yet. Connect one under Connected Accounts first.</p>
              ) : (
                accounts.map((a) => (
                  <label key={a.id} className="flex items-center gap-2 text-sm text-white/70">
                    <input type="checkbox" checked={form.accountIds.includes(a.id)} onChange={() => toggleAccount(a.id)} className="accent-white" />
                    <span className="text-white/60">{PLATFORM_NAMES[a.platform] ?? a.platform}</span>
                    <span className="truncate">{a.display_name}</span>
                  </label>
                ))
              )}
            </div>
          )}
          <p className="text-xs text-white/60">A key only reaches accounts you connected yourself, never a teammate&apos;s.</p>
        </div>
      </fieldset>

      {showExpiry && (
        <fieldset>
          <legend className="text-xs font-medium text-white/50 mb-1.5">Expires</legend>
          <div className="flex flex-wrap gap-2">
            {EXPIRY_OPTIONS.map((opt) => (
              <label
                key={String(opt.value)}
                className={`cursor-pointer rounded-full border px-3 py-1 text-xs transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-white/50 ${
                  form.expiresInDays === opt.value ? "border-white/30 bg-white/10 text-white" : "border-white/10 text-white/55 hover:bg-white/5"
                }`}
              >
                <input
                  type="radio"
                  name={`${idPrefix}-expiry`}
                  checked={form.expiresInDays === opt.value}
                  onChange={() => setForm({ ...form, expiresInDays: opt.value })}
                  className="sr-only"
                />
                {opt.label}
              </label>
            ))}
          </div>
          <p className="text-xs text-white/60 mt-1.5">Bots that run unattended should use Never; revoke the key here if you stop using it.</p>
        </fieldset>
      )}
    </div>
  );
}

function NewKeyPanel({ apiKey, onClose }: { apiKey: string; onClose: () => void }) {
  // Leaving the page while the key is on screen loses it for good: ask first.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  // Escape or a click beside the panel asks first, for the same reason.
  function askBeforeClosing() {
    if (confirm("Have you copied the key? It won't be shown again.")) onClose();
  }

  return (
    <Modal labelledBy="new-key-title" onClose={askBeforeClosing} className="max-w-2xl">
      <div className={`${CARD} bg-[#0b0b0b] p-5 sm:p-6 space-y-5`}>
        <div>
          <h3 id="new-key-title" className="text-base font-semibold">
            Your new API key
          </h3>
          <p className="mt-1 text-sm text-amber-300/90">Copy it now. For your safety it won&apos;t be shown again.</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <input
            readOnly
            value={apiKey}
            aria-label="Your new API key"
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            className={`${INPUT} font-mono text-xs`}
            autoComplete="off"
            spellCheck={false}
          />
          <CopyButton text={apiKey} label="Copy key" />
        </div>
        <div>
          <p className="text-xs font-medium text-white/50 mb-2">Set up your AI app with this key</p>
          <SetupSnippets apiKey={apiKey} />
          <p className="mt-2 text-xs text-amber-300/80">{NEW_KEY_TEXT_WARNING}</p>
        </div>
        <div className="flex justify-end">
          <button type="button" className={PRIMARY} onClick={onClose}>
            I&apos;ve copied it, close
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function ApiAccessTab() {
  const apps = useConnectedApps();
  const [load, setLoad] = useState<"loading" | "ready" | "error" | "disabled">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [keys, setKeys] = useState<KeysState>(EMPTY_KEYS);
  const [accounts, setAccounts] = useState<KeyAccount[]>([]);
  const [publishModes, setPublishModes] = useState<Record<string, string>>({});
  const [offReasons, setOffReasons] = useState<Record<string, string>>({});
  const [role, setRole] = useState<string | null>(null);
  const [emails, setEmails] = useState<Record<string, string>>({});

  const [createForm, setCreateForm] = useState<KeyForm>(emptyKeyForm);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const createButtonRef = useRef<HTMLButtonElement>(null);

  const [editing, setEditing] = useState<{ key: KeyView; form: KeyForm } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<{ id: string; message: string } | null>(null);

  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [activityLoad, setActivityLoad] = useState<"loading" | "ready" | "error">("loading");
  const [activityError, setActivityError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  const dispatch = (action: KeysAction) => setKeys((prev) => keysReducer(prev, action, Date.now()));
  const teamWide = role === "owner" || role === "admin";

  const loadActivity = useCallback(async () => {
    setActivityLoad("loading");
    setActivityError(null);
    try {
      const r = await apiFetch(activityUrl(ACTIVITY_PATH, null));
      if (!r) return;
      if (!r.json?.ok) throw new Error(errorText(r.json, "Couldn't load the activity."));
      setEvents(r.json.data.events ?? []);
      setNextCursor(r.json.data.next_cursor ?? null);
      setActivityLoad("ready");
    } catch (e) {
      setActivityError(e instanceof Error && e.message ? e.message : "Couldn't load the activity.");
      setActivityLoad("error");
    }
  }, []);

  const loadTeam = useCallback(async () => {
    // Only for wording: whose key it is and what the lists include. A failure leaves "a teammate".
    try {
      const r = await apiFetch("/api/team/me");
      if (!r?.json?.ok) return;
      setRole(r.json.role ?? null);
      const map: Record<string, string> = {};
      for (const m of (r.json.members ?? []) as Array<{ userId: string; email: string | null }>) if (m.email) map[m.userId] = m.email;
      setEmails(map);
    } catch {
      // keep the neutral wording
    }
  }, []);

  const loadKeys = useCallback(async () => {
    setLoad("loading");
    setLoadError(null);
    try {
      const r = await apiFetch("/api/api-keys");
      if (!r) return;
      if (!r.json?.ok) throw new Error(errorText(r.json, "Couldn't load your API keys."));
      const d = r.json.data;
      if (!d.enabled) {
        setLoad("disabled");
        return;
      }
      setKeys((prev) => keysReducer(prev, { type: "loaded", keys: d.keys ?? [], activeCount: d.active_count ?? 0, limit: d.limit ?? 0 }, Date.now()));
      setAccounts(d.accounts ?? []);
      setPublishModes(d.publish_modes ?? {});
      setOffReasons(d.off_reasons ?? {});
      setLoad("ready");
      void loadTeam();
      void loadActivity();
    } catch (e) {
      setLoadError(e instanceof Error && e.message ? e.message : "Couldn't load your API keys.");
      setLoad("error");
    }
  }, [loadActivity, loadTeam]);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  /** A message for the person; api_access_disabled switches the whole tab to the neutral note. */
  function failure(r: Fetched, fallback: string): string | null {
    const code = errorCode(r.json);
    if (code === "api_access_disabled") {
      setLoad("disabled");
      return null;
    }
    if (code === "account_not_allowed") return STALE_ACCOUNT_MESSAGE;
    if (code === "api_key_not_found") return "This key was revoked or removed. Reload the page to see the current list.";
    return errorText(r.json, fallback);
  }

  async function createKey() {
    if (creating) return;
    const v = validateKeyForm(createForm);
    if (!v.ok) {
      setCreateError(v.error);
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const r = await apiFetch("/api/api-keys", { method: "POST", body: { ...v.body, consent_version: AI_CONSENT_VERSION } });
      if (!r) return;
      if (!r.json?.ok) {
        if (errorCode(r.json) === "account_not_allowed") setCreateForm((f) => withoutRefusedAccount(f, r.json));
        setCreateError(failure(r, "Couldn't create the key. Try again."));
        return;
      }
      dispatch({ type: "created", key: r.json.data.api_key });
      setCreatedKey(r.json.data.key);
      setCreateForm(emptyKeyForm());
      void loadActivity();
    } catch {
      setCreateError("Couldn't reach Clip Dash. Check your connection and try again.");
    } finally {
      setCreating(false);
    }
  }

  async function saveEdit() {
    if (!editing || saving) return;
    const v = keyUpdateBody(editing.key, editing.form);
    if (!v.ok) {
      setEditError(v.error);
      return;
    }
    setSaving(true);
    setEditError(null);
    try {
      const r = await apiFetch(`/api/api-keys/${encodeURIComponent(editing.key.id)}`, { method: "PATCH", body: v.body });
      if (!r) return;
      if (!r.json?.ok) {
        if (errorCode(r.json) === "account_not_allowed") setEditing((e) => (e ? { key: e.key, form: withoutRefusedAccount(e.form, r.json) } : e));
        setEditError(failure(r, "Couldn't save the changes. Try again."));
        return;
      }
      dispatch({ type: "updated", key: r.json.data });
      setEditing(null);
      void loadActivity();
    } catch {
      setEditError("Couldn't reach Clip Dash. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function revokeKey(id: string) {
    if (revoking) return;
    setRevoking(id);
    setRevokeError(null);
    try {
      const r = await apiFetch(`/api/api-keys/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!r) return;
      if (!r.json?.ok) {
        setRevokeError({ id, message: failure(r, "Couldn't revoke the key. Try again.") ?? DISABLED_NOTE });
        return;
      }
      dispatch({ type: "revoked", id, revokedAt: r.json.data.revoked_at });
      setConfirmRevoke(null);
      if (editing?.key.id === id) setEditing(null);
      void loadActivity();
    } catch {
      setRevokeError({ id, message: "Couldn't reach Clip Dash. Check your connection and try again." });
    } finally {
      setRevoking(null);
    }
  }

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const r = await apiFetch(activityUrl(ACTIVITY_PATH, nextCursor));
      if (!r) return;
      if (!r.json?.ok) {
        setMoreError(errorText(r.json, "Couldn't load more activity. Try again."));
        return;
      }
      setEvents((prev) => appendEvents(prev, r.json.data.events ?? []));
      setNextCursor(r.json.data.next_cursor ?? null);
    } catch {
      setMoreError("Couldn't reach Clip Dash. Check your connection and try again.");
    } finally {
      setLoadingMore(false);
    }
  }

  if (load === "loading") {
    return (
      <section className="mt-0">
        <h2 className={`${HEADING} mb-4`}>AI &amp; API</h2>
        <div className={`${CARD} p-5 text-sm text-white/60`} aria-live="polite">
          Loading…
        </div>
      </section>
    );
  }

  if (load === "disabled") {
    return (
      <section className="mt-0">
        <h2 className={`${HEADING} mb-4`}>AI &amp; API</h2>
        <div className={`${CARD} p-5 text-sm text-white/55`}>{DISABLED_NOTE}</div>
      </section>
    );
  }

  if (load === "error") {
    return (
      <section className="mt-0">
        <h2 className={`${HEADING} mb-4`}>AI &amp; API</h2>
        <div className={`${CARD} p-5 space-y-3`}>
          <p className="text-sm text-red-400" role="alert">
            {loadError}
          </p>
          <button type="button" className={SMALL} onClick={() => void loadKeys()}>
            Try again
          </button>
        </div>
      </section>
    );
  }

  const now = Date.now();

  return (
    <section className="mt-0 space-y-8">
      <ConnectedApps state={apps.state} reload={apps.reload} emails={emails} />
      {apps.enabled && (
        <div>
          <h2 className={`${HEADING} mb-4`}>Connect an AI app</h2>
          <div className={`${CARD} p-5`}>
            <SignInSetup />
          </div>
        </div>
      )}

      {/* Keys */}
      <div>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className={HEADING}>API keys</h2>
            <p className="text-xs text-white/60 mt-1">
              {teamWide ? "Every key in this workspace." : "The keys you created."} Keys let an AI app or script use Clip Dash for you.
            </p>
          </div>
          {keys.limit > 0 && (
            <p className="text-xs text-white/60">
              {keys.activeCount} of {keys.limit} active keys
            </p>
          )}
        </div>
        <div className={`${CARD} divide-y divide-white/5`}>
          {keys.keys.length === 0 ? (
            <p className="p-5 text-sm text-white/60">No keys yet. Create one below.</p>
          ) : (
            keys.keys.map((k) => {
              const state = keyState(k, now);
              const active = state === "active";
              const owner = k.is_mine ? "You" : (emails[k.user_id] ?? "A teammate");
              return (
                <div key={k.id} className={`p-4 sm:p-5 ${active ? "" : "opacity-60"}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Key className="w-4 h-4 text-white/60 shrink-0" />
                        <span className="font-medium text-white/90 break-all">{k.name}</span>
                        <span
                          className={`text-[11px] px-2 py-0.5 rounded-full border ${
                            active ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-300" : "border-white/10 bg-white/[0.04] text-white/60"
                          }`}
                        >
                          {state === "active" ? "Active" : state === "revoked" ? "Revoked" : "Expired"}
                        </span>
                      </div>
                      <div className="mt-1.5 font-mono text-xs text-white/50">{k.key_prefix}…</div>
                      <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                        <div>
                          <dt className="inline text-white/60">Can: </dt>
                          <dd className="inline text-white/70">{modeLabel(k.mode)}</dd>
                        </div>
                        <div>
                          <dt className="inline text-white/60">Accounts: </dt>
                          <dd className="inline text-white/70">{accountsSummary(k.allowed_account_ids, accounts)}</dd>
                        </div>
                        <div>
                          <dt className="inline text-white/60">Created: </dt>
                          <dd className="inline text-white/70">
                            {fmtDate(k.created_at)}
                            {teamWide ? ` by ${owner}` : ""}
                          </dd>
                        </div>
                        <div>
                          <dt className="inline text-white/60">Last used: </dt>
                          <dd className="inline text-white/70">{k.last_used_at ? fmtTime(k.last_used_at) : "Never"}</dd>
                        </div>
                        <div>
                          <dt className="inline text-white/60">{state === "revoked" ? "Revoked: " : "Expires: "}</dt>
                          <dd className="inline text-white/70">
                            {state === "revoked" && k.revoked_at ? fmtDate(k.revoked_at) : k.expires_at ? fmtDate(k.expires_at) : "Never"}
                          </dd>
                        </div>
                      </dl>
                    </div>
                    {active && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {k.is_mine && (
                          <button
                            type="button"
                            className={SMALL}
                            aria-label={keyButtonLabel("Edit", k.name)}
                            onClick={() => {
                              setEditing({ key: k, form: formFromKey(k, accounts) });
                              setEditError(null);
                            }}
                          >
                            <span className="inline-flex items-center gap-1">
                              <PencilSimple className="w-3.5 h-3.5" /> Edit
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          className={SMALL_DANGER}
                          aria-label={keyButtonLabel("Revoke", k.name)}
                          onClick={() => {
                            setConfirmRevoke(k.id);
                            setRevokeError(null);
                          }}
                        >
                          Revoke
                        </button>
                      </div>
                    )}
                  </div>

                  {active && confirmRevoke === k.id && (
                    <div className="mt-3 rounded-2xl border border-red-500/20 bg-red-500/[0.05] px-4 py-3">
                      <p className="text-sm text-red-300 break-words">{revokePrompt(k.name)}</p>
                      <div className="mt-3 flex flex-wrap gap-3">
                        <button type="button" className={CONFIRM_KEEP} onClick={() => setConfirmRevoke(null)} disabled={revoking === k.id}>
                          Keep it
                        </button>
                        <button type="button" className={CONFIRM_REVOKE} onClick={() => void revokeKey(k.id)} disabled={revoking === k.id}>
                          {revoking === k.id ? "Revoking…" : "Yes, revoke it"}
                        </button>
                      </div>
                    </div>
                  )}
                  {revokeError?.id === k.id && (
                    <p className="mt-2 text-xs text-red-400" role="alert">
                      {revokeError.message}
                    </p>
                  )}

                  {active && editing?.key.id === k.id && (
                    <div className="mt-4 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-4">
                      <KeyFormFields
                        form={editing.form}
                        setForm={(f) => setEditing({ key: editing.key, form: f })}
                        accounts={accounts}
                        publishModes={publishModes}
                        showExpiry={false}
                        idPrefix={`edit-${k.id}`}
                      />
                      <p className="text-xs text-white/60">The key itself and its expiry can&apos;t be changed. To change them, create a new key and revoke this one.</p>
                      {editError && (
                        <p className="text-xs text-red-400" role="alert">
                          {editError}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className={PRIMARY} onClick={() => void saveEdit()} disabled={saving}>
                          {saving ? "Saving…" : "Save changes"}
                        </button>
                        <button type="button" className={SMALL} onClick={() => setEditing(null)} disabled={saving}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Create */}
      <div>
        <h2 className={`${HEADING} mb-4`}>Create a key</h2>
        <div className={`${CARD} p-5 space-y-5`}>
          <KeyFormFields
            form={createForm}
            setForm={(f) => {
              setCreateForm(f);
              setCreateError(null);
            }}
            accounts={accounts}
            publishModes={publishModes}
            showExpiry
            idPrefix="create"
          />
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.02] p-4">
            <input
              type="checkbox"
              checked={createForm.consent}
              onChange={(e) => {
                setCreateForm({ ...createForm, consent: e.target.checked });
                setCreateError(null);
              }}
              className="mt-0.5 h-4 w-4 shrink-0 accent-white"
            />
            <span className="text-sm text-white/75">{aiConsentText(null)}</span>
          </label>
          {createError && (
            <p className="text-xs text-red-400" role="alert">
              {createError}
            </p>
          )}
          <button ref={createButtonRef} type="button" className={PRIMARY} onClick={() => void createKey()} disabled={creating}>
            <span className="inline-flex items-center gap-1.5">
              <Plus className="w-4 h-4" weight="bold" />
              {creating ? "Creating…" : "Create key"}
            </span>
          </button>
        </div>
      </div>

      {/* Setup */}
      <div>
        <h2 className={`${HEADING} mb-4`}>{apps.enabled ? "Or set up an app with an API key" : "Set up your AI app"}</h2>
        <div className={`${CARD} p-5 space-y-3`}>
          <p className="text-sm text-white/50">
            Connect an AI app to Clip Dash&apos;s MCP server, give your AI assistant this text, or try the API with curl. Replace{" "}
            <span className="font-mono text-white/70">cd_live_YOUR_KEY</span> with your key.
          </p>
          <SetupSnippets apiKey={null} signIn={apps.enabled} />
        </div>
      </div>

      {/* Publishing by platform */}
      <div>
        <h2 className={`${HEADING} mb-4`}>Publishing by platform</h2>
        <div className={`${CARD} divide-y divide-white/5`}>
          {Object.keys(PLATFORM_NAMES)
            .filter((p) => publishModes[p])
            .map((p) => (
              <div key={p} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                <span className="text-white/80">{PLATFORM_NAMES[p]}</span>
                <span className="text-white/60">{publishModeText(publishModes[p], offReasons[p])}</span>
              </div>
            ))}
        </div>
      </div>

      {/* Activity */}
      <div>
        <h2 className={HEADING}>Activity</h2>
        <p className="text-xs text-white/60 mt-1 mb-4">
          {teamWide
            ? "What every key and approval in this workspace did, newest first. Kept for 90 days; agreements to let an app use an account are kept longer."
            : "What you and your keys did, newest first. Kept for 90 days; agreements to let an app use your account are kept longer. Changes a workspace owner or admin made to your keys are not listed here."}
        </p>
        <div className={`${CARD} divide-y divide-white/5`}>
          {activityLoad === "loading" && <p className="p-5 text-sm text-white/60">Loading…</p>}
          {activityLoad === "error" && (
            <div className="p-5 space-y-3">
              <p className="text-sm text-red-400" role="alert">
                {activityError}
              </p>
              <button type="button" className={SMALL} onClick={() => void loadActivity()}>
                Try again
              </button>
            </div>
          )}
          {activityLoad === "ready" && events.length === 0 && <p className="p-5 text-sm text-white/60">Nothing yet.</p>}
          {activityLoad === "ready" &&
            events.map((ev) => {
              const channel = channelLabel(ev.channel, ev.action);
              return (
                <div key={ev.id} className="px-5 py-3 text-sm">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-xs text-white/60 tabular-nums">{fmtTime(ev.at)}</span>
                    <span className="text-white/85">{actionLabel(ev.action)}</span>
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full border ${
                        ev.outcome === "ok"
                          ? "border-emerald-400/20 bg-emerald-400/[0.07] text-emerald-300/90"
                          : "border-red-500/20 bg-red-500/[0.07] text-red-300/90"
                      }`}
                    >
                      {outcomeLabel(ev.outcome)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-white/60">
                    {ev.key_name && <span>By {ev.key_name}</span>}
                    {channel && <span>{channel}</span>}
                    {ev.detail && <span className="break-all">{ev.detail}</span>}
                  </div>
                </div>
              );
            })}
          {activityLoad === "ready" && nextCursor && (
            <div className="p-4 space-y-2">
              <button type="button" className={SMALL} onClick={() => void loadMore()} disabled={loadingMore}>
                {loadingMore ? "Loading…" : "Load more"}
              </button>
              {moreError && (
                <p className="text-xs text-red-400" role="alert">
                  {moreError}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {createdKey && (
        <NewKeyPanel
          apiKey={createdKey}
          onClose={() => {
            setCreatedKey(null);
            // Back to where the person was: the Create key button (after the panel has gone).
            setTimeout(() => createButtonRef.current?.focus(), 0);
          }}
        />
      )}
    </section>
  );
}
