// Settings → AI & API → Connected apps: change what one app may do, or disconnect it.
import { pageRoute } from "@/lib/oauth/http";
import { disconnect, updateConnection } from "@/lib/oauth/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = pageRoute<{ id: string }>(({ web, params, body }) => updateConnection(web, params.id, body));
export const DELETE = pageRoute<{ id: string }>(({ web, params }) => disconnect(web, params.id));
