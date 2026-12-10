// src/app/api/mcp/route.ts — the Clip Dash MCP server (stateless Streamable HTTP).
import { checkMcpDoor, checkOrigin, mcpEndpointEnabled, MCP_MAX_BODY_BYTES } from "@/lib/mcp/auth";
import { handleMcpPost } from "@/lib/mcp/adapter";
import { jsonRpcErrorResponse } from "@/lib/mcp/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const notFound = () => jsonRpcErrorResponse(404, -32601, "Not found");

export async function POST(req: Request): Promise<Response> {
  if (!mcpEndpointEnabled()) return notFound();
  const origin = checkOrigin(req);
  if (origin) return origin;
  if (Number(req.headers.get("content-length") ?? "0") > MCP_MAX_BODY_BYTES) {
    return jsonRpcErrorResponse(413, -32600, "Request body too large");
  }
  const door = await checkMcpDoor(req);
  if (!door.ok) return door.response;
  return handleMcpPost(req);
}

async function methodNotAllowed(): Promise<Response> {
  if (!mcpEndpointEnabled()) return notFound();
  return jsonRpcErrorResponse(405, -32000, "Method not allowed: this MCP server is stateless and accepts POST only", undefined, { Allow: "POST" });
}
export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
