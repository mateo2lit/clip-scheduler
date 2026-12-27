// TikTok posting rules of the approval page. The composer (src/app/uploads/page.tsx) has the same
// rules inline: a change there belongs here too.
// TikTok's Content Sharing Guidelines ("Required UX Implementation in Your App") require: the
// creator's nickname shown, privacy chosen by hand with no default, comment/duet/stitch off
// until turned on (and disabled where the creator's settings disable them), a commercial
// disclosure toggle that is off by default and blocks publishing when on with no option chosen,
// and a consent declaration before the publish button. scripts/test-tiktok-choices.mjs pins the
// behaviour of these functions.
//
// Import-free and erasable TypeScript only: "use client" pages import it, and tests import it natively.

// Creator info for one TikTok account, as /api/tiktok/creator-info returns it.
export type TtCreatorInfo = {
  nickname: string | null;
  privacy_level_options: string[];
  comment_disabled: boolean;
  duet_disabled: boolean;
  stitch_disabled: boolean;
  max_video_post_duration_sec: number;
  can_post: boolean;
  /** Why TikTok doesn't let this account post now, when can_post is false. */
  reason?: string;
};

// What the person chooses in the TikTok controls.
export type TikTokChoices = {
  privacyLevel: string;
  allowComments: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  commercialToggle: boolean;
  brandOrganic: boolean;
  brandContent: boolean;
  consentChecked: boolean;
  contentRightsChecked: boolean;
};

// No default privacy, every toggle off, nothing confirmed. Never pre-fill these.
export const EMPTY_TIKTOK_CHOICES: TikTokChoices = {
  privacyLevel: "",
  allowComments: false,
  allowDuet: false,
  allowStitch: false,
  commercialToggle: false,
  brandOrganic: false,
  brandContent: false,
  consentChecked: false,
  contentRightsChecked: false,
};

export type TtAggregate = {
  ids: string[];
  privacyOptions: string[];
  anyCommentDisabled: boolean;
  allCommentDisabled: boolean;
  anyDuetDisabled: boolean;
  allDuetDisabled: boolean;
  anyStitchDisabled: boolean;
  allStitchDisabled: boolean;
  maxDuration: number;
  canPost: boolean;
  nicknames: string[];
  commentDisabledAccounts: string[];
  duetDisabledAccounts: string[];
  stitchDisabledAccounts: string[];
  /** "Name: reason" where there is more than one account to tell apart. */
  cannotPostReasons: string[];
};

// Aggregate creator info across all selected TikTok accounts. Used to drive the single
// visible TikTok settings card while staying TikTok-compliant per account:
// - privacy_level_options: intersection (the user picks ONE level all accounts support)
// - max_video_post_duration_sec: min positive value (most restrictive limit wins)
// - can_post: all accounts must be eligible
// - comment/duet/stitch: "any disabled" + "all disabled" flags; per-account flags are
//   re-derived at submit time so one account's disabled state doesn't suppress another
// Accounts whose creator info hasn't loaded are left out; null when none has.
export function aggregateCreatorInfo(
  selectedIds: string[],
  infoMap: Record<string, TtCreatorInfo>,
  nameFor: (id: string) => string
): TtAggregate | null {
  const ids = selectedIds.filter((id) => infoMap[id]);
  if (ids.length === 0) return null;
  const infos = ids.map((id) => infoMap[id]);
  const nicknameFor = (id: string) => {
    const info = infoMap[id];
    return info?.nickname || nameFor(id);
  };

  const privacyOptions = infos.reduce<string[]>(
    (acc, info) => acc.filter((o) => info.privacy_level_options.includes(o)),
    [...infos[0].privacy_level_options]
  );

  const anyCommentDisabled = infos.some((i) => i.comment_disabled);
  const allCommentDisabled = infos.every((i) => i.comment_disabled);
  const anyDuetDisabled = infos.some((i) => i.duet_disabled);
  const allDuetDisabled = infos.every((i) => i.duet_disabled);
  const anyStitchDisabled = infos.some((i) => i.stitch_disabled);
  const allStitchDisabled = infos.every((i) => i.stitch_disabled);

  const positiveMax = infos.map((i) => i.max_video_post_duration_sec).filter((n) => n > 0);
  const maxDuration = positiveMax.length > 0 ? Math.min(...positiveMax) : 0;

  const canPost = infos.every((i) => i.can_post);

  // Affected-account name lists for UI hints
  const namesWith = (pred: (i: TtCreatorInfo) => boolean) =>
    ids.filter((_, idx) => pred(infos[idx])).map(nicknameFor);

  return {
    ids,
    privacyOptions,
    anyCommentDisabled,
    allCommentDisabled,
    anyDuetDisabled,
    allDuetDisabled,
    anyStitchDisabled,
    allStitchDisabled,
    maxDuration,
    canPost,
    nicknames: ids.map(nicknameFor),
    commentDisabledAccounts: namesWith((i) => i.comment_disabled),
    duetDisabledAccounts: namesWith((i) => i.duet_disabled),
    stitchDisabledAccounts: namesWith((i) => i.stitch_disabled),
    cannotPostReasons: ids
      .filter((id) => !infoMap[id].can_post)
      .map((id) => {
        const reason = infoMap[id].reason || "TikTok doesn't let this account post right now";
        return ids.length > 1 ? `${nicknameFor(id)}: ${reason}` : reason;
      }),
  };
}

