// src/lib/mcp/adapter.ts — binds TOOLS + callTool to mcp-handler 2.x. The only file that imports an MCP package.
// Library facts this relies on (Task 0 spike, mcp-handler 2.5.0 + @modelcontextprotocol/server 2.5.0):
// a fresh McpServer per request (stateless, no session id); the library answers unknown tools,
// null/array arguments and unsupported protocol versions itself; a handler that throws would leak
// its message, so callTool never throws for a registered tool; a success result is checked against
// outputSchema again by the library.
import { createMcpHandler } from "mcp-handler";
import type { Actor } from "@/lib/auth/actor";
import { SCOPE, signInEnabled } from "@/lib/oauth/config";
import { resolveMcpActor } from "./auth";
import { connectionToolError } from "./connectionErrors";
import { toolError } from "./errors";
import { callTool, listTools, SERVER_INFO, SERVER_INSTRUCTIONS, TOOLS, type ToolListing } from "./server";
import type { AnyMcpTool, ToolCallResult } from "./types";

const ERROR_STRUCTURED = true;    // Task 0 S6 (keep in step with scripts/mcpFixtures.mjs)
const SHAPE_ERRORS_OWNED = true;  // Task 0 S7 (keep in step with scripts/mcpFixtures.mjs)
const LIST_CACHE = { ttlMs: 3_600_000, cacheScope: "private" } as const;

// tools/list's JSON Schemas, built on first use rather than at module load.
let listings: Map<string, ToolListing> | null = null;
function listingFor(tool: AnyMcpTool): ToolListing {
  listings ??= new Map(listTools(TOOLS).map((l) => [l.name, l]));
  return listings.get(tool.name)!;
}

function libraryInput(tool: AnyMcpTool) {
  if (!SHAPE_ERRORS_OWNED) return tool.input;
  // Passthrough Standard Schema: the dispatcher validates (Phase 1a wording); tools/list shows the real JSON Schema.
  return { "~standard": { version: 1, vendor: "clipdash", validate: (value: unknown) => ({ value }),
    jsonSchema: { input: () => listingFor(tool).inputSchema, output: () => listingFor(tool).inputSchema } } } as const;
}
function toLibraryResult(r: ToolCallResult) {
  return r.isError && !ERROR_STRUCTURED ? { isError: true, content: r.content } : r;
}

/** ChatGPT asks each tool to say how it is reached; only while signing in is possible. */
const signInMeta = () => (signInEnabled() ? { _meta: { securitySchemes: [{ type: "oauth2", scopes: [SCOPE] }] } } : {});

/** `connected`: the actor of a signed-in AI app, from the door (checkMcpDoor). Without it the request carries an API key. */
export async function handleMcpPost(req: Request, connected?: () => Promise<Actor>): Promise<Response> {
  let actor: Promise<Actor> | null = null;
  const getActor = () => (actor ??= connected ? connected() : resolveMcpActor(req)); // resolved lazily, once, only for tools/call
  const handler = createMcpHandler((server) => {
    for (const tool of TOOLS) {
      server.registerTool(tool.name, {
        title: tool.title, description: tool.description, inputSchema: libraryInput(tool), outputSchema: tool.output,
        annotations: { title: tool.title, ...tool.annotations }, ...signInMeta(),
      }, async (args: unknown) => toLibraryResult(await callTool(TOOLS, tool.name, args, getActor, connected ? connectionToolError : toolError)));
    }
  }, {
    serverInfo: SERVER_INFO,
    instructions: SERVER_INSTRUCTIONS,
    capabilities: { tools: { listChanged: false } },
    cacheHints: { "tools/list": LIST_CACHE, "server/discover": LIST_CACHE },
  });
  return handler(req);
}
