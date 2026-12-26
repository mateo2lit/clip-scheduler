import { NextResponse } from "next/server";
import { guardAiRequest } from "@/lib/aiGuard";
import { askClaude, readEvidence } from "@/lib/aiCaptionRequest";
import { HASHTAG_SCHEMA, hashtagSystem, hasEvidence, hashtagUserContent, needsContext, readHashtagAnswer } from "@/lib/aiCaptionPrompt";

export const runtime = "nodejs";
export const maxDuration = 60;

const FAILED = "Couldn't suggest hashtags right now. Please try again.";

/** Hashtags for what is really in the clip. Same evidence and `needsContext` answer as the caption route. */
export async function POST(req: Request) {
  try {
    const guard = await guardAiRequest(req, "suggest");
    if (!guard.ok) return guard.error;

    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json(
        { ok: false, error: "AI suggestions not configured" },
        { status: 500 }
      );
    }

    const evidence = await readEvidence(guard.body, guard.teamId);
    if (!hasEvidence(evidence)) return NextResponse.json({ ok: false, ...needsContext(evidence.isTextPost) });

    const limitReached = await guard.countUse();
    if (limitReached) return limitReached;

    const result = await askClaude({
      system: hashtagSystem(),
      content: hashtagUserContent(evidence),
      schema: HASHTAG_SCHEMA,
      effort: "low",
      fallbackError: FAILED,
    });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });

    const answer = readHashtagAnswer(result.answer, evidence);
    return NextResponse.json({ ok: !("needsContext" in answer), ...answer });
  } catch (e: any) {
    console.error("[AI Suggest]", e?.message);
    return NextResponse.json({ ok: false, error: FAILED }, { status: 500 });
  }
}
