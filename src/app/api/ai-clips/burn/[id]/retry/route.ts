import { NextResponse } from "next/server";
import { getTeamContext } from "@/lib/teamAuth";
import { retryAiClipBurn } from "@/lib/retryAiClipBurn";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const result = await getTeamContext(req);
    if (!result.ok) return result.error;
    return await retryAiClipBurn(params.id, result.ctx);
  } catch {
    return NextResponse.json({ ok: false, error: "Couldn’t retry the render. Please try again." }, { status: 500 });
  }
}
