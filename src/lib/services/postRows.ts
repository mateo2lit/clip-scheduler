// The stored scheduled_posts row as the API services read it, and the pure helpers on it that
// several services share (posts.ts, approvals.ts, the worker's claimApproval.ts).
//
// A leaf: it must never import posts.ts, approvals.ts or any other service. approvals.ts reads
// POST_COLUMNS at its top level, so when posts.ts and approvals.ts imported each other, every route
// that loaded posts.ts first threw "Cannot access 'POST_COLUMNS' before initialization" at load
// (the posting worker among them). scripts/test-route-imports.mjs guards this.
import { PLATFORM_SETTINGS_COLUMNS } from "@/lib/scheduledPostSettings";
import type { Platform } from "@/lib/apiV1/schemas";

/** Every column a post view needs. Never tokens, never storage paths. */
export const POST_COLUMNS =
  "id, group_id, team_id, user_id, upload_id, provider, platform_account_id, status, title, description, privacy_status, scheduled_for, posted_at, last_error, platform_post_id, ig_container_id, needs_choices, source, pending_since, approved_at, created_at, youtube_settings, tiktok_settings, instagram_settings, facebook_settings, linkedin_settings, bluesky_settings, x_settings, pinterest_settings";

export type Settings = Record<string, unknown>;

export type PostRow = {
  id: string;
  group_id: string | null;
  team_id: string | null;
  user_id: string | null;
  upload_id: string | null;
  provider: string;
  platform_account_id: string | null;
  status: string;
  title: string | null;
  description: string | null;
  privacy_status: string | null;
  scheduled_for: string | null;
  posted_at: string | null;
  last_error: string | null;
  platform_post_id: string | null;
  /** The platform's id for an upload it already holds (any platform, despite the name). Never shown. */
  ig_container_id?: string | null;
  needs_choices: string[] | null;
  source: string | null;
  pending_since: string | null;
  /** Set when a person approved the post; null when it skipped approval (or was made on the website). */
  approved_at?: string | null;
  created_at: string;
  youtube_settings?: Settings | null;
  tiktok_settings?: Settings | null;
  instagram_settings?: Settings | null;
  facebook_settings?: Settings | null;
  linkedin_settings?: Settings | null;
  bluesky_settings?: Settings | null;
  x_settings?: Settings | null;
  pinterest_settings?: Settings | null;
};

const isObject = (v: unknown): v is Settings => typeof v === "object" && v !== null && !Array.isArray(v);

/** The row's own platform settings (`<provider>_settings`), or null. */
export function rowSettings(row: PostRow): Settings | null {
  const column = PLATFORM_SETTINGS_COLUMNS[row.provider];
  const value = column ? (row as unknown as Record<string, unknown>)[column] : null;
  return isObject(value) ? value : null;
}

/**
 * What the approval page always asks the person, whatever the API sent: those platforms' rules make
 * these the person's own choice. A value the API did send is shown there as a suggestion.
 */
export function approvalChoices(provider: Platform): string[] {
  if (provider === "tiktok") return ["tiktok"];
  if (provider === "youtube") return ["privacy_status", "made_for_kids"];
  if (provider === "pinterest") return ["board_id"];
  return [];
}

/**
 * The approval page's choices that nothing was sent for, so there is no suggestion either
 * (scheduled_posts.needs_choices).
 */
export function needsChoicesFor(provider: Platform, settings: Settings): string[] {
  if (provider === "tiktok") return ["tiktok"];
  if (provider === "youtube") {
    return [settings.privacy_status === undefined && "privacy_status", settings.made_for_kids === undefined && "made_for_kids"].filter(
      (x): x is string => !!x,
    );
  }
  if (provider === "pinterest" && settings.board_id === undefined) return ["board_id"];
  return [];
}

/** needsChoicesFor a stored row (going back to approval). A stored YouTube row keeps its privacy in its own column. */
export function rowNeedsChoices(row: PostRow): string[] {
  const settings = rowSettings(row) ?? {};
  return needsChoicesFor(
    row.provider as Platform,
    row.provider === "youtube" && row.privacy_status ? { ...settings, privacy_status: row.privacy_status } : settings,
  );
}

/** The columns that send a scheduled or failed row back to approval at `nowIso`. */
export function pendingAgain(row: PostRow, nowIso: string, needs: string[]): Record<string, unknown> {
  return {
    status: "pending_approval",
    pending_since: nowIso,
    approved_at: null,
    approved_by: null,
    needs_choices: needs,
    // A new request for approval: the 30-minute email throttle starts over.
    approval_email_sent_at: null,
    // The approval page works on groups; a website row without one becomes a group of one.
    group_id: row.group_id ?? row.id,
  };
}

/** True for an API or MCP post that no person approved (it skipped approval when it was created). */
export function skippedApproval(row: Pick<PostRow, "source" | "approved_at">): boolean {
  return (row.source === "api" || row.source === "mcp") && !row.approved_at;
}

/** A PostgREST or() filter for the rows skippedApproval is false for: website rows and approved rows. */
export const NOT_SKIPPED_APPROVAL_FILTER = "source.eq.web,approved_at.not.is.null";

/**
 * True for the error a query gets when it names a column the database does not have yet (Postgres
 * 42703 on a read or filter, PostgREST PGRST204 on a write): the Phase 1a migration has not run.
 */
export function isMissingColumn(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "42703" || error?.code === "PGRST204";
}
