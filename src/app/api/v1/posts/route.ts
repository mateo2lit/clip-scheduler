import { apiRoute } from "@/lib/apiV1/handler";
import { parseJson } from "@/lib/apiV1/parse";
import { CreatePostBody } from "@/lib/apiV1/schemas";
import { createPost } from "@/lib/services/posts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Idempotency-Key is optional; when sent it is trimmed and must be 1-255 characters (else validation_failed).
export const POST = apiRoute({ write: true }, async ({ req, actor }) => {
  const header = req.headers.get("idempotency-key");
  const { group, replayed } = await createPost(actor, await parseJson(req, CreatePostBody), {
    idempotencyKey: header === null ? null : header.trim(),
  });
  return { data: group, status: 201, headers: replayed ? { "Idempotent-Replayed": "true" } : undefined };
});
