// An AI app disconnects itself (RFC 7009).
import { signInEnabled } from "@/lib/oauth/config";
import { notFound, oauthError } from "@/lib/oauth/http";
import { revokeRoute } from "@/lib/oauth/tokenRoute";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (!signInEnabled()) return notFound();
  try {
    return await revokeRoute(req);
  } catch (err) {
    console.error("[oauth] revoke route failed", err instanceof Error ? err.message : "");
    return oauthError("server_error", "Something went wrong. Try again.", 503, { "Retry-After": "30" });
  }
}
