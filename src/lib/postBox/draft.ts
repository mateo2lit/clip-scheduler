// What the box in the chat starts from: the assistant's arguments to open_post_box, checked and cut
// down to what the box can show. The arguments are untrusted text. They only pre-fill fields the
// person sees and can change; nothing here creates or approves anything.
//
// Runs on the server (the tool) and in the box (a host that does not pass the tool's result on).
import { z } from "zod";
import { PLATFORMS, PLATFORM_LABELS, PlatformSchema, IsoWithOffset, type Platform } from "@/lib/apiV1/schemas";
import { checkTargetSettings } from "@/lib/apiV1/platformSettings";

/** A time as the person means it: now, an instant, or a clock time in the person's own zone ("2026-12-28T17:00"). */
export type DraftTime = { type: "now" } | { type: "at"; at: string } | { type: "local"; local: string };

export const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const PER_PLATFORM_TEXT_MAX = 5_000;

export const OpenPostBoxInput = z.strictObject({
  upload_id: z.uuid().optional(),
  caption: z.string().max(10_000).optional(),
  title: z.string().max(300).optional(),
  platform_captions: z.partialRecord(PlatformSchema, z.string().max(PER_PLATFORM_TEXT_MAX)).optional(),
  platforms: z.array(PlatformSchema).max(PLATFORMS.length).optional(),
  account_ids: z.array(z.uuid()).max(20).optional(),
  time: z.string().trim().max(40).optional(),
  ai_generated: z.boolean().optional(),
  settings: z.partialRecord(PlatformSchema, z.record(z.string(), z.unknown())).optional(),
});
export type OpenPostBoxArgs = z.infer<typeof OpenPostBoxInput>;

const DraftTimeSchema = z.union([
  z.object({ type: z.literal("now") }),
  z.object({ type: z.literal("at"), at: IsoWithOffset }),
  z.object({ type: z.literal("local"), local: z.string().regex(LOCAL_TIME) }),
]);

export const PostDraftSchema = z.object({
  upload_id: z.uuid().nullable(),
  caption: z.string(),
  title: z.string(),
  platform_captions: z.partialRecord(PlatformSchema, z.string()),
  platforms: z.array(PlatformSchema),
  account_ids: z.array(z.uuid()),
  time: DraftTimeSchema.nullable(),
  ai_generated: z.boolean(),
  settings: z.partialRecord(PlatformSchema, z.record(z.string(), z.unknown())),
});
export type PostDraft = z.infer<typeof PostDraftSchema>;

export const EMPTY_DRAFT: PostDraft = {
  upload_id: null, caption: "", title: "", platform_captions: {}, platforms: [], account_ids: [], time: null, ai_generated: false, settings: {},
};

/**
 * Settings the person picks in the box or on the approval page, never the assistant. YouTube's two
 * are required choices; a playlist, board or section is a bare id here, and its name may not be shown
 * to an assistant, so nobody could check what was picked.
 */
const PERSON_ONLY: Partial<Record<Platform, readonly string[]>> = {
  youtube: ["privacy_status", "made_for_kids", "playlist_id"],
  pinterest: ["board_id", "board_section_id"],
};

/** "now", an ISO time with an offset, or a clock time without one; null when it is none of them. */
export function draftTime(raw: string): DraftTime | null {
  if (/^now$/i.test(raw)) return { type: "now" };
  if (IsoWithOffset.safeParse(raw).success) return { type: "at", at: new Date(raw).toISOString() };
  const local = raw.replace(/^(\d{4}-\d{2}-\d{2}) /, "$1T").replace(/^(.{16}):\d{2}(\.\d+)?$/, "$1");
  if (!LOCAL_TIME.test(local) || Number.isNaN(Date.parse(`${local}:00Z`))) return null;
  // Date.parse accepts neither month 13 nor hour 25, but it rolls February 30 over.
  return new Date(`${local}:00Z`).toISOString().slice(0, 16) === local ? { type: "local", local } : null;
}

/** The settings the box can pre-fill for one platform, and a note for each that was left out. */
function draftSettings(platform: Platform, raw: Record<string, unknown>): { settings: Record<string, unknown>; ignored: string[] } {
  const name = PLATFORM_LABELS[platform];
  if (platform === "tiktok") {
    return { settings: {}, ignored: Object.keys(raw).length > 0 ? ["TikTok's options are chosen by the person on the Clip Dash approval page."] : [] };
  }
  const settings: Record<string, unknown> = {};
  const ignored: string[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (PERSON_ONLY[platform]?.includes(key)) {
      ignored.push(`${name} ${key} is chosen by the person.`);
      continue;
    }
    const check = checkTargetSettings(platform, { [key]: value });
    // The box edits lists (tags, people) as one line of text, as the website does.
    if (check.ok) for (const [k, v] of Object.entries(check.value)) settings[k] = Array.isArray(v) ? v.join(", ") : v;
    // The key is the assistant's own text, so it is cut and kept to plain characters.
    else ignored.push(`${name} ${key.replace(/[^\w.-]/g, "").slice(0, 40)} was not accepted: ${check.code === "validation_failed" ? check.issues[0]?.message : "not a setting"}`);
  }
  return { settings, ignored };
}

/** The draft the box opens with. `ignored` says, for the assistant, what was left out and why. */
export function normalizeDraft(args: OpenPostBoxArgs): { draft: PostDraft; ignored: string[] } {
  const ignored: string[] = [];
  const settings: PostDraft["settings"] = {};
  for (const [platform, raw] of Object.entries(args.settings ?? {}) as Array<[Platform, Record<string, unknown>]>) {
    const r = draftSettings(platform, raw);
    if (Object.keys(r.settings).length > 0) settings[platform] = r.settings;
    ignored.push(...r.ignored);
  }
  const time = args.time ? draftTime(args.time) : null;
  if (args.time && !time) ignored.push('time was not understood: send "now", a time with an offset such as 2026-12-28T17:00:00-05:00, or 2026-12-28T17:00 for the person\'s own time zone.');
  return {
    draft: {
      upload_id: args.upload_id ?? null,
      caption: args.caption ?? "",
      title: args.title ?? "",
      platform_captions: args.platform_captions ?? {},
      platforms: [...new Set([...(args.platforms ?? []), ...(Object.keys(args.platform_captions ?? {}) as Platform[]), ...(Object.keys(args.settings ?? {}) as Platform[])])],
      account_ids: [...new Set(args.account_ids ?? [])],
      time,
      ai_generated: args.ai_generated === true,
      settings,
    },
    ignored: ignored.slice(0, 20),
  };
}
