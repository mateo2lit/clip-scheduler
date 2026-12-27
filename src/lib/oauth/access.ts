// The choices a person makes for a connected app (access level and accounts), read from a request and
// checked. Used by the permission page and by Settings.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isUuid } from "@/lib/apiV1/parse";
import { publishModeFor } from "@/lib/apiV1/rollout";
import { PLATFORMS, accountDisplayName, type Platform } from "@/lib/apiV1/schemas";
import type { ActorMode, WebActor } from "@/lib/auth/actor";
import { dbFailure } from "./db";
import { PageError } from "./http";

export type AccountChoice = { id: string; platform: Platform; display_name: string; available: boolean };

/** The accounts this person connected in this workspace. `available`: its platform is open to AI apps now. */
export async function accountChoices(web: WebActor): Promise<AccountChoice[]> {
  const { data, error } = await supabaseAdmin.from("platform_accounts").select("id, provider, profile_name, label").eq("user_id", web.userId).eq("team_id", web.teamId);
  if (error) throw dbFailure("account list", error);
  const order = (p: Platform) => PLATFORMS.indexOf(p);
  return ((data ?? []) as Array<{ id: string; provider: Platform; profile_name: string | null; label: string | null }>)
    .filter((a) => (PLATFORMS as readonly string[]).includes(a.provider))
    .map((a) => ({ id: a.id, platform: a.provider, display_name: accountDisplayName(a), available: publishModeFor(a.provider, web.teamId) !== "off" }))
    .sort((a, b) => Number(b.available) - Number(a.available) || order(a.platform) - order(b.platform) || (a.display_name < b.display_name ? -1 : 1));
}

export const publishModes = (teamId: string) => Object.fromEntries(PLATFORMS.map((p) => [p, publishModeFor(p, teamId)]));

export function readMode(value: unknown): ActorMode {
  if (value === "read" || value === "prepare" || value === "auto") return value;
  throw new PageError("bad_mode", "Choose what the app may do.");
}

const MAX_ACCOUNTS = 200;

/** The chosen ids, each one an account this person connected in this workspace. Never empty, never "all". */
export async function readAccountIds(web: WebActor, value: unknown): Promise<string[]> {
  if (!Array.isArray(value) || value.length === 0) throw new PageError("no_accounts", "Choose at least one account.");
  const ids = [...new Set(value)];
  const own = ids.length <= MAX_ACCOUNTS && ids.every((id) => typeof id === "string" && isUuid(id)) ? new Set((await accountChoices(web)).map((a) => a.id)) : new Set<string>();
  if (!ids.every((id) => own.has(id as string))) throw new PageError("account_not_yours", "One of the accounts is no longer connected to you. Reload the page and choose again.");
  return ids as string[];
}
