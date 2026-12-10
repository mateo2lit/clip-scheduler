// Website (session) endpoints for Settings → AI & API: list keys, create a key.
import { sessionRoute } from "@/lib/apiV1/handler";
import { parseJson } from "@/lib/apiV1/parse";
import { CreateApiKeyBody } from "@/lib/apiV1/schemas";
import { createApiKey, listApiKeys } from "@/lib/services/apiKeys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = sessionRoute(async ({ web }) => ({ data: await listApiKeys(web) }));

export const POST = sessionRoute(async ({ req, web }) => ({
  status: 201,
  data: await createApiKey(web, await parseJson(req, CreateApiKeyBody)),
}));
