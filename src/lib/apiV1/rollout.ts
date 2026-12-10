// Rollout flags and per-platform publish modes for the API.
// Env is read on every call (no module-level caching), so Vercel env changes and tests behave.
import { PLATFORMS, type Platform } from "./schemas";

export type PublishMode = "off" | "approval" | "auto";
type ModeTable = Readonly<Record<Platform, PublishMode>>;

const PUBLISH_MODES: readonly PublishMode[] = ["off", "approval", "auto"];

/** Deep-frozen: nothing at runtime can loosen a default. */
export const DEFAULT_PUBLISH_MODES: Readonly<{ public: ModeTable; preview: ModeTable }> = Object.freeze({
  public: Object.freeze({
    bluesky: "auto",
    instagram: "approval",
    facebook: "approval",
    x: "approval",
    youtube: "off",
    tiktok: "off",
    linkedin: "off",
    pinterest: "off",
  }),
  preview: Object.freeze({
    bluesky: "auto",
    instagram: "approval",
    facebook: "approval",
    x: "approval",
    youtube: "approval",
    tiktok: "approval",
    linkedin: "approval",
    pinterest: "approval",
  }),
});

const isPlatform = (p: string): p is Platform => (PLATFORMS as readonly string[]).includes(p);
const isPublishMode = (m: string): m is PublishMode => (PUBLISH_MODES as readonly string[]).includes(m);

function idList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** API_ACCESS_TEAM_IDS: unset/empty = nobody, "*" = everyone, otherwise the listed team ids. */
export function isApiEnabledForTeam(teamId: string): boolean {
  const ids = idList(process.env.API_ACCESS_TEAM_IDS);
  return ids.includes("*") || ids.includes(teamId);
}

/** True when the access list has at least one entry (some team can use the API). */
export function isApiEnabledForAnyone(): boolean {
  return idList(process.env.API_ACCESS_TEAM_IDS).length > 0;
}

/** API_PREVIEW_TEAM_IDS lists teams explicitly; "*" has no special meaning. */
export function isPreviewTeam(teamId: string): boolean {
  return idList(process.env.API_PREVIEW_TEAM_IDS).includes(teamId);
}

/** Whitespace and single or double quotes around a value (as pasted into a dashboard) are not part of it. */
const unquote = (text: string) => text.replace(/^[\s"']+|[\s"']+$/g, "");

/**
 * "platform=mode,platform=mode", case-insensitive; quotes and spaces around the whole value or an
 * entry are ignored. Unknown platforms are ignored. A known platform
 * whose entry is malformed or names no known mode gets the stricter of its default and "approval",
 * so a typo can never leave it on auto. TikTok can never be auto. Every ignored or downgraded
 * entry is logged by platform name only (never the raw value).
 */
export function parseModeOverrides(raw: string | undefined, defaults: ModeTable = DEFAULT_PUBLISH_MODES.public): Partial<Record<Platform, PublishMode>> {
  const out: Partial<Record<Platform, PublishMode>> = {};
  for (const entry of unquote(raw ?? "").split(",")) {
    const text = unquote(entry).toLowerCase();
    if (!text) continue;
    const [, platform = "", rest = ""] = /^([a-z]*)(.*)$/s.exec(text) ?? [];
    if (!isPlatform(platform)) {
      console.error("[api] ignoring a publish-mode entry for an unrecognised platform");
      continue;
    }
    const mode = /^\s*=\s*([a-z]+)$/.exec(rest)?.[1] ?? "";
    if (!isPublishMode(mode)) {
      const downgraded: PublishMode = defaults[platform] === "off" ? "off" : "approval";
      console.error(`[api] publish mode for ${platform} is not recognised; using ${downgraded}`);
      out[platform] = downgraded;
      continue;
    }
    if (platform === "tiktok" && mode === "auto") {
      console.error("[api] TikTok cannot be auto; ignoring");
      continue;
    }
    out[platform] = mode;
  }
  return out;
}

/** The team's publish mode for a provider; anything outside PLATFORMS is off. */
export function publishModeFor(platform: string, teamId: string): PublishMode {
  if (!isPlatform(platform)) return "off";
  const tier = isPreviewTeam(teamId) ? "preview" : "public";
  const raw = tier === "preview" ? process.env.API_PUBLISH_MODE_PREVIEW : process.env.API_PUBLISH_MODE;
  return parseModeOverrides(raw, DEFAULT_PUBLISH_MODES[tier])[platform] ?? DEFAULT_PUBLISH_MODES[tier][platform];
}