// Surface per-account errors as a single string so the single-banner UI keeps working.
// Listing the affected account names lets the user know exactly which one to reconnect.
export function creatorErrorText(
  selectedIds: string[],
  errorsMap: Record<string, string>,
  nameFor: (id: string) => string
): string | null {
  const ids = selectedIds.filter((id) => errorsMap[id]);
  if (ids.length === 0) return null;
  const lines = ids.map((id) => `${nameFor(id)}: ${errorsMap[id]}`);
  return lines.join(" • ");
}

// Why publishing to TikTok is blocked, or null when it is allowed. The order of the checks
// decides which message the person sees first.
export function tiktokValidationError(a: {
  creatorError: string | null;
  aggregate: TtAggregate | null;
  choices: TikTokChoices;
  videoDuration: number | null;
}): string | null {
  const { creatorError, aggregate, choices, videoDuration } = a;
  if (creatorError) return creatorError;
  if (aggregate && !aggregate.canPost) {
    return aggregate.cannotPostReasons.join(" • ");
  }
  if (aggregate && aggregate.privacyOptions.length === 0) {
    return `Your selected TikTok accounts have no overlapping privacy options (${aggregate.nicknames.join(", ")}). Uncheck one and post separately.`;
  }
  if (!choices.privacyLevel) return "Please select a privacy level for TikTok";
  // A level the account doesn't offer is refused by the callers (approvalForm.ts, approvals.ts), in their own words.
  if (choices.commercialToggle && !choices.brandOrganic && !choices.brandContent) return "You need to indicate if your content promotes yourself, a third party, or both.";
  if (aggregate && aggregate.maxDuration > 0 && videoDuration !== null && videoDuration > aggregate.maxDuration) {
    const suffix = aggregate.ids.length > 1 ? ` across your selected TikTok accounts` : ` for your account`;
    return `Video exceeds TikTok's maximum duration of ${aggregate.maxDuration}s${suffix} (video is ${Math.round(videoDuration)}s).`;
  }
  if (!choices.consentChecked) return "Agree to TikTok's Music Usage Confirmation to continue";
  if (!choices.contentRightsChecked) return "Confirm your content rights to continue";
  return null;
}

// Per-account derivation: honor each TikTok account's account-level disable
// flags from creator_info. If the user enabled "Allow comments" but Account A
// has comments disabled at the account level, Account A's row still posts with
// comments off (which is what TikTok would do anyway), while Account B's row
// respects the user's choice. The row's privacy_status is the same value as privacy_level.
export function tiktokSettingsForAccount(
  choices: TikTokChoices,
  info: TtCreatorInfo | null
): {
  privacy_level: string;
  allow_comments: boolean;
  allow_duet: boolean;
  allow_stitch: boolean;
  brand_organic_toggle: boolean;
  brand_content_toggle: boolean;
} {
  return {
    privacy_level: choices.privacyLevel,
    allow_comments: choices.allowComments && !(info?.comment_disabled),
    allow_duet: choices.allowDuet && !(info?.duet_disabled),
    allow_stitch: choices.allowStitch && !(info?.stitch_disabled),
    brand_organic_toggle: choices.brandOrganic,
    brand_content_toggle: choices.brandContent,
  };
}

// Branded content can't be private: with Branded Content on, a SELF_ONLY privacy choice is
// cleared so the person has to pick again. Returns the same object when nothing changes.
export function withBrandedContentRule(c: TikTokChoices): TikTokChoices {
  if (c.brandContent && c.privacyLevel === "SELF_ONLY") return { ...c, privacyLevel: "" };
  return c;
}

/**
 * The label TikTok puts on a video with "Your Brand" ticked. With "Branded Content" ticked too,
 * TikTok's guidelines require the prompt to say "Paid partnership".
 */
export const yourBrandLabel = (brandContent: boolean): string => (brandContent ? "Paid partnership" : "Promotional content");
