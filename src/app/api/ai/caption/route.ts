import { NextResponse } from "next/server";
import { guardAiRequest } from "@/lib/aiGuard";
import { askClaude, readEvidence } from "@/lib/aiCaptionRequest";
import { CAPTION_SCHEMA, captionSystem, captionUserContent, hasEvidence, needsContext, readCaptionAnswer } from "@/lib/aiCaptionPrompt";

export const runtime = "nodejs";
export const maxDuration = 60;

const FAILED = "Couldn't write a caption right now. Please try again.";

/**
 * Three caption options written from what is known about the clip: stills, stored speech and the
 * creator's own words. Answers `{ ok: false, needsContext: true, question }` when that isn't enough
 * to write something true.
 */
export async function POST(req: Request) {
  try {
    const guard = await guardAiRequest(req, "caption");
    if (!guard.ok) return guard.error;

    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json(
        { ok: false, error: "AI captions not configured" },
        { status: 500 }
      );
    }

    const evidence = await readEvidence(guard.body, guard.teamId);
    if (!hasEvidence(evidence)) return NextResponse.json({ ok: false, ...needsContext(evidence.isTextPost) });

    const limitReached = await guard.countUse();
    if (limitReached) return limitReached;

    const result = await askClaude({
      system: captionSystem(),
      content: captionUserContent(evidence),
      schema: CAPTION_SCHEMA,
      effort: "medium",
      fallbackError: FAILED,
    });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });

    const answer = readCaptionAnswer(result.answer, evidence);
    return NextResponse.json({ ok: !("needsContext" in answer), ...answer });
  } catch (e: any) {
    console.error("[AI Caption]", e?.message);
    return NextResponse.json({ ok: false, error: FAILED }, { status: 500 });
  }
}
