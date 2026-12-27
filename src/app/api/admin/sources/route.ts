import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { parseExcludedTeamIds } from "@/lib/analystStats/product";

export const runtime = "nodejs";

const PAGE = 1000; // Supabase's default max rows per request
const IDS_PER_REQUEST = 100; // ids go in the query's address, so only so many fit
const DAYS = [7, 30, 90];

function isAuthorized(req: Request) {
  const secret = req.headers.get("authorization")?.replace("Bearer ", "");
  return process.env.SUPPORT_ADMIN_SECRET && secret === process.env.SUPPORT_ADMIN_SECRET;
}

type SourceRow = {
  team_id: string;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  referrer: string | null;
};
type TeamRow = { id: string; plan_status: string | null; stripe_subscription_id: string | null; trial_ends_at: string | null };

/** Every row a query matches, read page by page. */
async function allRows<T>(build: () => any, orderBy: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().order(orderBy, { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGE) return rows;
  }
}

/**
 * A subscription's id stays on the team after it is cancelled, so it shows who ever started one.
 * "inactive" without a trial is a checkout whose first payment never went through.
 */
function everStarted(t: TeamRow) {
  return !!t.stripe_subscription_id && (t.plan_status !== "inactive" || !!t.trial_ends_at);
}

/**
 * GET /api/admin/sources?days=7|30|90 (anything else: all)
 * New workspaces by where they came from, and how far they got. Counts only: no ids, names or emails.
 */
export async function GET(req: Request) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 403 });
  }

  try {
    const days = Number(new URL(req.url).searchParams.get("days"));
    const since = DAYS.includes(days) ? new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString() : null;
    const excluded = parseExcludedTeamIds(process.env.STATS_EXCLUDE_TEAM_IDS).map((id) => id.toLowerCase());

    const signups = (
      await allRows<SourceRow>(() => {
        const q = supabaseAdmin.from("signup_sources").select("team_id, source, medium, campaign, content, referrer");
        return since ? q.gte("created_at", since) : q;
      }, "team_id")
    ).filter((r) => !excluded.includes(r.team_id.toLowerCase()));

    const started = new Set<string>();
    const paying = new Set<string>();
    const connected = new Set<string>();
    const posted = new Set<string>();
    for (let i = 0; i < signups.length; i += IDS_PER_REQUEST) {
      const ids = signups.slice(i, i + IDS_PER_REQUEST).map((r) => r.team_id);
      const [teams, accounts, posts] = await Promise.all([
        allRows<TeamRow>(() => supabaseAdmin.from("teams").select("id, plan_status, stripe_subscription_id, trial_ends_at").in("id", ids), "id"),
        allRows<{ team_id: string }>(() => supabaseAdmin.from("platform_accounts").select("id, team_id").in("team_id", ids), "id"),
        allRows<{ team_id: string }>(() => supabaseAdmin.from("scheduled_posts").select("id, team_id").eq("status", "posted").in("team_id", ids), "id"),
      ]);
      for (const t of teams) {
        if (everStarted(t)) started.add(t.id);
        // Not "trialing" (nothing paid yet) and not "past_due" (the card failed)
        if (t.stripe_subscription_id && t.plan_status === "active") paying.add(t.id);
      }
      for (const a of accounts) connected.add(a.team_id);
      for (const p of posts) posted.add(p.team_id);
    }

    const groups = new Map<string, any>();
    for (const r of signups) {
      // An untagged link only leaves the site it was on
      const referrer = r.source ? null : r.referrer;
      const key = JSON.stringify([r.source, r.medium, r.campaign, r.content, referrer]);
      const g = groups.get(key) ?? {
        source: r.source, medium: r.medium, campaign: r.campaign, content: r.content, referrer,
        signups: 0, connected: 0, posted: 0, started: 0, paying: 0,
      };
      g.signups += 1;
      if (connected.has(r.team_id)) g.connected += 1;
      if (posted.has(r.team_id)) g.posted += 1;
      if (started.has(r.team_id)) g.started += 1;
      if (paying.has(r.team_id)) g.paying += 1;
      groups.set(key, g);
    }

    return NextResponse.json({ ok: true, rows: [...groups.values()].sort((a, b) => b.signups - a.signups || b.paying - a.paying) });
  } catch (e: any) {
    // The table is added by hand, so the page has to say when that hasn't happened yet
    if (["42P01", "PGRST205"].includes(e?.code)) return NextResponse.json({ ok: true, missing_table: true, rows: [] });
    console.error("GET /api/admin/sources failed:", e?.message ?? e);
    return NextResponse.json({ ok: false, error: "Couldn't load the sources. Please try again." }, { status: 500 });
  }
}
