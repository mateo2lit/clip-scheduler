// The drop page's first call: `Authorization: Drop <token>` (the token rides in the page URL's
// fragment and never appears in a URL sent to the server).
import { publicRoute } from "@/lib/apiV1/handler";
import { dropTokenFrom, openDropSession } from "@/lib/services/uploadTickets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = publicRoute(async ({ req, meta }) => ({ data: await openDropSession(dropTokenFrom(req), meta) }));
