import { apiRoute } from "@/lib/apiV1/handler";
import { getPost } from "@/lib/services/posts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>({}, async ({ actor, params }) => ({ data: await getPost(actor, params.id) }));
