// Website (session) endpoint: the API activity log, newest first.
// ?limit=1..100 (default 50); ?before=<next_cursor from the previous page>, passed back unchanged.
import { sessionRoute } from "@/lib/apiV1/handler";
import { listAudit } from "@/lib/services/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = sessionRoute(async ({ req, web }) => {
  const params = new URL(req.url).searchParams;
  const before = params.get("before") || undefined;
  const limit = params.get("limit") || undefined; // absent or empty = the default page size
  return { data: await listAudit(web, { before, limit: limit === undefined ? undefined : Number(limit) }) };
});
