// Where an AI app sends the person's browser to connect. See src/lib/oauth/authorize.ts.
import { siteUrl } from "@/lib/apiV1/urls";
import { authorize } from "@/lib/oauth/authorize";
import { signInEnabled } from "@/lib/oauth/config";
import { notFound } from "@/lib/oauth/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  if (!signInEnabled()) return notFound();
  try {
    return await authorize(req);
  } catch (err) {
    console.error("[oauth] authorize failed", err instanceof Error ? err.message : "");
    return new Response(null, { status: 303, headers: { Location: `${siteUrl()}/oauth/error?reason=server`, "Cache-Control": "no-store" } });
  }
}
