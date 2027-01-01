import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { ACTIVE_JOB_LIMIT_MESSAGE, atActiveJobLimit, closeJobOverLimit } from "@/lib/activeJobs";
import { storageLimitBytes } from "@/lib/storageLimits";
import { signKickVideoProxyUrl } from "@/lib/kickProxySignature";
import { getWorkerSecret } from "@/lib/workerSecret";
import {
  BLOCKED_IMPORT_MESSAGE,
  UNSUPPORTED_IMPORT_MESSAGE,
  importSourcePlatform,
  isBlockedImportUrl,
  isKickMediaUrl,
} from "@/lib/blockedImportHosts";

export const runtime = "nodejs";
export const maxDuration = 60;

const GITHUB_PAT = process.env.GITHUB_PAT!;
const GITHUB_REPO = process.env.GITHUB_REPO || "mateo2lit/clip-scheduler";

// The repo is public, so workflow inputs end up in public run logs. Send the job id
// only; the runner reads the URL from the job row and any credential from import_job_secrets.
async function dispatchImportWorkflow(job_id: string) {
  if (!GITHUB_PAT) throw new Error("GITHUB_PAT not set.");
  const res = await fetch(
    `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/import-clip.yml/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GITHUB_PAT}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: "main", inputs: { job_id } }),
    }
  );
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`GitHub dispatch failed (${res.status}): ${err.slice(0, 200)}`);
  }
}

// ─── POST /api/imports ────────────────────────────────────────────────────────

export async function POST(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { userId, teamId } = result.ctx;

    const { data: team } = await supabaseAdmin
      .from("teams")
      .select("plan, plan_status, trial_ends_at, stripe_subscription_id")
      .eq("id", teamId)
      .single();

    if (!team || (team.plan_status !== "active" && team.plan_status !== "trialing")) {
      return NextResponse.json(
        { ok: false, error: "An active plan or trial is required to import clips." },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const rawUrl: string = (body.url || "").trim();
    if (!rawUrl) return NextResponse.json({ ok: false, error: "URL is required." }, { status: 400 });
    // From here on only the normalised href is used and stored, so the runner's URL
    // parser and this one cannot disagree about the host. The runner downloads over
    // https only, so an http link is upgraded here, before any check; any other scheme
    // is refused below as an unsupported link.
    let url: string;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === "http:") parsed.protocol = "https:";
      url = parsed.href;
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid URL." }, { status: 400 });
    }
    // Both checks run before any fetch or insert: the server never touches a blocked
    // platform, and no job is created that the workflow would refuse.
    if (isBlockedImportUrl(url)) {
      return NextResponse.json({ ok: false, error: BLOCKED_IMPORT_MESSAGE }, { status: 400 });
    }
    // The platform comes from the parsed host only, never from text elsewhere in the link.
    const sourcePlatform = importSourcePlatform(url);
    if (!sourcePlatform) {
      return NextResponse.json({ ok: false, error: UNSUPPORTED_IMPORT_MESSAGE }, { status: 400 });
    }

    const { data: uploads } = await supabaseAdmin
      .from("uploads")
      .select("file_size")
      .eq("team_id", teamId)
      .eq("storage_deleted", false);
    const usedBytes = uploads?.reduce((s, r) => s + (r.file_size || 0), 0) ?? 0;
    const limitBytes = storageLimitBytes(team);
    if (usedBytes > limitBytes * 0.85) {
      return NextResponse.json(
        { ok: false, error: "Storage nearly full. Some videos are removed from storage once every post using them is out. If you need space, email support@clipdash.org." },
        { status: 403 }
      );
    }

    if (await atActiveJobLimit(supabaseAdmin, "import_jobs", teamId)) {
      return NextResponse.json({ ok: false, error: ACTIVE_JOB_LIMIT_MESSAGE.import_jobs }, { status: 429 });
    }

    // ── Kick: resolve CDN URL via kick-proxy, build Vercel-proxied direct_url ──
    // GitHub Actions datacenter IPs are blocked by Kick's Cloudflare CDN; Vercel IPs are not.
    // For direct MP4: a signed link through kick-video-proxy (simple pass-through).
    // For HLS m3u8: the CDN link itself, which the runner can reach directly (see below).
    let kickDirectUrl: string | null = null;
    let kickTitle: string | null = null;
    let kickDuration: number | null = null;

    if (sourcePlatform === "kick") {
      const clipIdMatch = url.match(/clips\/([a-zA-Z0-9_-]+)/i);
      const clipId = clipIdMatch?.[1];
      if (!clipId) {
        return NextResponse.json({ ok: false, error: "Could not parse Kick clip ID from URL." }, { status: 400 });
      }
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://clipdash.org";
      const workerSecret = getWorkerSecret();
      try {
        const abort = new AbortController();
        const t = setTimeout(() => abort.abort(), 10000);
        // The secret goes in a header: query strings end up in request logs.
        const r = await fetch(
          `${siteUrl}/api/kick-proxy?clipId=${encodeURIComponent(clipId)}&url=${encodeURIComponent(url)}`,
          { signal: abort.signal, headers: { Authorization: `Bearer ${workerSecret}` } }
        );
        clearTimeout(t);
        const d = await r.json() as any;
        // The link is scraped from a web page, so it is only used when it is https on
        // Kick's own CDN; anything else is treated as no link at all.
        if (d.ok && typeof d.clip_url === "string" && isKickMediaUrl(d.clip_url)) {
          const cdnUrl: string = d.clip_url;
          const isHLS = cdnUrl.toLowerCase().includes(".m3u8");
          if (isHLS) {
            // HLS stream: clips.kick.com is CloudFront (not Cloudflare), accessible
            // directly from GitHub Actions — pass CDN URL straight through.
            kickDirectUrl = cdnUrl;
          } else {
            // Direct MP4: proxy through Vercel in case the CDN blocks runner IPs.
            // Signed link, never the token: dispatch inputs show up in public run logs.
            kickDirectUrl = signKickVideoProxyUrl(siteUrl, cdnUrl);
          }
          kickTitle = d.title ?? null;
          kickDuration = typeof d.duration === "number" ? d.duration : null;
        }
      } catch (e) {
        console.error("[kick-proxy] failed:", e);
      }
      if (!kickDirectUrl) {
        return NextResponse.json(
          { ok: false, error: "Could not fetch Kick clip info — the clip may be private, deleted, or Kick's API is temporarily down." },
          { status: 502 }
        );
      }
    }

    // Create import job row
    const { data: job, error: jobErr } = await supabaseAdmin
      .from("import_jobs")
      .insert({
        team_id: teamId,
        user_id: userId,
        url,
        source_platform: sourcePlatform,
        status: "pending",
        ...(kickTitle ? { title: kickTitle } : {}),
        ...(kickDuration != null ? { duration_seconds: kickDuration } : {}),
      })
      .select("id")
      .single();

    if (jobErr || !job) {
      return NextResponse.json({ ok: false, error: "Failed to create import job." }, { status: 500 });
    }

    if (await closeJobOverLimit(supabaseAdmin, "import_jobs", teamId, job.id)) {
      return NextResponse.json({ ok: false, error: ACTIVE_JOB_LIMIT_MESSAGE.import_jobs }, { status: 429 });
    }

    const markFailed = async (error: string) => {
      await supabaseAdmin.from("import_job_secrets").delete().eq("job_id", job.id);
      await supabaseAdmin.from("import_jobs").update({ status: "failed", error }).eq("id", job.id);
    };

    // The Kick download link stays out of the dispatch: the runner reads it by job id.
    if (kickDirectUrl) {
      const { error: secretErr } = await supabaseAdmin
        .from("import_job_secrets")
        .insert({ job_id: job.id, secret: kickDirectUrl });
      if (secretErr) {
        console.error("[imports] could not store the Kick link:", secretErr.message);
        const error = "Kick imports aren't working right now. Download the clip from Kick and upload the file instead.";
        await markFailed(error);
        return NextResponse.json({ ok: false, error }, { status: 503 });
      }
    }

    // Dispatch GitHub Actions workflow
    if (!GITHUB_PAT) {
      console.warn("GITHUB_PAT not set — workflow not dispatched");
    } else {
      try {
        await dispatchImportWorkflow(job.id);
      } catch (e: any) {
        console.error("[imports] dispatch failed:", e?.message);
        await markFailed("Couldn't start the import worker. Try again.");
        return NextResponse.json({ ok: false, error: "Couldn't start the import worker. Try again." }, { status: 502 });
      }
    }

    return NextResponse.json({ ok: true, jobId: job.id, platform: sourcePlatform });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}

// ─── GET /api/imports ─────────────────────────────────────────────────────────

export async function GET(req: Request) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;
    const { data, error } = await supabaseAdmin
      .from("import_jobs")
      .select("id, url, source_platform, title, duration_seconds, status, error, upload_id, created_at")
      .eq("team_id", teamId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, data: data ?? [] });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "Unknown error" }, { status: 500 });
  }
}
