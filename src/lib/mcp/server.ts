// The MCP dispatcher: lists tools and runs one tool call the way Phase 1a's apiRoute runs a REST
// request (actor, rate limits, argument parsing), but answers with tool results instead of the REST
// envelope. Library-independent: the adapter binds it to the MCP library.
import { randomUUID } from "node:crypto";
import { actorKey, type Actor } from "@/lib/auth/actor";
import { rateLimit, enforce } from "@/lib/services/limits";
import { parseValue } from "@/lib/apiV1/parse";
import { ApiError } from "@/lib/apiV1/errors";
import { toolSuccess, jsonSchemaOf, jsonBytes, MCP_MAX_DATA_BYTES } from "./result";
import { toolError } from "./errors";
import type { AnyMcpTool, ToolAnnotations, ToolCallResult, ToolContext } from "./types";
import { getWorkspaceTool, listAccountsTool } from "./tools/workspace";
import { listUploadsTool, createUploadTool, completeUploadTool, getUploadTool } from "./tools/uploads";
import { listPostsTool, getPostTool, validatePostTool } from "./tools/postsRead";
import { createPostTool, updatePostTool, cancelPostTool, retryPostTool } from "./tools/postsWrite";
import { POST_BOX_TOOLS } from "./tools/postBox";
import { boxApproveTool } from "./tools/postBoxApprove";

export const SERVER_INFO: { name: "clipdash"; title: "Clip Dash"; version: "1.0.0-preview" } = {
  name: "clipdash",
  title: "Clip Dash",
  version: "1.0.0-preview",
};

export const SERVER_INSTRUCTIONS =
  "Clip Dash schedules and publishes videos to the social media accounts its user connected. A post starts from an upload: create_upload returns a signed URL and a browser link for the file, and complete_upload or get_upload confirms it. On most platforms a new post waits in pending_approval until the person who connected the account approves it at its approval_url; nothing is published before that. open_post_box shows the person a Clip Dash box with every option where the app can draw one; create_post does the same without a box.";

/** Every tool, in the fixed order tools/list shows them (the "Tool contract" table). */
export const TOOLS: readonly AnyMcpTool[] = [
  getWorkspaceTool,
  listAccountsTool,
  listUploadsTool,
  createUploadTool,
  completeUploadTool,
  getUploadTool,
  listPostsTool,
  getPostTool,
  validatePostTool,
  createPostTool,
  updatePostTool,
  cancelPostTool,
  retryPostTool,
  ...POST_BOX_TOOLS,
  boxApproveTool,
];

export type ToolListing = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  annotations: ToolAnnotations & { title: string };
  _meta?: Record<string, unknown>;
};

/** Thrown by callTool only, for a name not in the registry (the adapter answers it as a protocol error). */
export class UnknownToolError extends Error {
  readonly name = "UnknownToolError" as const;
  readonly tool: string;
  constructor(tool: string) {
    super(`Unknown tool: ${tool}`);
    this.tool = tool;
  }
}

export function listTools(registry: readonly AnyMcpTool[]): ToolListing[] {
  return registry.map((tool) => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: jsonSchemaOf(tool.input, "input", tool.fieldDocs),
    outputSchema: jsonSchemaOf(tool.output, "output"),
    annotations: { title: tool.title, ...tool.annotations },
    ...(tool.meta ? { _meta: tool.meta } : {}),
  }));
}

/**
 * One tool call: find the tool → resolve the actor → `all` rate limit (and `write` for write
 * tools) → parse the arguments with 1a's parser → run → check the output against the tool's
 * schema → success result. Every failure is returned as a tool error; only an unknown tool throws.
 */
export async function callTool(
  registry: readonly AnyMcpTool[],
  name: string,
  rawArgs: unknown,
  getActor: () => Promise<Actor>,
  ctx: ToolContext = { drawsBoxes: null },
  asError: typeof toolError = toolError, // connectionToolError for a signed-in AI app
): Promise<ToolCallResult> {
  const tool = registry.find((t) => t.name === name);
  if (!tool) throw new UnknownToolError(name);
  let actor: Actor | undefined;
  try {
    actor = await getActor();
    const key = actorKey(actor);
    enforce(await rateLimit(key, "all"), "all");
    if (tool.write) enforce(await rateLimit(key, "write"), "write");
    const args = parseValue(tool.input, rawArgs ?? {});
    const outcome = await tool.run(actor, args, ctx);
    const checked = tool.output.safeParse(outcome.data);
    if (!checked.success) {
      // Paths only: a value could be a caption or a token.
      const paths = checked.error.issues.map((i: { path: PropertyKey[] }) => i.path.map(String).join(".") || "(root)").join(", ");
      console.error("[mcp] output schema mismatch", tool.name, paths);
      return asError(new ApiError("internal_error", { request_id: actor.requestId }), actor.requestId);
    }
    // The data's share of the 64 KiB result, _meta included; the capped text always fits in the rest.
    if (jsonBytes(checked.data) + (outcome.meta ? jsonBytes(outcome.meta) : 0) > MCP_MAX_DATA_BYTES) {
      console.error("[mcp] result over budget", tool.name);
      return asError(new ApiError("internal_error", { request_id: actor.requestId }), actor.requestId);
    }
    return toolSuccess(checked.data as Record<string, unknown>, outcome.text, outcome.meta);
  } catch (err) {
    return asError(err, actor?.requestId ?? randomUUID());
  }
}
