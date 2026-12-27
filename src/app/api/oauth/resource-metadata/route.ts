// /.well-known/oauth-protected-resource and .../api/mcp (rewritten here by next.config.js; RFC 9728).
import { signInEnabled } from "@/lib/oauth/config";
import { notFound } from "@/lib/oauth/http";
import { resourceMetadata } from "@/lib/oauth/metadata";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  if (!signInEnabled()) return notFound();
  return Response.json(resourceMetadata(), { headers: { "Cache-Control": "public, max-age=300" } });
}
