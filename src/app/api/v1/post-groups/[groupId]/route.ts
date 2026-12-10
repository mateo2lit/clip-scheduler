import { apiRoute } from "@/lib/apiV1/handler";
import { getPostGroup } from "@/lib/services/posts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute<{ groupId: string }>({}, async ({ actor, params }) => ({ data: await getPostGroup(actor, params.groupId) }));
