// Response shapes for /api/v1 (zod; the types are z.infer of these). The openapi file is built from them.
import { z } from "zod";
import { PlatformSchema, POST_STATUSES } from "./schemas";

export const IssueSchema = z.object({ code: z.string(), message: z.string(), path: z.string().optional() });

export const ApiAccountSchema = z.object({
  id: z.uuid(),
  platform: PlatformSchema,
  // The person's own label, else the profile's name. On Pinterest and LinkedIn, whose rules keep the
  // profile's name from other companies, a neutral name such as "Pinterest account 1".
  display_name: z.string(),
  label: z.string().nullable(),
  needs_reconnect: z.boolean(),
  publish_mode: z.enum(["approval", "auto"]),
  posts_remaining_today: z.number().int(),
});

export const WorkspaceSchema = z.object({
  team: z.object({ id: z.uuid(), name: z.string() }),
  // No plan name or billing status: assistant directories forbid that content; limits are numbers only.
  storage: z.object({ used_bytes: z.number(), reserved_bytes: z.number(), limit_bytes: z.number() }),
  key: z.object({
    id: z.uuid(),
    name: z.string(),
    mode: z.enum(["read", "prepare", "auto"]),
    allowed_account_ids: z.array(z.uuid()).nullable(),
    expires_at: z.string().nullable(),
  }),
  limits: z.object({
    requests_per_minute: z.number(),
    writes_per_minute: z.number(),
    upload_tickets_per_hour: z.number(),
    posts_per_day: z.number(),
    max_upload_bytes: z.number(),
    upload_ticket_ttl_seconds: z.number(),
    pending_approval_days: z.number(),
  }),
});

export const UPLOAD_STATUSES = ["pending", "uploaded", "completed", "failed", "expired"] as const;

export const UploadViewSchema = z.object({
  id: z.uuid(),
  status: z.enum(UPLOAD_STATUSES),
  usable: z.boolean(),
  filename: z.string(),
  size_bytes: z.number().nullable(),
  content_type: z.string().nullable(),
  duration_seconds: z.number().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  error: z.string().nullable(),
  expires_at: z.string().nullable(),
  created_at: z.string(),
});

export const UploadTicketCreatedSchema = UploadViewSchema.extend({
  put: z.object({ url: z.url(), method: z.literal("PUT"), headers: z.record(z.string(), z.string()) }),
  curl: z.string(),
  resumable: z.object({ endpoint: z.url(), headers: z.record(z.string(), z.string()), metadata: z.record(z.string(), z.string()) }),
  browser_upload_url: z.url(),
  complete_url: z.url(),
});

/** What the platform receives. truncated: the uploader cut the text to its limit; will_fail: why the platform will refuse it, else null. */
export const PublishedTextSchema = z.object({
  title: z.string().nullable(),
  caption: z.string(),
  truncated: z.boolean(),
  will_fail: z.string().nullable(),
});

export const PostViewSchema = z.object({
  id: z.uuid(),
  group_id: z.uuid().nullable(),
  platform: PlatformSchema,
  account_id: z.uuid().nullable(),
  status: z.enum(POST_STATUSES),
  title: z.string().nullable(),
  caption: z.string(),
  published_text: PublishedTextSchema,
  scheduled_for: z.string().nullable(),
  posted_at: z.string().nullable(),
  error: z.string().nullable(),
  platform_post_id: z.string().nullable(),
  post_url: z.string().nullable(),
  approval_required: z.boolean(), // true while the post waits for approval (then approval_url is set)
  approval_url: z.string().nullable(),
  needs_choices: z.array(z.string()),
  source: z.enum(["web", "api", "mcp"]),
  read_only: z.boolean(),
  created_at: z.string(),
  // Notes for the caller about this post (why it waits for approval, what the approval page will ask, …).
  // Filled in when the post is created; empty when a stored post is read back.
  warnings: z.array(z.string()),
});

export const GROUP_STATUSES = ["pending_approval", "scheduled", "in_progress", "posted", "partially_failed", "failed", "draft"] as const;

export const PostGroupViewSchema = z.object({
  group_id: z.uuid(),
  status: z.enum(GROUP_STATUSES),
  approval_required: z.boolean(), // true while any post of the group waits for approval (then approval_url is set)
  approval_url: z.string().nullable(),
  posts: z.array(PostViewSchema),
});

export const PostValidationSchema = z.object({
  valid: z.boolean(),
  approval_required: z.boolean(),
  // What is left of this key's posts-per-day allowance (null when it could not be read).
  key_posts_remaining_today: z.number().int().nullable(),
  errors: z.array(IssueSchema),
  targets: z.array(
    z.object({
      account_id: z.string(),
      platform: PlatformSchema.nullable(),
      errors: z.array(IssueSchema),
      warnings: z.array(z.string()),
      needs_choices: z.array(z.string()),
      posts_remaining: z.number().int().nullable(),
      published_text: PublishedTextSchema.nullable(),
    }),
  ),
});

export const ListUploadsResponse = z.object({ uploads: z.array(UploadViewSchema), next_cursor: z.string().nullable() });
export const ListPostsResponse = z.object({ posts: z.array(PostViewSchema), next_cursor: z.string().nullable() });
export const ListAccountsResponse = z.object({
  accounts: z.array(ApiAccountSchema),
  // Platforms the key has an account on that cannot be posted to through the API now, and why.
  unavailable_platforms: z.array(z.object({ platform: PlatformSchema, reason: z.string() })),
});
export const DeletedPostSchema = z.object({ id: z.uuid(), deleted: z.literal(true) });


export type ApiAccount = z.infer<typeof ApiAccountSchema>;
export type AccountList = z.infer<typeof ListAccountsResponse>;
export type Workspace = z.infer<typeof WorkspaceSchema>;
export type UploadView = z.infer<typeof UploadViewSchema>;
export type UploadTicketCreated = z.infer<typeof UploadTicketCreatedSchema>;
export type PostView = z.infer<typeof PostViewSchema>;
export type PostGroupView = z.infer<typeof PostGroupViewSchema>;
export type PostValidation = z.infer<typeof PostValidationSchema>;
/** What the drop page gets (website only, not part of /api/v1). */
export type DropSession = {
  ticket_id: string;
  filename: string;
  max_bytes: number;
  team_name: string;
  status: (typeof UPLOAD_STATUSES)[number];
  expires_at: string;
  upload: { url: string; method: "PUT"; headers: Record<string, string> } | null;
};

/** A list page: `{ <key>: T[], next_cursor }`. Pass next_cursor back to get the next page; null = last page. */
export type Page<T, K extends string> = { [P in K]: T[] } & { next_cursor: string | null };
