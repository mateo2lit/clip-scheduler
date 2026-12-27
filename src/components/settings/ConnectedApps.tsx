"use client";

// Settings → AI & API → Connected apps: every AI app that signed in with ClipDash, what it may do, and
// Disconnect. While signing in is switched off the server answers 404 and nothing of this is shown.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/app/login/supabaseClient";
import { Modal } from "@/components/Modal";
import { AppAccessFields } from "@/components/settings/AppAccessFields";
import { modeLabel, PLATFORM_NAMES } from "@/lib/apiSetupSnippets";
import { accessBody, formForConnection, givesMore, whatIsMissing, type AccessForm } from "@/lib/oauth/accessForm";
import type { ConnectionList, ConnectionView } from "@/lib/oauth/settings";
import { signInSteps } from "@/lib/oauth/setupSteps";

const CARD = "rounded-3xl border border-white/10 bg-white/[0.03] shadow-[0_20px_70px_rgba(2,6,23,0.45)]";
const HEADING = "text-sm font-medium text-white/60 uppercase tracking-wider";
const SMALL = "text-xs text-white/70 hover:text-white border border-white/10 bg-white/[0.04] hover:bg-white/10 rounded-full px-3 py-1.5 transition-colors disabled:opacity-40";
const DANGER = "text-xs text-red-300 hover:text-red-200 border border-red-500/25 bg-red-500/[0.06] hover:bg-red-500/15 rounded-full px-3 py-1.5 transition-colors disabled:opacity-40";
const PRIMARY = "rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black hover:bg-white/90 transition-colors disabled:opacity-40";
const PATH = "/api/oauth/connections";
const FAILED = "Couldn't load your connected apps.";

async function call(path: string, method = "GET", body?: unknown): Promise<{ status: number; json: any } | null> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    window.location.href = "/login?redirect=" + encodeURIComponent("/settings?tab=api");
    return null;
  }
  const res = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

export type ConnectedAppsState = { status: "loading" } | { status: "off" } | { status: "error" } | { status: "ready"; list: ConnectionList };

