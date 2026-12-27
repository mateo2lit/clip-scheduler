import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";

import { reapStaleAiClipJobs } from "@/lib/aiClipJobs";
export const runtime = "nodejs";
export const maxDuration = 30;

const MONTHLY_CREDIT_LIMIT = 300; // minutes of source video per month

const GITHUB_PAT = process.env.GITHUB_PAT!;
const GITHUB_REPO = process.env.GITHUB_REPO || "mateo2lit/clip-scheduler";

// YouTube is not here on purpose: it blocks downloads from GitHub's servers ("sign in to
// confirm you're not a bot"), so YouTube videos have to be uploaded as files.
const ALLOWED_DOMAINS = ["twitch.tv", "www.twitch.tv", "m.twitch.tv"];

/** The link to store and download, or null when it isn't a Twitch link. The runner takes https only. */
function normaliseTwitchUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:") return null;
    return ALLOWED_DOMAINS.some((d) => url.hostname === d || url.hostname.endsWith("." + d)) ? url.href : null;
  } catch {
    return null;
  }
}

async function dispatchWorkflow(inputs: Record<string, string>) {
  if (process.env.AI_CLIPS_RUNNER) return (await import("@/lib/dispatchClipWorker")).dispatchClipWorker("generate",inputs.job_id);
  if (!GITHUB_PAT) throw new Error("Processing unavailable");
  const res = await fetch(
    `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/ai-clips.yml/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GITHUB_PAT}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: "main", inputs }),
    }
  );
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`GitHub dispatch failed (${res.status}): ${err.slice(0, 200)}`);
  }
}

export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { userId, teamId } = result.ctx;

    // Plan gate: Team plan only
    const { data: team } = await supabaseAdmin
      .from("teams")
      .select("plan, plan_status")
      .eq("id", teamId)
      .single();

    if (
      !team ||
      team.plan !== "team" ||
      (team.plan_status !== "active" && team.plan_status !== "trialing")
    ) {
      return NextResponse.json(
        { ok: false, error: "AI Clips is available on the Team plan only." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const clip_count = Math.min(10, Math.max(3, Number(body.clip_count) || 5));
    const rawUrl: string = String(body.source_url || "").trim();
    const genre = body.genre || "auto";
    const clip_length = body.clip_length || "auto";
    const auto_hook = body.auto_hook !== false;
    const moment_prompt = String(body.moment_prompt || "").slice(0, 500);

    if (!rawUrl) {
      return NextResponse.json({ ok: false, error: "URL is required." }, { status: 400 });
    }
    const source_url = normaliseTwitchUrl(rawUrl);
    if (!source_url) {
      return NextResponse.json(
        { ok: false, error: "Only Twitch VOD links are supported. For YouTube videos, upload the file." },
        { status: 400 }
      );
    }

    // Close abandoned jobs first, otherwise a single orphaned row blocks this
    // team from ever starting another job.
    await reapStaleAiClipJobs(teamId);

    // Block if a job is already actively running for this team
    const { data: activeJobs } = await supabaseAdmin
      .from("ai_clip_jobs")
      .select("id")
      .eq("team_id", teamId)
      .in("status", ["pending", "uploading", "transcribing", "detecting", "cutting"])
      .limit(1);

    if (activeJobs && activeJobs.length > 0) {
      return NextResponse.json(
        { ok: false, error: "A job is already running. Please wait for it to finish." },
        { status: 409 }
      );
    }

    // Monthly credit check. The video's length isn't known until it's downloaded, so this only
    // stops a team with nothing left; the runner records the real length on the job.
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const { data: usageRows } = await supabaseAdmin
      .from("ai_clip_jobs")
      .select("source_duration_minutes")
      .eq("team_id", teamId)
      .neq("status", "failed")
      .gte("created_at", startOfMonth.toISOString());

    const creditsUsed = (usageRows ?? []).reduce(
      (sum, row) => sum + (row.source_duration_minutes ?? 0),
      0
    );

    if (creditsUsed >= MONTHLY_CREDIT_LIMIT) {
      return NextResponse.json(
        {
          ok: false,
          error: `Monthly credit limit reached. You have used ${Math.round(creditsUsed)} of ${MONTHLY_CREDIT_LIMIT} minutes.`,
        },
        { status: 429 }
      );
    }

    const jobId = crypto.randomUUID();

    // Insert job row (no source_file_path for URL jobs)
    const { error: insertErr } = await supabaseAdmin
      .from("ai_clip_jobs")
      .insert({
        id: jobId,
        team_id: teamId,
        user_id: userId,
        source_file_path: "",
        source_bucket: "clips",
        source_duration_minutes: 0,
        clip_count,
        status: "uploading",
        source_url,
        genre,
        clip_length,
        auto_hook,
        moment_prompt,
      });

    if (insertErr) {
      return NextResponse.json({ ok: false, error: "Failed to create job." }, { status: 500 });
    }

    // Dispatch workflow immediately (no file upload needed)
    {
      // The job id only: inputs are public, and the link and prompt are the user's. The workflow
      // reads them, and the team and user, from the row inserted above.
      try {
        await dispatchWorkflow({ job_id: jobId });
      } catch (dispatchErr: any) {
        // Nothing will ever work on this job, so close it or it blocks the team's next one.
        console.error("ai-clips dispatch failed:", dispatchErr?.message);
        const message = "We couldn't start this job. Please try again in a few minutes.";
        await supabaseAdmin
          .from("ai_clip_jobs")
          .update({ status: "failed", error: message, updated_at: new Date().toISOString() })
          .eq("id", jobId);
        return NextResponse.json({ ok: false, error: message }, { status: 502 });
      }
    }

    return NextResponse.json({ ok: true, jobId });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
