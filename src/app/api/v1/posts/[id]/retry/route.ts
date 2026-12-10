import { apiRoute } from "@/lib/apiV1/handler";
import { retryPost } from "@/lib/services/posts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = apiRoute<{ id: string }>({ write: true }, async ({ actor, params }) => ({ data: await retryPost(actor, params.id) }));
