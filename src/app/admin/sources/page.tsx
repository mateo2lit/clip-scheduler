"use client";

import { useState } from "react";

type Row = {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  referrer: string | null;
  signups: number;
  connected: number;
  posted: number;
  started: number;
  paying: number;
};
type Report = { rows: Row[]; missing_table?: boolean };

const PERIODS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 0, label: "All" },
];

const COUNTS = [
  { key: "signups", label: "Sign-ups" },
  { key: "connected", label: "Account connected now" },
  { key: "posted", label: "Published a post" },
  { key: "started", label: "Ever started a trial or plan" },
  { key: "paying", label: "On a paid plan now" },
] as const;

const DEFAULT_DAYS = 30;

function sourceName(r: Row) {
  if (r.source) return r.source;
  if (r.referrer) return `${r.referrer} (untagged link)`;
  // A link can carry a campaign without saying its source
  return r.medium || r.campaign || r.content ? "Source not given" : "Direct or unknown";
}

export default function AdminSourcesPage() {
  const [secret, setSecret] = useState("");
  const [secretInput, setSecretInput] = useState("");
  const [authError, setAuthError] = useState("");

  const [days, setDays] = useState(DEFAULT_DAYS);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  function request(key: string, period: number) {
    return fetch(`/api/admin/sources?days=${period}`, { headers: { Authorization: `Bearer ${key}` } });
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError("");
    try {
      // Verify secret works by fetching the report
      const res = await request(secretInput, days);
      const data = await res.json();
      if (!res.ok) {
        setAuthError(res.status === 403 ? "Invalid secret. Check SUPPORT_ADMIN_SECRET." : data.error);
        return;
      }
      setSecret(secretInput);
      setReport(data);
    } catch {
      setAuthError("Couldn't load the sources. Please try again.");
    }
  }

  async function load(period: number) {
    setDays(period);
    setLoading(true);
    setError("");
    try {
      const data = await (await request(secret, period)).json();
      if (!data.ok) throw new Error(data.error);
      setReport(data);
    } catch (e: any) {
      setReport(null);
      setError(e?.message || "Couldn't load the sources. Please try again.");
    }
    setLoading(false);
  }

  if (!secret) {
    return (
      <div className="min-h-screen bg-[#050505] flex items-center justify-center px-4">
        <div className="w-full max-w-sm">
          <h1 className="text-white/90 text-xl font-semibold mb-6 text-center">
            Clip Dash Admin
          </h1>
          <form onSubmit={handleLogin} className="rounded-2xl border border-white/[0.07] bg-white/[0.03] p-6 flex flex-col gap-4">
            <div>
              <label htmlFor="admin-secret" className="block text-xs text-white/40 mb-1.5">Admin Secret</label>
              <input
                id="admin-secret"
                type="password"
                value={secretInput}
                onChange={(e) => setSecretInput(e.target.value)}
                placeholder="SUPPORT_ADMIN_SECRET"
                className="w-full rounded-xl border border-white/[0.08] bg-white/[0.04] px-3.5 py-2.5 text-sm text-white/90 placeholder:text-white/20 outline-none focus:border-white/20"
                autoFocus
              />
            </div>
            {authError && (
              <p className="text-xs text-red-400">{authError}</p>
            )}
            <button
              type="submit"
              disabled={!secretInput}
              className="rounded-xl bg-white/[0.08] hover:bg-white/[0.12] border border-white/[0.08] px-4 py-2.5 text-sm font-medium text-white/90 disabled:opacity-40 transition-colors"
            >
              Enter
            </button>
          </form>
        </div>
      </div>
    );
  }

  const rows = report?.rows ?? [];
  const total = (key: (typeof COUNTS)[number]["key"]) => rows.reduce((sum, r) => sum + r[key], 0);

  return (
    <div className="relative min-h-screen bg-[#050505] px-4 py-8 md:px-8">
      <div className="max-w-6xl mx-auto">
        <h1 className="text-white/90 text-xl font-semibold">Sign-up Sources</h1>
        <p className="text-white/50 text-xs mt-1 mb-6">
          New workspaces by the ad, link or site they came from. Sign-ups from before tracking began are not included.
        </p>

        {/* Period pills */}
        <div className="flex gap-2 mb-6 flex-wrap">
          {PERIODS.map((p) => (
            <button
              key={p.days}
              onClick={() => load(p.days)}
              disabled={loading}
              aria-pressed={days === p.days}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors ${
                days === p.days
                  ? "border-white/20 bg-white/[0.08] text-white/90"
                  : "border-white/[0.07] bg-transparent text-white/50 hover:text-white/70 hover:border-white/[0.12]"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="text-center py-16 text-white/50 text-sm">Loading…</div>
        ) : error ? (
          <div role="alert" className="text-center py-16 text-red-400 text-sm">{error}</div>
        ) : report?.missing_table ? (
          <div className="rounded-2xl border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-300">
            The signup_sources table hasn&apos;t been created yet, so no sources are being saved. Run
            supabase/migrations/20261227000001_signup_sources.sql in the Supabase SQL editor. Sign-ups work without it.
          </div>
        ) : rows.length === 0 ? (
          <div className="text-center py-16 text-white/50 text-sm">No sign-ups in this period.</div>
        ) : (
          <>
            {/* Phone: one card per source */}
            <div className="flex flex-col gap-3 md:hidden">
              {rows.map((r, i) => (
                <div key={i} className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
                  <p className="text-sm font-medium text-white/90 break-words">{sourceName(r)}</p>
                  <p className="text-xs text-white/50 mt-0.5 break-words">
                    {[r.medium, r.campaign, r.content].filter(Boolean).join(" / ")}
                  </p>
                  <dl className="mt-3 space-y-1 text-xs">
                    {COUNTS.map((c) => (
                      <div key={c.key} className="flex justify-between gap-4">
                        <dt className="text-white/50">{c.label}</dt>
                        <dd className="text-white/90 tabular-nums">{r[c.key]}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>

            <div className="hidden md:block rounded-2xl border border-white/[0.07] bg-white/[0.02] overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/[0.07] text-xs text-white/50">
                    {["Source", "Medium", "Campaign", "Content"].map((h) => (
                      <th key={h} className="px-4 py-3 text-left font-medium">{h}</th>
                    ))}
                    {COUNTS.map((c) => (
                      <th key={c.key} className="px-4 py-3 text-right font-medium">{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-b border-white/[0.05]">
                      <td className="min-w-28 px-4 py-3 text-white/90 [overflow-wrap:anywhere]">{sourceName(r)}</td>
                      {[r.medium, r.campaign, r.content].map((v, n) => (
                        <td key={n} className="min-w-28 px-4 py-3 text-white/60 [overflow-wrap:anywhere]">{v ?? "–"}</td>
                      ))}
                      {COUNTS.map((c) => (
                        <td key={c.key} className="px-4 py-3 text-right text-white/90 tabular-nums">{r[c.key]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="text-white/90">
                    <td colSpan={4} className="px-4 py-3">Total</td>
                    {COUNTS.map((c) => (
                      <td key={c.key} className="px-4 py-3 text-right tabular-nums">{total(c.key)}</td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>

            <ul className="mt-4 space-y-1 text-xs text-white/50">
              <li>Account connected now: has a social account connected today. One that was disconnected no longer counts.</li>
              <li>Ever started a trial or plan: includes trials and plans that have since been cancelled.</li>
              <li>On a paid plan now: the plan is active after any trial. Trials and failed payments don&apos;t count. A plan made free by a promo code does.</li>
              <li>Deleted accounts are not included.</li>
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
