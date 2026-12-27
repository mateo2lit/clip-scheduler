"use client";

// What the person sees before an AI app may use their account. The app's name comes from our own list
// and everything is drawn as text. Allow works only once the page has been in view for a second and
// every choice is made, so a stray double click cannot press it. The answer goes to our own route with
// the website's session; that route sends back the one address the browser may go to next.
import { useCallback, useEffect, useState } from "react";
import { Desktop, SealCheck, WarningCircle } from "@phosphor-icons/react/dist/ssr";
import { supabase } from "@/app/login/supabaseClient";
import { AppAccessFields } from "@/components/settings/AppAccessFields";
import { accessBody, isReturnAddress, newAccessForm, whatIsMissing, type AccessForm } from "@/lib/oauth/accessForm";
import type { ConsentView, Unavailable } from "@/lib/oauth/consent";

type State = { kind: "loading" } | { kind: "stopped"; message: string } | { kind: "ready"; view: ConsentView };

const VIEW_DELAY_MS = 1000;
const LOST = "We couldn't reach Clip Dash. Check your connection and try again.";

const here = () => window.location.pathname + window.location.search;
function goToLogin() {
  window.location.href = `/login?redirect=${encodeURIComponent(here())}`;
}

/** Calls the page's route with the session's token. null = the person is being sent to log in. */
async function call(path: string, body?: unknown): Promise<{ ok: boolean; data?: any; message: string; code: string } | null> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    goToLogin();
    return null;
  }
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  if (res.status === 401) {
    goToLogin();
    return null;
  }
  const json = await res.json().catch(() => null);
  return { ok: res.ok && json?.ok === true, data: json?.data, message: json?.error?.message ?? "Something went wrong. Please try again.", code: json?.error?.code ?? "" };
}

const UNAVAILABLE: Record<Unavailable, { title: string; text: string; link?: { href: string; label: string } }> = {
  not_enabled: {
    title: "Not available for your account yet",
    text: "Connecting AI apps is still in limited preview, and this workspace is not part of it yet. Contact support to ask for access.",
    link: { href: "/support", label: "Contact support" },
  },
  paused: {
    title: "Your workspace is paused",
    text: "AI apps can connect again as soon as the workspace is active. The workspace owner can see its status in Settings.",
    link: { href: "/settings?tab=subscription", label: "Open Settings" },
  },
  no_accounts: {
    title: "No social accounts here yet",
    text: "This Clip Dash account has no social accounts connected by you. Connect one first, or switch to the account you normally use. Then start again from your AI app.",
    link: { href: "/settings?tab=connected", label: "Connect an account" },
  },
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-[#050505] px-4 py-8 text-white sm:py-12">
      <div className="mx-auto w-full max-w-lg">
        <img src="/logo.svg" alt="Clip Dash" className="mx-auto mb-6 h-10 w-auto" />
        {children}
      </div>
    </main>
  );
}

const CARD = "rounded-3xl border border-white/10 bg-white/[0.03]";
const BUTTON = "min-h-12 flex-1 rounded-full px-6 py-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40";
const YES = `${BUTTON} bg-white text-black hover:bg-white/90`;
const NO = `${BUTTON} border border-white/20 text-white/90 hover:bg-white/[0.06]`;

