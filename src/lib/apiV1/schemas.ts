import { z } from "zod";
import { AI_CONSENT_VERSION } from "@/lib/aiConsent";

export const PLATFORMS = ["youtube", "tiktok", "instagram", "facebook", "linkedin", "bluesky", "x", "pinterest"] as const;
export const PlatformSchema = z.enum(PLATFORMS);
export type Platform = z.infer<typeof PlatformSchema>;

export const PLATFORM_LABELS: Readonly<Record<Platform, string>> = Object.freeze({
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  linkedin: "LinkedIn",
  bluesky: "Bluesky",
  x: "X",
  pinterest: "Pinterest",
});

/** How an account is named to people and agents: its label, else its profile name, else "<Platform> account". */
export function accountDisplayName(account: { provider: string; label: string | null; profile_name: string | null }): string {
  const platform = (PLATFORMS as readonly string[]).includes(account.provider)
    ? PLATFORM_LABELS[account.provider as Platform]
    : account.provider;
  return account.label || account.profile_name || `${platform} account`;
}

export const VIDEO_EXTENSIONS = ["mp4", "mov", "m4v", "webm"] as const;
export const VIDEO_CONTENT_TYPES = ["video/mp4", "video/quicktime", "video/x-m4v", "video/webm"] as const;
export const POST_STATUSES = ["pending_approval", "scheduled", "posting", "processing", "posted", "failed", "draft"] as const;

export const OFFSET_MESSAGE =
  "must be an ISO-8601 time with a UTC offset, for example 2026-12-10T15:00:00Z or 2026-12-10T10:00:00-05:00";
export const IsoWithOffset = z.iso.datetime({ offset: true, error: OFFSET_MESSAGE });

export const CreateUploadBody = z.strictObject({
  // No control or formatting characters (NUL, bidi overrides): the name is shown on the drop page and in curl.
  // ZWNJ/ZWJ (U+200C, U+200D) are allowed: emoji sequences and some scripts need them.
  filename: z.string().trim().min(1).max(255).regex(/^(?:[^\p{Cc}\p{Cf}]|[‌‍])*$/u, "must not contain control or formatting characters"),
  size_bytes: z.number().int().positive(),
  content_type: z.string().trim().min(1).max(100), // allow-list enforced by the service → unsupported_file_type
});
export type CreateUploadInput = z.infer<typeof CreateUploadBody>;

export const ListQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListUploadsQuery = z.infer<typeof ListQuery>;

export const PostTarget = z.strictObject({
  account_id: z.uuid(),
  caption: z.string().max(10_000).optional(),
  title: z.string().max(300).optional(),
  settings: z.record(z.string(), z.unknown()).optional(), // per-platform schema applied by the service (platformSettings.ts)
});

export const Schedule = z.discriminatedUnion(
  "type",
  [z.strictObject({ type: z.literal("now") }), z.strictObject({ type: z.literal("at"), at: IsoWithOffset })],
  { error: 'must be {"type":"now"} or {"type":"at","at":"<ISO-8601 time with offset>"}; the API cannot create drafts' },
);

export const CreatePostBody = z
  .strictObject({
    upload_id: z.uuid(),
    caption: z.string().max(10_000),
    title: z.string().max(300).optional(),
    ai_generated: z.boolean().optional(),
    targets: z.array(PostTarget).min(1).max(20),
    schedule: Schedule,
    allow_duplicate: z.boolean().optional(),
  })
  .superRefine((body, ctx) => {
    const seen = new Set<string>();
    body.targets.forEach((t, i) => {
      if (seen.has(t.account_id)) {
        ctx.addIssue({ code: "custom", path: ["targets", i, "account_id"], message: "is listed twice; give each account once" });
      }
      seen.add(t.account_id);
    });
  });
export type CreatePostInput = z.infer<typeof CreatePostBody>;

export const UpdatePostBody = z
  .strictObject({
    caption: z.string().max(10_000).optional(),
    description: z.string().max(10_000).optional(), // another name for caption
    title: z.string().max(300).optional(),
    scheduled_for: IsoWithOffset.optional(),
  })
  .superRefine((b, ctx) => {
    if (b.caption === undefined && b.description === undefined && b.title === undefined && b.scheduled_for === undefined) {
      ctx.addIssue({ code: "custom", path: [], message: "send at least one of caption, title, scheduled_for" });
    }
    if (b.caption !== undefined && b.description !== undefined && b.caption !== b.description) {
      ctx.addIssue({ code: "custom", path: ["description"], message: "is another name for caption; send one of them, not two different texts" });
    }
  });
