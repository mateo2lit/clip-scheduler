// Website (session) endpoints for one API key: edit it, revoke it. Revoking works even when API access is off.
import { sessionRoute } from "@/lib/apiV1/handler";
import { parseJson } from "@/lib/apiV1/parse";
import { UpdateApiKeyBody } from "@/lib/apiV1/schemas";
import { revokeApiKey, updateApiKey } from "@/lib/services/apiKeys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = sessionRoute<{ id: string }>(async ({ req, web, params }) => ({
  data: await updateApiKey(web, params.id, await parseJson(req, UpdateApiKeyBody)),
}));

export const DELETE = sessionRoute<{ id: string }>(async ({ web, params }) => ({ data: await revokeApiKey(web, params.id) }));
