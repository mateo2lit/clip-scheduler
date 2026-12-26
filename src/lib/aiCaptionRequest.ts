import Anthropic from "@anthropic-ai/sdk";
import {
  AI_CAPTION_MODEL,
  PLATFORM_RULES,
  readFrames,
  readTone,
  type CaptionEvidence,
} from "@/lib/aiCaptionPrompt";
import { AI_TEXT_LIMITS, MAX_AI_PLATFORMS, MAX_AI_TAGS, aiText, aiTextList } from "@/lib/aiInput";
import { clipSpeech, storedFilename } from "@/lib/aiClipTranscript";
import { claudeText } from "@/lib/claudeText";

/** Shared by the caption and hashtag routes. Server only. */

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || "",
});

/** The request body, cut to size and checked, plus the speech stored for the clip. */
export async function readEvidence(body: Record<string, unknown>, teamId: string): Promise<CaptionEvidence> {
  const isTextPost = body.isTextPost === true;
  const video = <T>(value: T, none: T): T => (isTextPost ? none : value);
  const uploadId = video(aiText(body.uploadId, AI_TEXT_LIMITS.word), "");
  const filename = video(aiText(body.filename, AI_TEXT_LIMITS.filename), "");
  const [speech, storedName] = uploadId
    ? await Promise.all([clipSpeech(uploadId, teamId), filename ? "" : storedFilename(uploadId, teamId)])
    : [null, ""];
  return {
    frames: video(readFrames(body.frames), []),
    title: video(aiText(body.title, AI_TEXT_LIMITS.title), ""),
    titleIsFilename: body.titleIsFilename === true,
    filename: filename || aiText(storedName, AI_TEXT_LIMITS.filename),
    description: video(aiText(body.description, AI_TEXT_LIMITS.description), ""),
    note: aiText(body.note, AI_TEXT_LIMITS.context),
    speech,
    platforms: aiTextList(body.platforms, MAX_AI_PLATFORMS, AI_TEXT_LIMITS.word).filter((p) => Object.hasOwn(PLATFORM_RULES, p)),
    tone: readTone(aiText(body.tone, AI_TEXT_LIMITS.word)),
    existingHashtags: aiTextList(body.existingHashtags, MAX_AI_TAGS, AI_TEXT_LIMITS.tag),
    isTextPost,
    textBody: isTextPost ? aiText(body.textBody, AI_TEXT_LIMITS.description) : "",
  };
}

type ClaudeAnswer = { ok: true; answer: any } | { ok: false; error: string; status: number };

const failed = (error: string, status = 500): ClaudeAnswer => ({ ok: false, error, status });

/** Asks Claude for JSON matching `schema`. Failures come back as text that can be shown to the user. */
export async function askClaude(request: {
  system: string;
  content: Anthropic.ContentBlockParam[];
  schema: Record<string, unknown>;
  effort: "low" | "medium";
  /** Shown when nothing more useful can be said. */
  fallbackError: string;
}): Promise<ClaudeAnswer> {
  let message: Anthropic.Message;
  try {
    message = await client.messages.create(
      {
        model: AI_CAPTION_MODEL,
        // Thinking is always on and counts toward this.
        max_tokens: 8000,
        output_config: { effort: request.effort, format: { type: "json_schema", schema: request.schema } },
        system: request.system,
        messages: [{ role: "user", content: request.content }],
      },
      // Answer before the platform stops the route at 60 seconds, retry included.
      { maxRetries: 1, signal: AbortSignal.timeout(50_000) }
    );
  } catch (e: any) {
    console.error("[AI caption tools]", e?.status, e?.name, e?.message);
    if (e?.status === 429 || e?.status === 529) return failed("The AI is busy right now. Please try again in a minute.", 503);
    if (e?.name === "TimeoutError" || /abort|timed out/i.test(String(e?.message))) {
      return failed("The AI took too long to answer. Please try again.", 504);
    }
    return failed(request.fallbackError);
  }

  // Only a finished answer is sure to match the schema. The SDK's types don't know every reason.
  const stop = message.stop_reason as string | null;
  if (stop !== "end_turn") {
    console.warn("[AI caption tools] stopped early:", stop);
    if (stop === "refusal") return failed("The AI couldn't help with this one. You can write your own instead.", 422);
    return failed(request.fallbackError);
  }
  try {
    return { ok: true, answer: JSON.parse(claudeText(message)) };
  } catch {
    return failed(request.fallbackError);
  }
}
