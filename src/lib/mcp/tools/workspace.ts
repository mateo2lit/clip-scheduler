// get_workspace and list_accounts: Phase 1a's workspace and accounts, unchanged, plus a short text.
import { z } from "zod";
import { accountList, getWorkspace } from "@/lib/services/accounts";
import { ListAccountsResponse, WorkspaceSchema } from "@/lib/apiV1/responses";
import { PLATFORM_LABELS } from "@/lib/apiV1/schemas";
import { defineTool, type AnyMcpTool } from "../types";
import { count, gb, listText } from "../views";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const getWorkspaceTool = defineTool({
  name: "get_workspace",
  title: "Get workspace",
  description:
    "Returns the Clip Dash workspace this connection belongs to: the workspace name, the name, mode, allowed accounts and expiry of the API key or signed-in app, storage used, reserved and available, and its limits: requests and writes per minute, upload tickets per hour, posts per day, the largest upload, how long upload links last and how many days a post waits for approval.",
  annotations: READ_ONLY,
  write: false,
  input: z.strictObject({}),
  output: WorkspaceSchema,
  errors: [],
  run: async (actor) => {
    const ws = await getWorkspace(actor);
    const allowed = ws.key.allowed_account_ids;
    const reach = allowed === null ? "for every account its user connected" : `limited to ${count(allowed.length, "account")}`;
    const expiry = ws.key.expires_at ? `, expires ${ws.key.expires_at}` : "";
    const { used_bytes, reserved_bytes, limit_bytes } = ws.storage;
    return {
      data: ws,
      text:
        `Workspace "${ws.team.name}". ${actor.kind === "oauth" ? "Connected app" : "Key"} "${ws.key.name}" in ${ws.key.mode} mode, ${reach}${expiry}. ` +
        `Storage: ${gb(used_bytes)} GB used and ${gb(reserved_bytes)} GB reserved of ${gb(limit_bytes)} GB.`,
    };
  },
});

export const listAccountsTool = defineTool({
  name: "list_accounts",
  title: "List accounts",
  description:
    "Lists the social media accounts this connection can post to: each account's id, platform, display name, whether new posts wait for approval or publish automatically, whether the account needs reconnecting, and how many more posts it can take in the next 24 hours. unavailable_platforms names each connected platform that cannot be posted to here now, with the reason. Pinterest and LinkedIn accounts have a neutral name, such as Pinterest account 1, unless the person gave them a label on Clip Dash. Only accounts that this connection's own user connected are included.",
  annotations: READ_ONLY,
  write: false,
  input: z.strictObject({}),
  output: ListAccountsResponse,
  errors: [],
  run: async (actor) => {
    const data = await accountList(actor);
    const { accounts } = data;
    const off = data.unavailable_platforms.map((u) => `\n${u.reason}`).join("");
    if (accounts.length === 0) {
      return {
        data,
        text: `No accounts are available to this connection. Accounts are connected on the Clip Dash website, and only accounts its own user connected can be used.${off}`,
      };
    }
    const lines = accounts.map((a) =>
      `- ${PLATFORM_LABELS[a.platform]} · ${a.display_name}${a.label ? ` (${a.label})` : ""} · id ${a.id} · ` +
      `${a.publish_mode === "auto" ? "publishes without approval" : "waits for approval"} · ${a.posts_remaining_today} more posts in 24 h` +
      `${a.needs_reconnect ? " · needs reconnecting on the Clip Dash website" : ""}`,
    );
    // The reasons come first, so the text cap never drops them.
    return { data, text: listText(`${off.trimStart()}${off ? "\n" : ""}${count(accounts.length, "account")} available to this connection:`, lines, "accounts") };
  },
});

export const WORKSPACE_TOOLS: AnyMcpTool[] = [getWorkspaceTool, listAccountsTool];
