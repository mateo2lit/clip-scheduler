import { NextResponse } from "next/server";
import { getTeamContext } from "@/lib/teamAuth";
import { retryAiClipBurn } from "@/lib/retryAiClipBurn";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * POST /api/ai-clips/burn/[id]/retry
 *
 * Re-render a failed caption burn into the SAME reserved upload, so posts already
 * scheduled against it still go out instead of failing.
 */
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    return await retryAiClipBurn(params.id, result.ctx);
  } catch {
    return NextResponse.json({ ok: false, error: "Couldn’t retry the render. Please try again." }, { status: 500 });
  }
}
