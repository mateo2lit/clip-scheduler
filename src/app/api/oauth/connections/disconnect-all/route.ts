// Disconnects every AI app of the signed-in person. The reset-password page calls it.
import { pageRoute } from "@/lib/oauth/http";
import { disconnectAll } from "@/lib/oauth/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = pageRoute(({ web, body }) => disconnectAll(web, body));
