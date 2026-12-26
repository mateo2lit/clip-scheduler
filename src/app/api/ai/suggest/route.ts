import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { guardAiRequest } from "@/lib/aiGuard";
import { claudeText } from "@/lib/claudeText";
import { AI_TEXT_LIMITS, MAX_AI_PLATFORMS, MAX_AI_TAGS, aiText, aiTextList } from "@/lib/aiInput";

export const runtime = "nodejs";

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || "",
});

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

    const { body } = guard;
    const title = aiText(body.title, AI_TEXT_LIMITS.title);
    const description = aiText(body.description, AI_TEXT_LIMITS.description);
    const filename = aiText(body.filename, AI_TEXT_LIMITS.filename);
    const context = aiText(body.context, AI_TEXT_LIMITS.context);
    const platformList = aiTextList(body.platforms, MAX_AI_PLATFORMS, AI_TEXT_LIMITS.word).join(", ") || "youtube";
    const existingTags = aiTextList(body.existingHashtags, MAX_AI_TAGS, AI_TEXT_LIMITS.tag).join(", ");

    const limitReached = await guard.countUse();
    if (limitReached) return limitReached;

    const message = await client.messages.create({
      model: "claude-haiku-5-5",
      // Haiku 5.5 thinks first and thinking counts toward max_tokens; low effort keeps it short
      max_tokens: 4096,
      output_config: { effort: "low" },
      messages: [
        {
          role: "user",
          content: `You are a social media algorithm expert. Your job is to suggest hashtags that maximize discoverability, reach, and engagement for content creators.

Video info:
- What it's about: ${context || "(not specified)"}
- File name: ${filename || "unknown"}
- Title: ${title || "(none)"}
- Description: ${description || "(none)"}
- Posting to: ${platformList}
${existingTags ? `- Already using: ${existingTags}` : ""}

Respond with ONLY valid JSON (no markdown, no code blocks):
{
  "hashtags": [
    {"tag": "tagname", "reason": "brief reason why this helps"},
    {"tag": "tagname", "reason": "brief reason why this helps"}
  ]
}

Rules:
- Return 10-15 hashtag suggestions (no # prefix, just the word)
- Do NOT include any tags the creator is already using
- Mix of strategies:
  - 3-4 HIGH VOLUME tags (millions of posts, broad reach like "viral", "fyp", "trending")
  - 4-5 MEDIUM NICHE tags (thousands of posts, targeted audience)
  - 3-4 SPECIFIC LONG-TAIL tags (less competitive, easier to rank for)
- Prioritize tags that actually drive algorithm performance on ${platformList}:
  - YouTube: tags that match search intent and suggested video recommendations
  - TikTok: FYP-boosting tags, trending sounds/challenges if relevant
  - Instagram: mix of explore-page tags and community tags
  - LinkedIn: professional/industry tags that boost feed visibility
  - Facebook: engagement-driving tags for shares and reach
- Keep reasons very short (5-10 words max)
- Tags should be lowercase, no spaces (use camelCase or single words)`,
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
        { ok: false, error: "Couldn't suggest hashtags right now. Please try again." },
        { status: 500 }
      );
    }

    const hashtags = Array.isArray(parsed.hashtags)
      ? parsed.hashtags.map((h: any) => ({
          tag: typeof h === "string" ? h : h.tag || "",
          reason: typeof h === "string" ? "" : h.reason || "",
        }))
      : [];

    return NextResponse.json({ ok: true, hashtags });
  } catch (e: any) {
    console.error("[AI Suggest]", e?.message);
    return NextResponse.json(
      { ok: false, error: "Couldn't suggest hashtags right now. Please try again." },
      { status: 500 }
    );
  }
}
