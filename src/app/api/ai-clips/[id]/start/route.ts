import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";

export const runtime = "nodejs";
export const maxDuration = 30;

const GITHUB_PAT = process.env.GITHUB_PAT!;
const GITHUB_REPO = process.env.GITHUB_REPO || "mateo2lit/clip-scheduler";

async function dispatchWorkflow(inputs: Record<string, string>) {
  if (process.env.AI_CLIPS_RUNNER) return (await import("@/lib/dispatchClipWorker")).dispatchClipWorker("generate",inputs.job_id);
  if (!GITHUB_PAT) throw new Error("GITHUB_PAT not set.");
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

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    const { teamId } = result.ctx;

    // Fetch job and verify ownership
    const { data: job } = await supabaseAdmin
      .from("ai_clip_jobs")
      .select("id, team_id, status, source_file_path, source_bucket, source_url")
      .eq("id", params.id)
      .eq("team_id", teamId)
      .single();

    if (!job) {
      return NextResponse.json({ ok: false, error: "Job not found." }, { status: 404 });
    }
    if (job.status !== "pending") {
      return NextResponse.json(
        { ok: false, error: "Job already started or completed." },
        { status: 409 }
      );
    }

    // For file-based jobs, verify source file exists in Storage
    if (!job.source_url && job.source_file_path) {
      const { data: fileList } = await supabaseAdmin.storage
        .from(job.source_bucket)
        .list(job.source_file_path.split("/").slice(0, -1).join("/"), {
          search: job.source_file_path.split("/").pop(),
          limit: 1,
        });

      if (!fileList || fileList.length === 0) {
        return NextResponse.json(
          { ok: false, error: "Source file not found in storage. Please re-upload." },
          { status: 400 }
        );
      }
    }

    // Update status to uploading (workflow will update further)
    const {data: claimed} = await supabaseAdmin
      .from("ai_clip_jobs")
      .update({ status: "uploading", updated_at: new Date().toISOString() })
      .eq("id", job.id).eq("status", "pending").select("id").maybeSingle();
    if (!claimed) return NextResponse.json({ok:false,error:"Project already started or closed."},{status:409});

    // Dispatch GitHub Actions workflow
    {
      try {
        // The job id only: inputs are public. The workflow reads the rest from the job row.
        await dispatchWorkflow({ job_id: job.id });
      } catch (dispatchErr) {
        // No workflow will ever advance this job. Roll back to pending so the
        // browser's abandon call (which only touches browser-owned statuses) can close it.
        await supabaseAdmin
          .from("ai_clip_jobs")
          .update({ status: "pending", updated_at: new Date().toISOString() })
          .eq("id", job.id).eq("status","uploading");
        throw dispatchErr;
      }
    }

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
