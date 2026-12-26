import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { guardAiRequest } from "@/lib/aiGuard";
import { claudeText } from "@/lib/claudeText";
import { AI_TEXT_LIMITS, aiText } from "@/lib/aiInput";

export const runtime = "nodejs";

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || "",
});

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

    const { body } = guard;
    const title = aiText(body.title, AI_TEXT_LIMITS.title);
    const context = aiText(body.context, AI_TEXT_LIMITS.context);
    const platform = aiText(body.platform, AI_TEXT_LIMITS.word);
    const tone = aiText(body.tone, AI_TEXT_LIMITS.word);
    const existingDescription = aiText(body.existingDescription, AI_TEXT_LIMITS.description);

    if (!title && !context) {
      return NextResponse.json(
        { ok: false, error: "Provide a title or context for caption generation" },
        { status: 400 }
      );
    }

    const toneGuide: Record<string, string> = {
      hype: "High energy, exciting, uses strong hooks. Think 'You WON'T believe this' or 'This is INSANE'. Use caps for emphasis sparingly.",
      casual: "Relaxed, conversational, like talking to a friend. Use informal language, maybe some slang.",
      professional: "Clean, polished, informative. Suitable for brands and business content.",
      funny: "Humorous, witty, maybe self-deprecating. Make people smile or laugh.",
      storytelling: "Narrative style, builds curiosity, draws the viewer in with a mini-story.",
    };

    const platformLimits: Record<string, string> = {
      youtube: "YouTube description: up to 5000 chars. Include a hook in the first 2 lines (above the fold). Add relevant keywords naturally.",
      tiktok: "TikTok caption: up to 4000 chars but keep it punchy (under 300 chars is ideal). Front-load the hook.",
      instagram: "Instagram caption: up to 2200 chars. First line is the hook. Use line breaks for readability.",
      facebook: "Facebook post: up to 63,206 chars but shorter performs better. Conversational tone works best.",
      linkedin: "LinkedIn post: up to 3000 chars. Professional but engaging. Use line breaks and short paragraphs.",
      bluesky: "Bluesky post: 300 character limit. Be concise and impactful.",
      x: "X/Twitter: 280 character limit. Every word counts. Strong hooks and clear CTAs.",
      threads: "Threads post: 500 character limit. Conversational and engaging.",
    };

    const selectedTone = toneGuide[tone] || toneGuide.casual;
    const platformGuide = platformLimits[platform] || "Social media post. Keep it engaging.";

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
          content: `You are an expert social media copywriter who writes viral captions for content creators.

Content info:
- Title/topic: ${title || "(not specified)"}
- Context: ${context || "(not specified)"}
- Platform: ${platform || "general"}
${existingDescription ? `- Current description (to improve): ${existingDescription}` : ""}

Tone: ${selectedTone}

Platform guidelines: ${platformGuide}

Respond with ONLY valid JSON (no markdown, no code blocks):
{
  "caption": "the full caption text",
  "hook": "just the first line/hook by itself",
  "hashtags": ["tag1", "tag2", "tag3"],
  "callToAction": "a suggested CTA like 'Follow for more' or 'Drop a comment'"
}

Rules:
- The caption should be ready to copy-paste
- Start with a strong hook that stops the scroll
- Include natural line breaks where appropriate (use \\n)
- Suggest 3-5 relevant hashtags (no # prefix)
- The CTA should feel natural, not forced
- Match the platform's culture and best practices
- Do NOT use generic filler or obvious AI phrasing`,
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
        { ok: false, error: "Couldn't write a caption right now. Please try again." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      caption: parsed.caption || "",
      hook: parsed.hook || "",
      hashtags: Array.isArray(parsed.hashtags) ? parsed.hashtags : [],
      callToAction: parsed.callToAction || "",
    });
  } catch (e: any) {
    console.error("[AI Caption]", e?.message);
    return NextResponse.json(
      { ok: false, error: "Couldn't write a caption right now. Please try again." },
      { status: 500 }
    );
  }
}
