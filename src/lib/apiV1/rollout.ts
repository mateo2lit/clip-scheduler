// Rollout flags and per-platform publish modes for the API.
// Env is read on every call (no module-level caching), so Vercel env changes and tests behave.
import { PLATFORMS, type Platform } from "./schemas";

export type PublishMode = "off" | "approval" | "auto";
type ModeTable = Record<Platform, PublishMode>;

const PUBLISH_MODES: readonly PublishMode[] = ["off", "approval", "auto"];

export const DEFAULT_PUBLISH_MODES: { public: ModeTable; preview: ModeTable } = {
  public: {
    bluesky: "auto",
    instagram: "approval",
    facebook: "approval",
    x: "approval",
    youtube: "off",
    tiktok: "off",
    linkedin: "off",
    pinterest: "off",
  },
  preview: {
    bluesky: "auto",
    instagram: "approval",
    facebook: "approval",
    x: "approval",
    youtube: "approval",
    tiktok: "approval",
    linkedin: "approval",
    pinterest: "approval",
  },
};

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

/** "platform=mode,platform=mode" → known platforms and modes only; TikTok can never be auto. */
export function parseModeOverrides(raw: string | undefined): Partial<ModeTable> {
  const out: Partial<ModeTable> = {};
  for (const entry of (raw ?? "").split(",")) {
    const [platform, mode] = entry.split("=").map((s) => s.trim());
    if (!(PLATFORMS as readonly string[]).includes(platform) || !(PUBLISH_MODES as readonly string[]).includes(mode)) continue;
    if (platform === "tiktok" && mode === "auto") {
      console.error("[api] TikTok cannot be auto; ignoring");
      continue;
    }
    out[platform as Platform] = mode as PublishMode;
  }
  return out;
}

export function publishModeFor(platform: Platform, teamId: string): PublishMode {
  const tier = isPreviewTeam(teamId) ? "preview" : "public";
  const overrides = parseModeOverrides(tier === "preview" ? process.env.API_PUBLISH_MODE_PREVIEW : process.env.API_PUBLISH_MODE);
  return overrides[platform] ?? DEFAULT_PUBLISH_MODES[tier][platform];
}
