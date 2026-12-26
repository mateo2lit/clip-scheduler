import { detectBlueskyFacets, refreshBlueskySession, resolveBlueskyPdsServiceUrl } from "@/lib/blueskyUpload";
import { countBlueskyGraphemes } from "@/lib/blueskyUtils";
import type { TokenRefresher } from "@/lib/freshAccountToken";

export const BLUESKY_REPLY_LIMIT = 300;

/** An error whose message is written for the customer. */
export class BlueskyReplyError extends Error {}

type PostRef = { uri: string; cid: string };

/** Milliseconds until a Bluesky access token expires, or 0 when that can't be read. */
function msLeft(jwt: string | null | undefined): number {
  try {
    const part = jwt!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { exp } = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "=")));
    return typeof exp === "number" ? exp * 1000 - Date.now() : 0;
  } catch {
    return 0;
  }
}

/** For freshAccountToken: keeps the stored session while it is valid and renews it otherwise. */
export function blueskySessionRefresher(did: string): TokenRefresher {
  return async ({ refreshToken, accessToken }) => {
    if (accessToken && msLeft(accessToken) > 60_000) return { accessToken, refreshToken };
    const session = await refreshBlueskySession(await resolveBlueskyPdsServiceUrl(did), refreshToken);
    return { accessToken: session.accessJwt, refreshToken: session.refreshJwt };
  };
}

/**
 * The thread position of a reply to `uri`. Bluesky needs the comment itself (parent) and the
 * post that started the thread (root), each with its current cid.
 */
export async function blueskyReplyRefs(uri: string): Promise<{ root: PostRef; parent: PostRef }> {
  const res = await fetch(
    `https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent(uri)}`
  );
  if (!res.ok) throw new Error(`Bluesky comment lookup failed: ${res.status}`);
  const post = (await res.json()).posts?.[0];
  if (!post?.uri || !post?.cid) {
    throw new BlueskyReplyError("This comment is no longer on Bluesky, so it can't be replied to.");
  }
  const parent = { uri: post.uri, cid: post.cid };
  const root = post.record?.reply?.root;
  return { parent, root: root?.uri && root?.cid ? { uri: root.uri, cid: root.cid } : parent };
}

/** Publishes `text` as a reply to the Bluesky comment `commentUri`. */
export async function replyOnBluesky(args: {
  did: string;
  accessJwt: string;
  commentUri: string;
  text: string;
}): Promise<{ uri: string }> {
  const { did, accessJwt, commentUri, text } = args;
  if (!/^at:\/\/[^/]+\/app\.bsky\.feed\.post\/[^/]+$/.test(commentUri)) {
    throw new BlueskyReplyError("This comment can't be replied to.");
  }
  if (countBlueskyGraphemes(text) > BLUESKY_REPLY_LIMIT) {
    throw new BlueskyReplyError(`Bluesky replies can be at most ${BLUESKY_REPLY_LIMIT} characters.`);
  }

  const [reply, serviceUrl] = await Promise.all([blueskyReplyRefs(commentUri), resolveBlueskyPdsServiceUrl(did)]);
  const facets = detectBlueskyFacets(text);
  const res = await fetch(`${serviceUrl}/xrpc/com.atproto.repo.createRecord`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessJwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      repo: did,
      collection: "app.bsky.feed.post",
      record: {
        $type: "app.bsky.feed.post",
        text,
        createdAt: new Date().toISOString(),
        reply,
        ...(facets.length > 0 ? { facets } : {}),
      },
    }),
  });
  if (!res.ok) throw new Error(`Bluesky reply failed: ${res.status} ${await res.text()}`);
  return { uri: (await res.json()).uri };
}