export function ConsentClient({ requestId }: { requestId: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [form, setForm] = useState<AccessForm | null>(null);
  const [inView, setInView] = useState(false);
  const [sending, setSending] = useState<"allow" | "cancel" | "done" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const r = await call(`/api/oauth/consent?r=${encodeURIComponent(requestId)}`);
      if (!r) return;
      if (!r.ok) return setState({ kind: "stopped", message: r.message });
      const view = r.data as ConsentView;
      setForm(newAccessForm(view.accounts));
      setState({ kind: "ready", view });
    } catch {
      setState({ kind: "stopped", message: LOST });
    }
  }, [requestId]);
  useEffect(() => { void load(); }, [load]);

  // A window that covered this one can close under a second click: wait a moment after every return.
  const ready = state.kind === "ready";
  useEffect(() => {
    if (!ready) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const restart = () => {
      clearTimeout(timer);
      setInView(false);
      if (document.visibilityState === "visible") timer = setTimeout(() => setInView(true), VIEW_DELAY_MS);
    };
    restart();
    document.addEventListener("visibilitychange", restart);
    window.addEventListener("focus", restart);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", restart);
      window.removeEventListener("focus", restart);
    };
  }, [ready]);

  async function answer(decision: "allow" | "cancel") {
    if (sending || !form) return;
    setSending(decision);
    setError(null);
    try {
      const r = await call("/api/oauth/consent", { r: requestId, decision, ...(decision === "allow" ? accessBody(form) : {}) });
      if (!r) return;
      if (r.ok && isReturnAddress(r.data?.redirect_to)) {
        setSending("done");
        window.location.assign(r.data.redirect_to);
        return;
      }
      if (r.code === "request_gone") setState({ kind: "stopped", message: r.message });
      else setError(r.message);
    } catch {
      setError(LOST);
    }
    setSending(null);
  }

  async function switchAccount() {
    const back = here();
    await supabase.auth.signOut({ scope: "local" }); // this device only
    window.location.href = `/login?redirect=${encodeURIComponent(back)}`;
  }

  if (state.kind === "loading") {
    return <Shell><div className={`${CARD} p-6 text-center text-sm text-white/60`} aria-live="polite">Loading…</div></Shell>;
  }
  if (state.kind === "stopped" || !form) {
    return (
      <Shell>
        <div className={`${CARD} p-6 text-center sm:p-8`} role="alert">
          <WarningCircle className="mx-auto h-9 w-9 text-amber-300" weight="duotone" />
          <h1 className="mt-4 text-xl font-semibold">This sign-in can&apos;t continue</h1>
          <p className="mt-2 text-sm leading-relaxed text-white/70">{state.kind === "stopped" ? state.message : LOST}</p>
          {state.kind === "stopped" && state.message === LOST && (
            <button type="button" className={`${NO} mt-5`} onClick={() => void load()}>Try again</button>
          )}
        </div>
      </Shell>
    );
  }

  const { view } = state;
  const { app, return_to: to } = view;
  const missing = whatIsMissing(form);
  const stop = view.unavailable ? UNAVAILABLE[view.unavailable] : null;
  if (sending === "done") {
    return (
      <Shell>
        <div className={`${CARD} p-6 text-center sm:p-8`} role="status">
          <SealCheck className="mx-auto h-9 w-9 text-emerald-300" weight="duotone" />
          <h1 className="mt-4 text-xl font-semibold">Going back to {to.loopback ? "your app" : app.name}</h1>
          <p className="mt-2 text-sm text-white/70">{to.loopback ? "You can close this page when the app says it is connected." : "One moment…"}</p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <div className={`${CARD} p-5 sm:p-7`}>
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-white/15 bg-white/10 text-2xl font-semibold" aria-hidden>
            {to.loopback && app.id === "local" ? <Desktop className="h-7 w-7" weight="duotone" /> : app.name.charAt(0)}
          </div>
          <h1 className="mt-4 text-xl font-semibold leading-snug sm:text-2xl">{app.name} wants to use your Clip Dash account</h1>
          {!to.loopback && (
            <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-emerald-300">
              <SealCheck className="h-4 w-4" weight="fill" /> Verified: {to.host}
            </p>
          )}
        </div>

        <p className="mt-5 rounded-2xl bg-white/[0.04] px-4 py-3 text-sm text-white/70">
          Signed in as <span className="break-all text-white/90">{view.user.email ?? "your account"}</span>, workspace <span className="break-words text-white/90">{view.workspace.name}</span>.{" "}
          <button type="button" className="text-white/80 underline underline-offset-2 hover:text-white" onClick={() => void switchAccount()}>
            Not you? Switch account
          </button>
        </p>

        {to.loopback && (
          <div className="mt-4 flex gap-3 rounded-2xl border border-amber-400/40 bg-amber-400/[0.08] px-4 py-3 text-sm leading-relaxed text-amber-100" role="note">
            <WarningCircle className="mt-0.5 h-5 w-5 shrink-0" weight="fill" />
            <p>
              <strong>Only continue if you just started this on your own computer{app.id === "local" ? "" : `, in ${app.name}`}.</strong> We can&apos;t check which program on this computer is asking. If a link in a message or on a website brought you here, press Cancel.
            </p>
          </div>
        )}

        {stop ? (
          <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.02] p-5">
            <h2 className="font-semibold">{stop.title}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-white/70">{stop.text}</p>
            {stop.link && <a href={stop.link.href} className="mt-3 inline-block text-sm text-white underline underline-offset-4">{stop.link.label}</a>}
          </div>
        ) : (
          <div className="mt-6">
            <AppAccessFields
              appName={app.name}
              form={form}
              setForm={(f) => { setForm(f); setError(null); }}
              accounts={view.accounts}
              publishModes={view.publish_modes}
              askConsent
              askAutoConsent
              idPrefix="consent"
            />
          </div>
        )}

        <div className="mt-6 space-y-3 border-t border-white/10 pt-5 text-sm text-white/70">
          <p>
            You will return to: <strong className="break-words text-white/90">{to.loopback ? `an app on this computer (${to.host})` : to.host}</strong>
          </p>
          {!stop && <p>Only press Allow if you started this yourself. You can disconnect it any time in Settings → AI &amp; API.</p>}
        </div>

        <div role="alert">{error && <p className="mt-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</p>}</div>

        <div className="mt-5 flex gap-3">
          <button type="button" className={NO} disabled={sending !== null} onClick={() => void answer("cancel")}>
            {sending === "cancel" ? "Cancelling…" : "Cancel"}
          </button>
          {!stop && (
            <button type="button" className={YES} disabled={sending !== null || !inView || missing !== null} aria-describedby="consent-missing" onClick={() => void answer("allow")}>
              {sending === "allow" ? "Connecting…" : "Allow"}
            </button>
          )}
        </div>
        {!stop && <p id="consent-missing" className="mt-3 min-h-5 text-center text-xs text-white/60" aria-live="polite">{missing ?? ""}</p>}
      </div>
    </Shell>
  );
}