/** `enabled`: people can sign in from AI apps, so the setup steps lead with that. */
export function useConnectedApps(): { state: ConnectedAppsState; enabled: boolean; reload: () => Promise<void> } {
  const [state, setState] = useState<ConnectedAppsState>({ status: "loading" });
  const reload = useCallback(async () => {
    try {
      const r = await call(PATH);
      if (!r) return;
      if (r.status === 404) return setState({ status: "off" });
      setState(r.json?.ok ? { status: "ready", list: r.json.data as ConnectionList } : { status: "error" });
    } catch {
      setState({ status: "error" });
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { state, enabled: state.status === "ready", reload };
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const time = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function accountNames(c: ConnectionView, list: ConnectionList): string {
  const count = `${c.account_ids.length} account${c.account_ids.length === 1 ? "" : "s"}`;
  if (!c.is_mine || c.other_workspace) return count;
  const names = c.account_ids.flatMap((id) => list.accounts.find((a) => a.id === id) ?? []).map((a) => `${PLATFORM_NAMES[a.platform] ?? a.platform} · ${a.display_name}`);
  return names.length > 0 ? names.join(", ") : "None that is still connected";
}

function EditDialog({ connection, list, onClose, onSaved }: { connection: ConnectionView; list: ConnectionList; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<AccessForm>(() => formForConnection(connection, list.accounts));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = whatIsMissing(form, connection);
  async function save() {
    setSaving(true);
    setError(null);
    try {
      const r = await call(`${PATH}/${connection.id}`, "PATCH", accessBody(form));
      if (!r) return;
      if (r.json?.ok) return onSaved();
      setError(r.json?.error?.message ?? "Couldn't save the changes. Please try again.");
    } catch {
      setError("Couldn't save the changes. Please try again.");
    }
    setSaving(false);
  }
  return (
    <Modal labelledBy="edit-app-title" onClose={onClose} className="max-w-lg rounded-3xl border border-white/10 bg-[#0b0b0d] p-5 sm:p-6">
      <h2 id="edit-app-title" className="mb-5 text-lg font-semibold">Change access: {connection.app_name}</h2>
      <AppAccessFields
        appName={connection.app_name}
        form={form}
        setForm={(f) => { setForm(f); setError(null); }}
        accounts={list.accounts}
        publishModes={list.publish_modes}
        askConsent={givesMore(connection, form)}
        askAutoConsent={connection.mode !== "auto"}
        idPrefix={`edit-${connection.id}`}
      />
      <div role="alert">{error && <p className="mt-4 text-sm text-red-300">{error}</p>}</div>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button type="button" className={PRIMARY} disabled={saving || missing !== null} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>
        <button type="button" className={SMALL} onClick={onClose} disabled={saving}>Close</button>
        <span className="text-xs text-white/60" aria-live="polite">{missing ?? ""}</span>
      </div>
    </Modal>
  );
}

/** Only while it is true: posts already approved do not stop with the app or the switch. */
function StillGoingOut({ connection: c }: { connection: ConnectionView }) {
  if (!c.has_approved_posts) return null;
  return (
    <p className="mt-2 text-xs leading-relaxed text-amber-200/90">
      Posts from {c.app_name} that are already approved still go out. <Link href="/scheduled" className="underline underline-offset-2 hover:text-amber-100">See or stop them</Link>
    </p>
  );
}

/**
 * "Let me approve in chat", off until the person switches it on here. Nothing an AI app can call changes
 * it, and no tool speaks of it. The sentence says what it risks: we cannot see who presses a button in a chat.
 */
function ChatApprovalSwitch({ connection: c, onSaved }: { connection: ConnectionView; onSaved: () => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = c.allow_chat_approval;
  async function toggle() {
    setSaving(true);
    setError(null);
    try {
      const r = await call(`${PATH}/${c.id}`, "PATCH", { allow_chat_approval: !on });
      if (r?.json?.ok) await onSaved();
      else if (r) setError(r.json?.error?.message ?? "Couldn't save the change. Please try again.");
    } catch {
      setError("Couldn't save the change. Please try again.");
    }
    setSaving(false);
  }
  return (
    <div className="mt-4 flex items-start justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.02] px-4 py-3">
      <div className="min-w-0">
        <p id={`chat-${c.id}`} className="text-sm font-medium text-white/90">Let me approve in chat</p>
        <p id={`chat-${c.id}-about`} className="mt-0.5 text-xs leading-relaxed text-white/60">
          Adds an Approve button to the ClipDash box in your {c.app_name} chats. ClipDash can&apos;t tell who presses it, so {c.app_name} could press Approve itself.
        </p>
        <p className="mt-1 text-xs leading-relaxed text-white/60">You get an email each time, and at least 5 minutes to stop the posts. TikTok posts are always approved on ClipDash.</p>
        <StillGoingOut connection={c} />
        {error && <p className="mt-1 text-xs text-red-300" role="alert">{error}</p>}
      </div>
      <button
        type="button" role="switch" aria-checked={on} aria-labelledby={`chat-${c.id}`} aria-describedby={`chat-${c.id}-about`} disabled={saving} onClick={() => void toggle()}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-40 ${on ? "border-emerald-400/60 bg-emerald-500/70" : "border-white/20 bg-white/10"}`}
      >
        <span className={`absolute left-0.5 top-0.5 h-[18px] w-[18px] rounded-full bg-white transition-transform ${on ? "translate-x-5" : ""}`} />
      </button>
    </div>
  );
}

export function ConnectedApps({ state, reload, emails = {} }: { state: ConnectedAppsState; reload: () => Promise<void>; emails?: Record<string, string> }) {
  const [editing, setEditing] = useState<ConnectionView | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  if (state.status === "loading" || state.status === "off") return null;

  async function disconnect(id: string) {
    setBusy(true);
    setError(null);
    try {
      const r = await call(`${PATH}/${id}`, "DELETE");
      if (!r) return;
      if (r.json?.ok || r.status === 404) {
        setConfirming(null);
        await reload();
      } else setError({ id, message: r.json?.error?.message ?? "Couldn't disconnect it. Please try again." });
    } catch {
      setError({ id, message: "Couldn't disconnect it. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h2 className={HEADING}>Connected apps</h2>
      <p className="mb-4 mt-1 text-xs text-white/60">AI apps that signed in with ClipDash. Changes and disconnecting work at once.</p>
      <div className={`${CARD} divide-y divide-white/5`}>
        {state.status === "error" ? (
          <div className="space-y-3 p-5">
            <p className="text-sm text-red-300" role="alert">{FAILED}</p>
            <button type="button" className={SMALL} onClick={() => void reload()}>Try again</button>
          </div>
        ) : state.list.connections.length === 0 ? (
          <p className="p-5 text-sm text-white/60">No app is connected yet. The steps are below.</p>
        ) : (
          state.list.connections.map((c) => (
            <div key={c.id} className="p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-white/90">
                    {c.app_name} <span className="font-normal text-white/50">({c.return_host})</span>
                  </p>
                  <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs text-white/70 sm:grid-cols-2">
                    <div><dt className="inline text-white/60">Can: </dt><dd className="inline">{modeLabel(c.mode)}</dd></div>
                    <div><dt className="inline text-white/60">Accounts: </dt><dd className="inline break-words">{accountNames(c, state.list)}</dd></div>
                    <div>
                      <dt className="inline text-white/60">Connected: </dt>
                      <dd className="inline">{day(c.connected_at)}{c.is_mine ? "" : ` by ${emails[c.user_id] ?? "a teammate"}`}</dd>
                    </div>
                    <div><dt className="inline text-white/60">Last used: </dt><dd className="inline">{c.last_used_at ? time(c.last_used_at) : "Never"}</dd></div>
                    {c.other_workspace && <div><dt className="inline text-white/60">Workspace: </dt><dd className="inline">{c.other_workspace}</dd></div>}
                  </dl>
                </div>
                <div className="flex gap-2">
                  {c.is_mine && !c.other_workspace && state.list.can_change && (
                    <button type="button" className={SMALL} aria-label={`Change access of ${c.app_name}`} onClick={() => setEditing(c)}>Change access</button>
                  )}
                  <button type="button" className={DANGER} aria-label={`Disconnect ${c.app_name}`} onClick={() => { setConfirming(c.id); setError(null); }}>Disconnect</button>
                </div>
              </div>
              {c.chat_approval_possible && state.list.can_change && <ChatApprovalSwitch connection={c} onSaved={reload} />}
              {confirming === c.id && (
                <div className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/[0.05] p-4">
                  <p className="text-sm text-white/85">Disconnect this app? It stops working at once. Posts that would go out without approval will wait for it.</p>
                  <StillGoingOut connection={c} />
                  <div className="mt-3 flex flex-wrap gap-3">
                    <button type="button" className={SMALL} disabled={busy} onClick={() => setConfirming(null)}>Keep it</button>
                    <button type="button" className={DANGER} disabled={busy} onClick={() => void disconnect(c.id)}>{busy ? "Disconnecting…" : "Disconnect"}</button>
                  </div>
                  {error !== null && error.id === c.id && <p className="mt-2 text-xs text-red-300" role="alert">{error.message}</p>}
                </div>
              )}
            </div>
          ))
        )}
      </div>
      {editing && state.status === "ready" && (
        <EditDialog connection={editing} list={state.list} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />
      )}
    </div>
  );
}

/** "Add this address and sign in": the first way to connect an AI app. The API key comes after it. */
export function SignInSetup() {
  const [site, setSite] = useState("");
  const [tab, setTab] = useState("claude");
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => setSite(window.location.origin), []);
  const apps = signInSteps(site);
  const app = apps.find((a) => a.id === tab) ?? apps[0];
  const url = `${site}/api/mcp`;
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied((c) => (c === text ? null : c)), 2000);
    } catch {
      // The text is on the page to select.
    }
  }
  const CopyButton = ({ text }: { text: string }) => (
    <button type="button" className={SMALL} onClick={() => void copy(text)}><span aria-live="polite">{copied === text ? "Copied" : "Copy"}</span></button>
  );
  return (
    <div className="space-y-4">
      <p className="text-sm text-white/70">Add this address to your AI app and sign in. No key to copy or keep safe.</p>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/40 px-4 py-3">
        <span className="break-all font-mono text-sm text-white/90">{url}</span>
        <CopyButton text={url} />
      </div>
      <div className="flex flex-wrap gap-0.5 rounded-2xl border border-white/10 bg-white/[0.03] p-0.5" role="tablist" aria-label="AI app">
        {apps.map((a) => (
          <button key={a.id} type="button" role="tab" aria-selected={a.id === app.id} onClick={() => setTab(a.id)}
            className={`rounded-full px-3 py-1.5 text-xs transition-colors ${a.id === app.id ? "bg-white/15 text-white" : "text-white/60 hover:text-white/90"}`}>
            {a.label}
          </button>
        ))}
      </div>
      <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-white/80">
        {app.steps.map((s) => <li key={s} className="break-words">{s}</li>)}
      </ol>
      {app.code && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-white/70">{app.code.label}</span>
            <CopyButton text={app.code.text} />
          </div>
          <pre className="overflow-auto whitespace-pre-wrap break-words rounded-2xl border border-white/[0.07] bg-black/40 p-4 font-mono text-xs leading-relaxed text-white/75">{app.code.text}</pre>
        </div>
      )}
      {app.note && <p className="text-xs text-white/60">{app.note}</p>}
    </div>
  );
}