export type UpdatePostInput = z.infer<typeof UpdatePostBody>;

export const ListPostsQuery = ListQuery.extend({
  status: z.enum(POST_STATUSES).optional(),
  platform: PlatformSchema.optional(),
  since: IsoWithOffset.optional(), // created_at >= since
});
export type ListPostsInput = z.infer<typeof ListPostsQuery>;

// ── Website (session) bodies ──
export const CreateApiKeyBody = z.strictObject({
  name: z.string().trim().min(1).max(60),
  mode: z.enum(["read", "prepare", "auto"]).default("prepare"),
  allowed_account_ids: z.array(z.uuid()).max(100).nullable().default(null),
  expires_in_days: z.union([z.literal(30), z.literal(90), z.literal(365), z.null()]).default(null), // null = never (default)
  // The version of the consent text the person ticked (src/lib/aiConsent.ts): a page still showing older text is refused.
  consent_version: z.literal(AI_CONSENT_VERSION, { error: "tick the box to agree before creating a key; if you did, reload the page and try again" }),
});
export type CreateApiKeyInput = z.infer<typeof CreateApiKeyBody>;

export const UpdateApiKeyBody = z
  .strictObject({
    name: z.string().trim().min(1).max(60).optional(),
    mode: z.enum(["read", "prepare", "auto"]).optional(),
    allowed_account_ids: z.array(z.uuid()).max(100).nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: "send at least one of name, mode, allowed_account_ids" });
export type UpdateApiKeyInput = z.infer<typeof UpdateApiKeyBody>;

export const TIKTOK_PRIVACY_LEVELS = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"] as const;
export const TikTokApprovalChoices = z
  .strictObject({
    privacy_level: z.enum(TIKTOK_PRIVACY_LEVELS),
    allow_comments: z.boolean(),
    allow_duet: z.boolean(),
    allow_stitch: z.boolean(),
    commercial: z.boolean(),
    brand_organic: z.boolean(),
    brand_content: z.boolean(),
    music_consent: z.literal(true),
    rights_consent: z.literal(true),
  })
  .superRefine((c, ctx) => {
    if (c.commercial && !c.brand_organic && !c.brand_content)
      ctx.addIssue({ code: "custom", path: ["commercial"], message: "say whether the video promotes your own brand, a third party, or both" });
    if (!c.commercial && (c.brand_organic || c.brand_content))
      ctx.addIssue({ code: "custom", path: ["commercial"], message: "turn on content disclosure to mark brand content" });
    if (c.brand_content && c.privacy_level === "SELF_ONLY")
      ctx.addIssue({ code: "custom", path: ["privacy_level"], message: "branded content cannot be private" });
  });
export const YouTubeApprovalChoices = z.strictObject({
  privacy_status: z.enum(["public", "unlisted", "private"]).optional(),
  made_for_kids: z.boolean().optional(),
});
export const PinterestApprovalChoices = z.strictObject({ board_id: z.string().regex(/^\d+$/) });
export const RowChoices = z.strictObject({
  tiktok: TikTokApprovalChoices.optional(),
  youtube: YouTubeApprovalChoices.optional(),
  pinterest: PinterestApprovalChoices.optional(),
});
const PostIds = z.array(z.uuid()).min(1).max(100);
export const ApproveBody = z.strictObject({
  content_version: z.string().regex(/^[0-9a-f]{32}$/),
  choices: z.record(z.uuid(), RowChoices).default({}),
  post_ids: PostIds.optional(), // only these posts; the rest stay pending. Absent = every post the person can approve
});
export type ApproveInput = z.infer<typeof ApproveBody>;
export const RejectBody = z.strictObject({ post_ids: PostIds.optional() });
export type RejectInput = z.infer<typeof RejectBody>;
/** The person's own changes to a pending post on the approval page. */
export const EditPendingPostBody = z
  .strictObject({
    content_version: z.string().regex(/^[0-9a-f]{32}$/),
    title: z.string().max(300).optional(),
    caption: z.string().max(10_000).optional(),
    ai_generated: z.boolean().optional(),
  })
  .refine((b) => b.title !== undefined || b.caption !== undefined || b.ai_generated !== undefined, { message: "send at least one of title, caption, ai_generated" });
export type EditPendingPostInput = z.infer<typeof EditPendingPostBody>;
