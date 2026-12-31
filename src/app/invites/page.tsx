"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/app/login/supabaseClient";
import { LogoLink } from "@/components/LogoLink";

type Invite = { id: string; teamName: string; invitedBy: string | null; createdAt: string };

type InvitesResponse = {
  email: string;
  invites: Invite[];
  ownPlanRunning: boolean;
  currentTeam: { name: string; role: "owner" | "admin" | "member" } | null;
};

/** Teams start out named "My Team", which says nothing to the person being invited. */
function teamLabel(name: string) {
  return name && name !== "My Team" ? name : null;
}

export default function InvitesPage() {
  const router = useRouter();
  const [data, setData] = useState<InvitesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [isNew, setIsNew] = useState(false);

  /** Calls our API as the signed-in user; sends signed-out visitors to the login page. */
  const call = useCallback(async (path: string, body?: unknown) => {
    const { data: auth } = await supabase.auth.getSession();
    if (!auth.session) {
      router.replace("/login?redirect=/invites");
      return null;
    }
    const res = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${auth.session.access_token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok) throw new Error(json.error || "Something went wrong. Please try again.");
    return json;
  }, [router]);

  const load = useCallback(async () => {
    const json = await call("/api/team/invites");
    if (json) setData(json);
  }, [call]);

  useEffect(() => {
    setIsNew(new URLSearchParams(window.location.search).get("new") === "1");
    load().catch((e) => setError(e.message));
  }, [load]);

  const continueTo = isNew ? "/onboarding" : "/dashboard";

  /** Runs one action at a time, so a double click sends one request. */
  async function run(key: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (e: any) {
      setError(e?.message || "Something went wrong. Please try again.");
      await load().catch(() => {});
    }
    setBusy(null);
  }

  const accept = (invite: Invite) => run(invite.id, async () => {
    if (await call("/api/team/invites", { inviteId: invite.id, action: "accept" })) {
      window.location.href = "/dashboard";
    }
  });

  const decline = (invite: Invite) => run(invite.id, async () => {
    if (!confirm("Decline this invite?")) return;
    if (await call("/api/team/invites", { inviteId: invite.id, action: "decline" })) await load();
  });

  const leave = () => run("leave", async () => {
    if (!confirm("Leave this team? Posts and accounts you added stay with the team, and you go back to your own workspace.")) return;
    if (await call("/api/team/leave", {})) window.location.href = "/dashboard";
  });

  const invites = data?.invites ?? [];
  const current = data?.currentTeam;
  const inSomeoneElsesTeam = !!current && current.role !== "owner";

  return (
    <main className="min-h-screen bg-[#050505] text-white flex items-center justify-center py-12">
      <div className="w-full max-w-md px-4">
        <div className="text-center mb-8">
          <LogoLink className="inline-flex items-center justify-center" />
        </div>

        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6">
          <h1 className="text-2xl font-bold tracking-tight text-center">Team invites</h1>
          {data && (
            <p className="mt-2 text-sm text-white/60 text-center break-words">Signed in as {data.email}</p>
          )}

          {error && (
            <div role="alert" className="mt-6 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">
              {error}
            </div>
          )}

          {!data && !error && <p className="mt-6 text-sm text-white/60 text-center">Loading…</p>}

          {data && invites.length === 0 && (
            <p className="mt-6 text-sm text-white/60 text-center">
              You have no pending invites. If you were expecting one, check that it was sent to this email address.
            </p>
          )}

          {invites.map((invite) => (
            <div key={invite.id} className="mt-5 border-t border-white/10 pt-5">
              <p className="text-sm text-white/80 break-words">
                <span className="font-semibold text-white">{invite.invitedBy ?? "A ClipDash user"}</span> invited you to join{" "}
                {teamLabel(invite.teamName)
                  ? <span className="font-semibold text-white">{invite.teamName}</span>
                  : "their team"}.
              </p>
              <p className="mt-2 text-sm text-white/60">
                You&apos;ll work in their team&apos;s posts and calendar. Your own workspace, posts and connected
                accounts are kept, and you go back to them if you leave the team.
              </p>
              {data?.ownPlanRunning && (
                <p className="mt-3 rounded-lg border border-amber-400/20 bg-amber-400/10 p-3 text-sm text-amber-200">
                  Joining doesn&apos;t cancel your own ClipDash plan. It keeps billing until you cancel it. If you
                  don&apos;t need it anymore,{" "}
                  {inSomeoneElsesTeam
                    ? "leave the team you're in now, then cancel it in Settings."
                    : <><a href="/settings?tab=subscription" className="underline hover:text-amber-100">cancel it in Settings</a> before you join.</>}
                </p>
              )}
              <div className="mt-4 flex gap-3">
                <button
                  onClick={() => decline(invite)}
                  disabled={busy !== null}
                  className="min-h-12 flex-1 rounded-full border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white/80 hover:bg-white/10 transition-colors disabled:opacity-60"
                >
                  Decline
                </button>
                <button
                  onClick={() => accept(invite)}
                  disabled={busy !== null}
                  className="min-h-12 flex-1 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-black hover:bg-white/90 transition-colors disabled:opacity-60"
                >
                  {busy === invite.id ? "Working…" : "Join team"}
                </button>
              </div>
            </div>
          ))}

          {current && inSomeoneElsesTeam && (
            <div className="mt-6 border-t border-white/10 pt-6 text-sm text-white/60">
              <p>
                You&apos;re working in {teamLabel(current.name) ?? "a team you joined"}.
                {data?.ownPlanRunning && " To manage your own ClipDash plan, leave this team first."}
              </p>
              <button
                onClick={leave}
                disabled={busy !== null}
                className="mt-3 w-full rounded-full border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white/80 hover:bg-white/10 transition-colors disabled:opacity-60"
              >
                {busy === "leave" ? "Working…" : "Leave team"}
              </button>
            </div>
          )}
        </div>

        <div className="mt-6 text-center text-sm">
          <a href={continueTo} className="text-white/60 hover:text-white transition-colors">
            {invites.length > 0 ? "Decide later" : isNew ? "Set up my workspace" : "Go to dashboard"}
          </a>
        </div>
      </div>
    </main>
  );
}
