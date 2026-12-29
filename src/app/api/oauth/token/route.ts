// Codes and refresh tokens for new tokens. POST only, no cookies, no other site's scripts (no CORS).
import { signInEnabled } from "@/lib/oauth/config";
import { notFound, oauthError } from "@/lib/oauth/http";
import { tokenRoute } from "@/lib/oauth/tokenRoute";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (!signInEnabled()) return notFound();
  try {
    return await tokenRoute(req);
  } catch (err) {
    console.error("[oauth] token route failed", err instanceof Error ? err.message : "");
    return oauthError("server_error", "Something went wrong. Try again.", 500);
  }
}
