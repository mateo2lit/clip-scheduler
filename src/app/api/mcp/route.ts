// src/app/api/mcp/route.ts — the Clip Dash MCP server (stateless Streamable HTTP).
import { checkMcpDoor, checkOrigin, mcpEndpointEnabled, MCP_MAX_BODY_BYTES } from "@/lib/mcp/auth";
import { handleMcpPost } from "@/lib/mcp/adapter";
import { jsonRpcErrorResponse } from "@/lib/mcp/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const notFound = () => jsonRpcErrorResponse(404, -32601, "Not found");
const tooLarge = () => jsonRpcErrorResponse(413, -32600, "Request body too large");

/**
 * The body's bytes, read until MCP_MAX_BODY_BYTES and no further (null when it is longer). Holds for
 * a body sent without Content-Length (chunked), which the header check alone cannot see.
 */
async function readBodyCapped(req: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MCP_MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    body.set(c, at);
    at += c.byteLength;
  }
  return body;
}

/** True for a JSON array (a JSON-RPC batch). Anything that does not parse is left to the library (-32700). */
function isBatch(body: Uint8Array): boolean {
  try {
    return Array.isArray(JSON.parse(new TextDecoder().decode(body)));
  } catch {
    return false;
  }
}

export async function POST(req: Request): Promise<Response> {
  if (!mcpEndpointEnabled()) return notFound();
  const origin = checkOrigin(req);
  if (origin) return origin;
  if (Number(req.headers.get("content-length") ?? "0") > MCP_MAX_BODY_BYTES) return tooLarge();
  const door = await checkMcpDoor(req);
  if (!door.ok) return door.response;
  const body = await readBodyCapped(req);
  if (body === null) return tooLarge();
  if (isBatch(body)) return jsonRpcErrorResponse(400, -32600, "Batch requests are not supported. Send one request at a time.");
  // The library gets the same method, URL and headers with the bytes already read; the length
  // headers describe the old stream, so they are dropped (the new Request sets its own).
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  headers.delete("transfer-encoding");
  return handleMcpPost(new Request(req.url, { method: req.method, headers, body }), door.getActor);
}

async function methodNotAllowed(): Promise<Response> {
  if (!mcpEndpointEnabled()) return notFound();
  return jsonRpcErrorResponse(405, -32000, "Method not allowed: this MCP server is stateless and accepts POST only", undefined, { Allow: "POST" });
}
export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
