import { apiRoute, methodNotAllowed } from "@/lib/apiV1/handler";
import { parseJson, parseQuery } from "@/lib/apiV1/parse";
import { CreatePostBody, ListPostsQuery } from "@/lib/apiV1/schemas";
import { createPost, listPosts } from "@/lib/services/posts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute({}, async ({ req, actor }) => ({ data: await listPosts(actor, parseQuery(req, ListPostsQuery)) }));

// Idempotency-Key is optional; when sent it is trimmed and must be 1-255 characters (else validation_failed).
export const POST = apiRoute({ write: true }, async ({ req, actor }) => {
  const header = req.headers.get("idempotency-key");
  const { group, replayed } = await createPost(actor, await parseJson(req, CreatePostBody), {
    idempotencyKey: header === null ? null : header.trim(),
  });
  return { data: group, status: 201, headers: replayed ? { "Idempotent-Replayed": "true" } : undefined };
});

// Every other method: 405 method_not_allowed.
const notAllowed = methodNotAllowed(["GET", "POST"]);
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
