// Settings → AI & API → Connected apps: see, change and disconnect.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isUuid } from "@/lib/apiV1/parse";
import { isApiEnabledForTeam } from "@/lib/apiV1/rollout";
import type { WebActor } from "@/lib/auth/actor";
import { audit, auditEntryFor } from "@/lib/services/audit";
import { accountChoices, publishModes, readAccountIds, readMode, type AccountChoice } from "./access";
import { chatApprovalPossible } from "./chatApproval";
import { CONNECTION_COLUMNS, revokeAllOf, revokeOne, type ConnectionRow } from "./connections";
import { dbFailure } from "./db";
import { AI_CONSENT_VERSION } from "./consentText";
import { tellAboutConnection } from "./emails";
import { PageError } from "./http";

export type ConnectionView = {
  id: string;
  app_name: string;
  return_host: string;
  mode: "read" | "prepare" | "auto";
  account_ids: string[];
  connected_at: string;
  last_used_at: string | null;
  expires_at: string;
  user_id: string;
  is_mine: boolean;
  /** Set when it belongs to another workspace of this person: it can be disconnected here, not changed. */
  other_workspace: string | null;
  /** "Let me approve in chat". */
  allow_chat_approval: boolean;
  /** Whether that can be switched on: only for this person's own connections that live in Claude or ChatGPT and may prepare posts. */
  chat_approval_possible: boolean;
  /** Posts this app made that a person approved and that have not gone out: they do, whatever happens to the connection. */
  has_approved_posts: boolean;
};

export type ConnectionList = { connections: ConnectionView[]; accounts: AccountChoice[]; publish_modes: Record<string, string>; can_change: boolean };

const isAdmin = (web: WebActor) => web.role === "owner" || web.role === "admin";
const NOT_FOUND = () => new PageError("connection_not_found", "That app is no longer connected. Reload the page to see the current list.", 404);

const toView = (c: ConnectionRow, web: WebActor, workspaces: Map<string, string>, chat: boolean, approvedPosts: boolean): ConnectionView => ({
  id: c.id,
  app_name: c.client_name,
  return_host: c.redirect_host,
  mode: c.mode,
  account_ids: c.allowed_account_ids,
  connected_at: c.created_at,
  last_used_at: c.last_used_at,
  expires_at: c.expires_at,
  user_id: c.user_id,
  is_mine: c.user_id === web.userId,
  other_workspace: c.team_id === web.teamId ? null : (workspaces.get(c.team_id) ?? "another workspace"),
  allow_chat_approval: c.allow_chat_approval,
  chat_approval_possible: chat,
  has_approved_posts: approvedPosts,
});

/** Which of these connections made posts that are approved and still to go out. */
async function withApprovedPosts(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { data, error } = await supabaseAdmin.from("scheduled_posts").select("created_by_connection_id").in("created_by_connection_id", ids).eq("status", "scheduled").not("approved_at", "is", null);
  if (error) throw dbFailure("approved posts lookup", error);
  return new Set(((data ?? []) as Array<{ created_by_connection_id: string }>).map((p) => p.created_by_connection_id));
}

/** One connection of this person, for an answer about that one. */
const viewOf = async (c: ConnectionRow, web: WebActor) => toView(c, web, new Map(), await chatFor(c, web), (await withApprovedPosts([c.id])).has(c.id));

const chatFor = async (c: ConnectionRow, web: WebActor): Promise<boolean> =>
  c.user_id === web.userId && c.team_id === web.teamId && c.mode !== "read" && (await chatApprovalPossible(c));

/** The person's own live connections, in every workspace; owners and admins also see everyone's in this one. */
export async function listConnections(web: WebActor): Promise<ConnectionList> {
  const live = () => supabaseAdmin.from("oauth_connections").select(CONNECTION_COLUMNS).is("revoked_at", null).not("activated_at", "is", null).gt("expires_at", new Date().toISOString());
  const [own, team, accounts] = await Promise.all([
    live().eq("user_id", web.userId),
    isAdmin(web) ? live().eq("team_id", web.teamId) : null,
    accountChoices(web),
  ]);
  if (own.error || team?.error) throw dbFailure("connection list", own.error ?? team!.error);
  const rows = new Map(([...(own.data ?? []), ...(team?.data ?? [])] as ConnectionRow[]).map((c) => [c.id, c]));
  const others = [...new Set([...rows.values()].map((c) => c.team_id).filter((id) => id !== web.teamId))];
  const names = new Map<string, string>();
  if (others.length > 0) {
    const { data, error } = await supabaseAdmin.from("teams").select("id, name").in("id", others);
    if (error) throw dbFailure("workspace names", error);
    for (const t of (data ?? []) as Array<{ id: string; name: string | null }>) if (t.name) names.set(t.id, t.name);
  }
  const newest = [...rows.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const approved = await withApprovedPosts(newest.map((c) => c.id));
  return {
    connections: await Promise.all(newest.map(async (c) => toView(c, web, names, await chatFor(c, web), approved.has(c.id)))),
    accounts,
    publish_modes: publishModes(web.teamId),
    can_change: isApiEnabledForTeam(web.teamId),
  };
}

async function find(id: string): Promise<ConnectionRow | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await supabaseAdmin.from("oauth_connections").select(CONNECTION_COLUMNS).eq("id", id).is("revoked_at", null).maybeSingle<ConnectionRow>();
  if (error) throw dbFailure("connection lookup", error);
  return data;
}

