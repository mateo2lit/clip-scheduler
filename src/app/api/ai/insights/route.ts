import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { guardAiRequest } from "@/lib/aiGuard";
import { claudeText } from "@/lib/claudeText";
import { buildInsightsPrompt } from "@/lib/aiInsightsPrompt";

export const runtime = "nodejs";

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || "",
});

export async function POST(req: Request) {
  try {
    const guard = await guardAiRequest(req, "insights");
    if (!guard.ok) return guard.error;

    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json(
        { ok: false, error: "AI insights not configured" },
        { status: 500 }
      );
    }

    const prompt = buildInsightsPrompt(guard.body);
    if (!prompt) {
      return NextResponse.json({
        ok: true,
        insights: ["Post more content to get AI-powered performance insights."],
      });
    }

    const limitReached = await guard.countUse();
    if (limitReached) return limitReached;

    const message = await client.messages.create({
      model: "claude-haiku-5-5",
      // Haiku 5.5 thinks first and thinking counts toward max_tokens; low effort keeps it short
      max_tokens: 2048,
      output_config: { effort: "low" },
      messages: [{ role: "user", content: prompt }],
    });

    const text = claudeText(message);

    let parsed;
    try {
      const cleaned = text.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim();
      parsed = JSON.parse(cleaned);
    } catch {
      return NextResponse.json(
        { ok: false, error: "Couldn't load AI insights right now. Please try again." },
        { status: 500 }
      );
    }

    const insights = Array.isArray(parsed.insights) ? parsed.insights.slice(0, 5) : [];

    return NextResponse.json({ ok: true, insights });
  } catch (e: any) {
    console.error("[AI Insights]", e?.message);
    return NextResponse.json(
      { ok: false, error: "Couldn't load AI insights right now. Please try again." },
      { status: 500 }
    );
  }
}
