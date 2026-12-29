// /.well-known/oauth-authorization-server (rewritten here by next.config.js; RFC 8414).
import { signInEnabled } from "@/lib/oauth/config";
import { notFound } from "@/lib/oauth/http";
import { serverMetadata } from "@/lib/oauth/metadata";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  if (!signInEnabled()) return notFound();
  return Response.json(serverMetadata(), { headers: { "Cache-Control": "public, max-age=300" } });
}