const RANK = { read: 0, prepare: 1, auto: 2 } as const;

/**
 * Only the person whose connection it is can change it, in the workspace it belongs to. Giving the app
 * more (a higher level, or another account) needs the same agreement as connecting it did.
 */
export async function updateConnection(web: WebActor, id: string, body: Record<string, unknown>): Promise<ConnectionView> {
  const c = await find(id);
  if (!c || c.user_id !== web.userId || c.team_id !== web.teamId) throw NOT_FOUND();
  if (!isApiEnabledForTeam(web.teamId)) throw new PageError("not_enabled", "AI & API isn't available for your workspace yet.", 403);

  const patch: Record<string, unknown> = {};
  const changed: string[] = [];
  const mode = body.mode === undefined ? c.mode : readMode(body.mode);
  const ids = body.account_ids === undefined ? c.allowed_account_ids : await readAccountIds(web, body.account_ids);
  if (mode !== c.mode) { patch.mode = mode; changed.push(`access ${c.mode} to ${mode}`); }
  if (ids.length !== c.allowed_account_ids.length || !ids.every((x) => c.allowed_account_ids.includes(x))) { patch.allowed_account_ids = ids; changed.push(`${ids.length} account${ids.length === 1 ? "" : "s"}`); }
  if (RANK[mode] > RANK[c.mode] || ids.some((x) => !c.allowed_account_ids.includes(x))) {
    if (body.consent !== AI_CONSENT_VERSION) throw new PageError("consent_missing", "Tick the box to agree before you give the app more access.");
    Object.assign(patch, { consent_version: AI_CONSENT_VERSION, consented_at: new Date().toISOString() });
  }
  if (mode === "auto" && c.mode !== "auto" && body.auto_consent !== true) throw new PageError("auto_consent_missing", "Tick the box that says posts can go out without you checking them.");
  if (body.allow_chat_approval !== undefined) {
    if (typeof body.allow_chat_approval !== "boolean") throw new PageError("bad_request", "That request could not be read. Reload the page and try again.");
    if (body.allow_chat_approval && !(await chatApprovalPossible(c))) {
      throw new PageError("chat_approval_not_possible", "Approving in the chat works only in Claude and ChatGPT, not in apps that run on your own computer.", 409);
    }
    if (body.allow_chat_approval !== c.allow_chat_approval) { patch.allow_chat_approval = body.allow_chat_approval; changed.push(`approving in the chat ${body.allow_chat_approval ? "on" : "off"}`); }
  }
  if (changed.length === 0) return viewOf(c, web);

  const { data, error } = await supabaseAdmin.from("oauth_connections").update(patch).eq("id", id).eq("user_id", web.userId).eq("team_id", web.teamId).is("revoked_at", null).select(CONNECTION_COLUMNS).maybeSingle<ConnectionRow>();
  if (error) throw dbFailure("connection update", error);
  if (!data) throw NOT_FOUND();
  const target = { type: "oauth_connection" as const, id };
  const about = { clientId: c.client_id, connectionId: id };
  if (patch.consent_version) await audit({ ...auditEntryFor(web, "ai_consent", "ok", target, `text version ${AI_CONSENT_VERSION}, ${c.client_name}`), ...about });
  await audit({ ...auditEntryFor(web, "connection_updated", "ok", target, `${c.client_name}: ${changed.join(", ")}`), ...about });
  if (patch.consent_version || patch.allow_chat_approval === true) {
    // More access than before: the same notice as for a new connection. A name that can't be read only leaves a gap in it.
    const { data: team } = await supabaseAdmin.from("teams").select("name").eq("id", web.teamId).maybeSingle<{ name: string | null }>();
    const names = (await accountChoices(web).catch(() => [])).filter((a) => ids.includes(a.id)).map((a) => a.display_name);
    await tellAboutConnection({ userId: web.userId, appName: c.client_name, workspace: team?.name || "My Team", access: mode, accounts: names, changed: true, chatApproval: data.allow_chat_approval });
  }
  return viewOf(data, web);
}

/** A person can disconnect their own, in any workspace; owners and admins anyone's in theirs. Works even when AI & API is off. */
export async function disconnect(web: WebActor, id: string): Promise<{ id: string }> {
  const c = await find(id);
  const mine = c?.user_id === web.userId;
  if (!c || !(mine || (isAdmin(web) && c.team_id === web.teamId))) throw NOT_FOUND();
  await revokeOne(c, mine ? "user" : "admin", web);
  return { id };
}

/** Every connection of this person, in every workspace. Called after a password reset. */
export async function disconnectAll(web: WebActor, body: Record<string, unknown>): Promise<{ disconnected: number }> {
  return { disconnected: await revokeAllOf(web.userId, body.reason === "password_reset" ? "password_reset" : "user", web) };
}
