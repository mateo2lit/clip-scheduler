// Settings → AI & API → Connected apps: the list.
import { pageRoute } from "@/lib/oauth/http";
import { listConnections } from "@/lib/oauth/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = pageRoute(({ web }) => listConnections(web));
