import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { guardAiRequest } from "@/lib/aiGuard";
import { claudeText } from "@/lib/claudeText";
import { AI_TEXT_LIMITS, MAX_AI_TAGS, aiText, aiTextList } from "@/lib/aiInput";

export const runtime = "nodejs";

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || "",
});

export async function POST(req: Request) {
  try {
    const guard = await guardAiRequest(req, "score");
    if (!guard.ok) return guard.error;

    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json(
        { ok: false, error: "AI scoring not configured" },
        { status: 500 }
      );
    }

    const { body } = guard;
    const title = aiText(body.title, AI_TEXT_LIMITS.title);
    const description = aiText(body.description, 500);
    const platform = aiText(body.platform, AI_TEXT_LIMITS.word);
    const hashtags = aiTextList(body.hashtags, MAX_AI_TAGS, AI_TEXT_LIMITS.tag);
    const scheduledTime = aiText(body.scheduledTime, AI_TEXT_LIMITS.word);

    if (!title && !description) {
      return NextResponse.json(
        { ok: false, error: "Provide a title or description to score" },
        { status: 400 }
      );
    }

    // The composer sends the time as typed, without a zone, so day and hour are the user's own.
    const parsedTime = scheduledTime ? new Date(scheduledTime) : null;
    const scheduledDate = parsedTime && !Number.isNaN(parsedTime.getTime()) ? parsedTime : null;
    const dayOfWeek = scheduledDate
      ? ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][scheduledDate.getDay()]
      : null;
    const hour = scheduledDate ? scheduledDate.getHours() : null;

    const limitReached = await guard.countUse();
    if (limitReached) return limitReached;

    const message = await client.messages.create({
      model: "claude-haiku-5-5",
      // Haiku 5.5 thinks first and thinking counts toward max_tokens; low effort keeps it short
      max_tokens: 2048,
      output_config: { effort: "low" },
      messages: [
        {
          role: "user",
          content: `You are a social media algorithm expert. Score this post's viral potential from 0-100 and explain why.

Post details:
- Title: ${title || "(none)"}
- Description: ${description || "(none)"}
- Platform: ${platform || "unknown"}
- Hashtags: ${hashtags.length ? hashtags.join(", ") : "(none)"}
${dayOfWeek ? `- Scheduled: ${dayOfWeek} at ${hour}:00` : ""}

Respond with ONLY valid JSON (no markdown, no code blocks):
{
  "score": 72,
  "grade": "B+",
  "breakdown": {
    "hook": { "score": 8, "tip": "short tip to improve" },
    "description": { "score": 7, "tip": "short tip" },
    "hashtags": { "score": 6, "tip": "short tip" },
    "timing": { "score": 7, "tip": "short tip" }
  },
  "topTip": "The single most impactful thing to change"
}

Scoring criteria:
- hook (0-10): Does the title grab attention in <2 seconds? Is it curiosity-driven?
- description (0-10): Keyword-rich? Platform-optimized? Good length?
- hashtags (0-10): Right mix of broad/niche? Relevant? Not too many/few?
- timing (0-10): Is the scheduled time good for this platform? (If no time given, score 5)
- Overall score = weighted: hook(35%) + description(25%) + hashtags(20%) + timing(20%)
- Grade: A+ (90-100), A (80-89), B+ (70-79), B (60-69), C (40-59), D (<40)`,
        },
      ],
    });

    const text = claudeText(message);

    let parsed;
    try {
      const cleaned = text.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim();
      parsed = JSON.parse(cleaned);
    } catch {
      return NextResponse.json(
        { ok: false, error: "Couldn't score this post right now. Please try again." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      score: parsed.score ?? 50,
      grade: parsed.grade ?? "C",
      breakdown: parsed.breakdown ?? {},
      topTip: parsed.topTip ?? "",
    });
  } catch (e: any) {
    console.error("[AI Score]", e?.message);
    return NextResponse.json(
      { ok: false, error: "Couldn't score this post right now. Please try again." },
      { status: 500 }
    );
  }
}
