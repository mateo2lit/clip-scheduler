import { apiRoute } from "@/lib/apiV1/handler";
import { parseJson } from "@/lib/apiV1/parse";
import { CreatePostBody } from "@/lib/apiV1/schemas";
import { validatePost } from "@/lib/services/posts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Never writes, so it is not counted as a write (read keys may call it).
export const POST = apiRoute({ write: false }, async ({ req, actor }) => ({
  data: await validatePost(actor, await parseJson(req, CreatePostBody)),
}));
