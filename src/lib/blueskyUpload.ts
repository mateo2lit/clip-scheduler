import { supabaseAdmin } from "./supabaseAdmin";
import { detectVideoContainer, remuxToMp4 } from "./videoRemux";
import { shortenForBluesky } from "./blueskyCaption";
import { blueskySelfLabels, blueskyThreadgateAllow, type BlueskyReplyGate } from "./postOptions";

const BSKY_SERVICE = "https://bsky.social";

function hasExpiredTokenSignal(status: number, text: string) {
  const body = String(text || "");
  if (isRevokedTokenError(body)) return false; // revoked ≠ expired; don't retry
  return status === 401 || /ExpiredToken/i.test(body) || /token has expired/i.test(body);
}

function isRevokedTokenError(text: string) {
  return /token has been revoked/i.test(text) || /TokenRevoked/i.test(text);
}

type SessionState = {
  accessJwt: string;
  refreshJwt: string;
};

/**
 * Called with the new pair right after each renewal. Bluesky soon stops accepting the old one, so
 * the pair has to be saved then, whatever happens to the post afterwards. Must not throw.
 */
type OnSession = (session: { accessJwt: string; refreshJwt: string }) => Promise<void>;

/** Longest wait for an answer that only tells how an upload is doing. No answer: the next run asks again. */
const STATUS_TIMEOUT_MS = 15_000;

/** Longest wait for a renewal: longer, because its answer carries a login that exists nowhere else. */
const REFRESH_TIMEOUT_MS = 20_000;

export async function refreshBlueskySession(serviceUrl: string, refreshJwt: string): Promise<{
  did: string;
  handle: string;
  accessJwt: string;
  refreshJwt: string;
}> {
  return refreshSession(serviceUrl, refreshJwt);
}

export { resolvePdsServiceUrl as resolveBlueskyPdsServiceUrl };

async function refreshSession(serviceUrl: string, refreshJwt: string): Promise<{
  did: string;
  handle: string;
  accessJwt: string;
  refreshJwt: string;
}> {
  const signal = AbortSignal.timeout(REFRESH_TIMEOUT_MS);
  // Worded so it reads neither as "log in again" nor as "the post may have gone out".
  const noAnswer = (e: any): never => {
    throw signal.aborted ? new Error("Bluesky token refresh failed: no answer within 20 seconds") : e;
  };
  const res = await fetch(`${serviceUrl}/xrpc/com.atproto.server.refreshSession`, {
    method: "POST",
    headers: { Authorization: `Bearer ${refreshJwt}` },
    signal,
  }).catch(noAnswer);

  if (!res.ok) {
    const text = await res.text().catch(noAnswer);
    throw new Error(`Bluesky token refresh failed: ${res.status} ${text}`);
  }

  const data = await res.json().catch(noAnswer);
  if (data.error) throw new Error(`Bluesky token refresh error: ${data.message || data.error}`);

  return { did: data.did, handle: data.handle, accessJwt: data.accessJwt, refreshJwt: data.refreshJwt };
}

function parsePdsFromDidDoc(doc: any): string | null {
  const services = Array.isArray(doc?.service) ? doc.service : [];
  for (const svc of services) {
    const type = String(svc?.type || "");
    const id = String(svc?.id || "");
    const endpoint = String(svc?.serviceEndpoint || "").trim();
    if (!endpoint) continue;
    if (type === "AtprotoPersonalDataServer" || id.includes("atproto_pds")) {
      return endpoint.replace(/\/+$/, "");
    }
  }
  return null;
}

async function resolvePdsServiceUrl(did: string): Promise<string> {
  try {
    if (did.startsWith("did:plc:")) {
      const res = await fetch(`https://plc.directory/${encodeURIComponent(did)}`, { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) });
      if (res.ok) {
        const doc = await res.json();
        const parsed = parsePdsFromDidDoc(doc);
        if (parsed) return parsed;
      }
    }

    if (did.startsWith("did:web:")) {
      const webId = did.slice("did:web:".length).replace(/:/g, "/");
      const didJsonUrl = `https://${webId}/.well-known/did.json`;
      const res = await fetch(didJsonUrl, { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) });
      if (res.ok) {
        const doc = await res.json();
        const parsed = parsePdsFromDidDoc(doc);
        if (parsed) return parsed;
      }
    }
  } catch {
    // Fallback below.
  }

  return BSKY_SERVICE;
}

async function getSession(handle: string, appPassword: string): Promise<{
  did: string;
  handle: string;
  accessJwt: string;
  refreshJwt: string;
}> {
  const res = await fetch(`${BSKY_SERVICE}/xrpc/com.atproto.server.createSession`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: handle, password: appPassword }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Bluesky login failed: ${res.status} ${text}`);
  }

  const data = await res.json();
  if (data.error) throw new Error(`Bluesky login error: ${data.message || data.error}`);

  return { did: data.did, handle: data.handle, accessJwt: data.accessJwt, refreshJwt: data.refreshJwt };
}

export { getSession as blueskyLogin };

// ── Shared facet detection (used by both video and text posts) ────────────────

type BlueskyFacet = {
  index: { byteStart: number; byteEnd: number };
  features: Array<{ $type: string; [key: string]: unknown }>;
};

/**
 * Detect URLs and hashtags in text and return AT Protocol facets.
 * Byte offsets are computed from UTF-8 encoding (required by AT Protocol).
 */
export function detectBlueskyFacets(text: string): BlueskyFacet[] {
  const facets: BlueskyFacet[] = [];
  const encoder = new TextEncoder();

  // URLs
  const urlRegex = /https?:\/\/[^\s\])"'>]+/g;
  let match: RegExpExecArray | null;
  const urlRanges: Array<[number, number]> = [];
  while ((match = urlRegex.exec(text)) !== null) {
    // A full stop or comma after a link belongs to the sentence, not the link.
    const url = match[0].replace(/[.,;:!?\u2026]+$/, "");
    const pre = encoder.encode(text.slice(0, match.index));
    const body = encoder.encode(url);
    urlRanges.push([match.index, match.index + url.length]);
    facets.push({
      index: { byteStart: pre.length, byteEnd: pre.length + body.length },
      features: [{ $type: "app.bsky.richtext.facet#link", uri: url }],
    });
  }

  // Hashtags
  const tagRegex = /#([a-zA-Z][a-zA-Z0-9_]*)/g;
  while ((match = tagRegex.exec(text)) !== null) {
    // The # inside a link is part of the link; facets may not overlap.
    const at = match.index;
    if (urlRanges.some(([from, to]) => at >= from && at < to)) continue;
    const pre = encoder.encode(text.slice(0, match.index));
    const body = encoder.encode(match[0]);
    facets.push({
      index: { byteStart: pre.length, byteEnd: pre.length + body.length },
      features: [{ $type: "app.bsky.richtext.facet#tag", tag: match[1] }],
    });
  }

  return facets;
}

export { countBlueskyGraphemes } from "./blueskyUtils";

/** Refreshes the session up front and returns a caller that retries once more on an expired token. */
async function openSession(serviceUrl: string, accessJwt: string, refreshJwt: string, onSession?: OnSession) {
  const session: SessionState = { accessJwt, refreshJwt };
  const renew = async () => {
    const refreshed = await refreshSession(serviceUrl, session.refreshJwt);
    session.accessJwt = refreshed.accessJwt;
    session.refreshJwt = refreshed.refreshJwt;
    await onSession?.({ accessJwt: session.accessJwt, refreshJwt: session.refreshJwt });
  };

  // Always refresh first so scheduled posts don't depend on a short-lived access token.
  try {
    await renew();
  } catch (e: any) {
    if (isRevokedTokenError(e.message || "")) {
      throw new Error("Bluesky session has been revoked — please reconnect your Bluesky account.");
    }
    // Other refresh failures: try with the stored access token once below.
  }

  async function callWithRefresh(
    requestFactory: (jwt: string) => Promise<Response>,
    failurePrefix: string
  ): Promise<Response> {
    let refreshAttempts = 0;
    let res = await requestFactory(session.accessJwt);

    while (!res.ok) {
      const text = await res.text();
      if (!hasExpiredTokenSignal(res.status, text)) {
        throw new Error(`${failurePrefix}: ${res.status} ${text}`);
      }

      if (refreshAttempts >= 2) {
        throw new Error(`${failurePrefix}: ${res.status} ${text}`);
      }

      try {
        await renew();
      } catch (e: any) {
        if (isRevokedTokenError(e.message || "")) {
          throw new Error("Bluesky session has been revoked — please reconnect your Bluesky account.");
        }
        throw e;
      }
      refreshAttempts += 1;

      res = await requestFactory(session.accessJwt);
    }

    return res;
  }

  return { session, callWithRefresh };
}

// ── Small video posts (direct to the PDS) ─────────────────────────────────────

/**
 * A PDS's own uploadBlob takes blobs up to 50 MB. Videos at or under this size keep
 * the direct, single-run path; larger ones go through the video service below, which
 * also needs a verified email and has a daily cap, so it isn't used when not needed.
 */
export const BLUESKY_DIRECT_UPLOAD_MAX_BYTES = 50 * 1000 * 1000;

type UploadToBlueskyArgs = {
  did: string;
  handle: string;
  accessJwt: string;
  refreshJwt: string;
  bucket: string;
  storagePath: string;
  caption: string;
  /** Optional post language, alt text, reply control, content warnings and quote control, from postOptions.ts. */
  langs?: string[];
  alt?: string;
  replyGate?: BlueskyReplyGate;
  labels?: string[];
  disableQuotes?: true;
  /** Called right before the request that publishes; until then nothing can be public. */
  onPublish?: () => void;
  onSession?: OnSession;
};

export async function uploadToBluesky(args: UploadToBlueskyArgs): Promise<{
  uri: string;
  cid: string;
  accessJwt: string;
  refreshJwt: string;
}> {
  const { did, bucket, storagePath, caption, langs, alt, replyGate, labels, disableQuotes, onPublish } = args;
  const serviceUrl = await resolvePdsServiceUrl(did);
  const opened = await openSession(serviceUrl, args.accessJwt, args.refreshJwt, args.onSession);
  const { callWithRefresh } = opened;

  // Download video from Supabase Storage
  const { data: fileData, error: downloadErr } = await supabaseAdmin.storage
    .from(bucket)
    .download(storagePath);

  if (downloadErr || !fileData) {
    throw new Error(`Failed to download video from storage: ${downloadErr?.message || "unknown"}`);
  }

  let videoBuffer: Buffer = Buffer.from(await fileData.arrayBuffer());

  // Bluesky's lexicon validator requires embed.video.mimeType === "video/mp4",
  // and its blob server detects the actual container from file bytes (not the
  // Content-Type header). QuickTime-wrapped clips (common from Twitch / some
  // yt-dlp outputs) get stored as video/quicktime and the post-record fails
  // schema validation. Remux to a true MP4 container before upload.
  const container = detectVideoContainer(videoBuffer);
  if (container === "quicktime" || container === "unknown") {
    try {
      videoBuffer = await remuxToMp4(videoBuffer);
    } catch (e: any) {
      throw new Error(
        `Bluesky upload preparation failed: could not remux ${container} container to mp4 — ${e?.message || e}`
      );
    }
  }

  // A Uint8Array view over the same memory (no copy).
  // Node Buffers sit on a regular ArrayBuffer (never shared memory), so the cast is safe.
  const videoBytes = new Uint8Array(videoBuffer.buffer as ArrayBuffer, videoBuffer.byteOffset, videoBuffer.byteLength);
  const uploadBlob = (jwt: string) =>
    fetch(`${serviceUrl}/xrpc/com.atproto.repo.uploadBlob`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "video/mp4",
      },
      body: videoBytes,
    });
  const uploadRes = await callWithRefresh(uploadBlob, "Bluesky blob upload failed");

  const uploadData = await uploadRes.json();
  if (uploadData.error) throw new Error(`Bluesky upload error: ${uploadData.message || uploadData.error}`);

  // After remux the blob server should store as video/mp4. Use whatever the
  // server actually returned — atproto strictly enforces that the embed
  // reference matches the stored blob's mimeType.
  return createVideoPostRecord(serviceUrl, opened, { did, blob: uploadData.blob, caption, langs, alt, replyGate, labels, disableQuotes, onPublish });
}

// ── Large video posts (two phases, via Bluesky's video service) ───────────────
//
// A PDS's own uploadBlob caps blobs at 50 MB, so videos go through video.bsky.app,
// which takes up to 300 MB / 10 minutes, transcodes, and then writes the blob to
// the user's PDS itself. Processing can take minutes, so the worker starts the
// job on one run and publishes from a later run, like Instagram containers.

const BSKY_VIDEO_SERVICE = "https://video.bsky.app";

type BlueskyJobStatus = {
  jobId?: string;
  state?: string;
  blob?: unknown;
  error?: string;
  message?: string;
};

/** uploadVideo answers with a bare JobStatus; getJobStatus wraps it in { jobStatus }. */
function readJobStatus(body: any): BlueskyJobStatus {
  return (body?.jobStatus ?? body ?? {}) as BlueskyJobStatus;
}

type StartBlueskyVideoArgs = {
  did: string;
  accessJwt: string;
  refreshJwt: string;
  bucket: string;
  storagePath: string;
  onSession?: OnSession;
};

/** Phase 1: upload the video to Bluesky's video service and return its processing job ID. */
export async function startBlueskyVideoJob(args: StartBlueskyVideoArgs): Promise<{
  jobId: string;
  accessJwt: string;
  refreshJwt: string;
}> {
  const { did, bucket, storagePath } = args;
  const serviceUrl = await resolvePdsServiceUrl(did);
  const { session, callWithRefresh } = await openSession(serviceUrl, args.accessJwt, args.refreshJwt, args.onSession);

  // The video service writes the finished blob to the user's PDS, so it needs a
  // token addressed to that PDS for uploadBlob. 30 minutes covers a slow upload.
  const pdsDid = `did:web:${new URL(serviceUrl).hostname}`;
  const exp = Math.floor(Date.now() / 1000) + 30 * 60;
  const authRes = await callWithRefresh(
    (jwt) =>
      fetch(
        `${serviceUrl}/xrpc/com.atproto.server.getServiceAuth?aud=${encodeURIComponent(pdsDid)}` +
          `&lxm=com.atproto.repo.uploadBlob&exp=${exp}`,
        { headers: { Authorization: `Bearer ${jwt}` } }
      ),
    "Bluesky video authorization failed"
  );
  const { token: serviceToken } = await authRes.json();
  if (!serviceToken) throw new Error("Bluesky video authorization failed: no service token returned");

  // Stream the file from storage straight into the upload. Buffering a 200 MB video
  // (download + copies) peaks around 1 GB and gets the worker killed mid-upload, which
  // leaves no error behind; streaming stays at a few MB beyond the baseline.
  const { data: signed, error: signErr } = await supabaseAdmin.storage
    .from(bucket)
    .createSignedUrl(storagePath, 60 * 15);
  if (signErr || !signed?.signedUrl) {
    throw new Error(`Failed to read video from storage: ${signErr?.message || "no signed URL"}`);
  }
  const source = await fetch(signed.signedUrl);
  const contentLength = source.headers.get("content-length");
  if (!source.ok || !source.body || !contentLength) {
    throw new Error(`Failed to download video from storage: ${source.status}`);
  }

  // The video service transcodes everything to MP4 and detects the real container itself,
  // so QuickTime clips need no remux; the extension is enough to label them.
  const name = storagePath.split("/").pop() || "video.mp4";
  const contentType = /\.mov$/i.test(name) ? "video/quicktime" : "video/mp4";

  const uploadRes = await fetch(
    `${BSKY_VIDEO_SERVICE}/xrpc/app.bsky.video.uploadVideo?did=${encodeURIComponent(did)}&name=${encodeURIComponent(name)}`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${serviceToken}`, "Content-Type": contentType, "Content-Length": contentLength },
      body: source.body,
      // Required by Node's fetch for a streamed request body
      duplex: "half",
    } as RequestInit
  );

  const text = await uploadRes.text();
  let job: BlueskyJobStatus = {};
  try {
    job = readJobStatus(JSON.parse(text));
  } catch {
    // Not JSON; handled below.
  }

  // 409 means this exact video was already processed; its job ID still resolves to the blob.
  if ((uploadRes.ok || uploadRes.status === 409) && job.jobId) {
    return { jobId: job.jobId, accessJwt: session.accessJwt, refreshJwt: session.refreshJwt };
  }

  throw new Error(`Bluesky video upload failed: ${uploadRes.status} ${job.message || job.error || text}`);
}

/** Phase 2a: check a video job. "done" carries the blob to embed in the post. */
export async function checkBlueskyVideoJob(jobId: string): Promise<
  { status: "processing" } | { status: "done"; blob: unknown } | { status: "failed"; error: string }
> {
  const res = await fetch(
    `${BSKY_VIDEO_SERVICE}/xrpc/app.bsky.video.getJobStatus?jobId=${encodeURIComponent(jobId)}`,
    { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) }
  );
  const text = await res.text();
  let job: BlueskyJobStatus = {};
  try {
    job = readJobStatus(JSON.parse(text));
  } catch {
    // Not JSON; handled below.
  }

  // A 5xx or a rate limit says nothing about the video; the next worker run checks again.
  if (res.status >= 500 || res.status === 429) return { status: "processing" };
  if (!res.ok) return { status: "failed", error: `Bluesky video check failed: ${res.status} ${job.message || job.error || text}` };

  if (job.state === "JOB_STATE_FAILED") {
    return { status: "failed", error: `Bluesky couldn't process the video: ${job.message || job.error || "unknown reason"}` };
  }
  if (job.blob) return { status: "done", blob: job.blob };
  return { status: "processing" };
}

type PublishBlueskyVideoArgs = {
  did: string;
  accessJwt: string;
  refreshJwt: string;
  blob: unknown;
  caption: string;
  /** Optional post language, alt text, reply control, content warnings and quote control, from postOptions.ts. */
  langs?: string[];
  alt?: string;
  replyGate?: BlueskyReplyGate;
  labels?: string[];
  disableQuotes?: true;
  /** Called right before the request that publishes; until then nothing can be public. */
  onPublish?: () => void;
  onSession?: OnSession;
};

/** Phase 2b: create the post that embeds a processed video blob. */
export async function publishBlueskyVideoPost(args: PublishBlueskyVideoArgs): Promise<{
  uri: string;
  cid: string;
  accessJwt: string;
  refreshJwt: string;
}> {
  const serviceUrl = await resolvePdsServiceUrl(args.did);
  const opened = await openSession(serviceUrl, args.accessJwt, args.refreshJwt, args.onSession);
  return createVideoPostRecord(serviceUrl, opened, args);
}

/** Creates the video post (and its reply- and quote-control records) using an already-open session. */
async function createVideoPostRecord(
  serviceUrl: string,
  { session, callWithRefresh }: Awaited<ReturnType<typeof openSession>>,
  { did, blob, caption, langs, alt, replyGate, labels, disableQuotes, onPublish }: Omit<PublishBlueskyVideoArgs, "accessJwt" | "refreshJwt">
): Promise<{ uri: string; cid: string; accessJwt: string; refreshJwt: string }> {
  // Create post record with video embed
  const now = new Date().toISOString();
  // New posts are checked when they are scheduled; this keeps ones scheduled before that going out.
  const text = shortenForBluesky(caption);
  const facets = detectBlueskyFacets(text);
  const record: any = {
    $type: "app.bsky.feed.post",
    text,
    ...(facets.length > 0 ? { facets } : {}),
    createdAt: now,
    embed: {
      $type: "app.bsky.embed.video",
      video: blob,
      ...(alt ? { alt } : {}),
    },
    ...(langs && langs.length > 0 ? { langs } : {}),
    // Content warnings are part of the post itself, so they apply from the first second.
    ...(labels && labels.length > 0 ? { labels: blueskySelfLabels(labels) } : {}),
  };

  const createRecord = (jwt: string) =>
    fetch(`${serviceUrl}/xrpc/com.atproto.repo.createRecord`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        repo: did,
        collection: "app.bsky.feed.post",
        record,
      }),
    });
  onPublish?.();
  const createRes = await callWithRefresh(createRecord, "Bluesky post creation failed");

  const createData = await createRes.json();
  if (createData.error) throw new Error(`Bluesky post error: ${createData.message || createData.error}`);

  // Reply control is a separate threadgate record whose rkey matches the post's.
  // The post is already live, so a failure here is logged rather than thrown.
  if (replyGate) {
    try {
      const rkey = String(createData.uri).split("/").pop();
      const createGate = (jwt: string) =>
        fetch(`${serviceUrl}/xrpc/com.atproto.repo.createRecord`, {
          method: "POST",
          headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            repo: did,
            collection: "app.bsky.feed.threadgate",
            rkey,
            record: {
              $type: "app.bsky.feed.threadgate",
              post: createData.uri,
              allow: blueskyThreadgateAllow(replyGate),
              createdAt: now,
            },
          }),
        });
      await callWithRefresh(createGate, "Bluesky reply settings failed");
    } catch (e: any) {
      console.error("[Bluesky] Posted, but setting who can reply failed:", e?.message);
    }
  }

  // Quote control is a postgate record, also keyed by the post's rkey. Same failure handling.
  if (disableQuotes) {
    try {
      const rkey = String(createData.uri).split("/").pop();
      const createPostgate = (jwt: string) =>
        fetch(`${serviceUrl}/xrpc/com.atproto.repo.createRecord`, {
          method: "POST",
          headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            repo: did,
            collection: "app.bsky.feed.postgate",
            rkey,
            record: {
              $type: "app.bsky.feed.postgate",
              post: createData.uri,
              embeddingRules: [{ $type: "app.bsky.feed.postgate#disableRule" }],
              createdAt: now,
            },
          }),
        });
      await callWithRefresh(createPostgate, "Bluesky quote settings failed");
    } catch (e: any) {
      console.error("[Bluesky] Posted, but turning off quote posts failed:", e?.message);
    }
  }

  return {
    uri: createData.uri,
    cid: createData.cid,
    accessJwt: session.accessJwt,
    refreshJwt: session.refreshJwt,
  };
}

// ── Text-only post ────────────────────────────────────────────────────────────

/** Bluesky's own limit for the picture on a link card. */
const BLUESKY_THUMB_MAX_BYTES = 1_000_000;

type PostTextToBlueskyArgs = {
  did: string;
  accessJwt: string;
  refreshJwt: string;
  text: string; // max 300 grapheme clusters
  linkCard?: {
    uri: string;
    title: string;
    description: string;
    thumbUrl?: string; // optional OG image URL to upload as thumb blob
  };
  /** Called right before the request that publishes; until then nothing can be public. */
  onPublish?: () => void;
  onSession?: OnSession;
};

/**
 * Publish a text-only (or text + external link card) post to Bluesky.
 * Automatically detects URL/hashtag facets in the text.
 * No video upload required.
 */
export async function postTextToBluesky(args: PostTextToBlueskyArgs): Promise<{
  uri: string;
  cid: string;
  accessJwt: string;
  refreshJwt: string;
}> {
  const { did, linkCard } = args;
  const serviceUrl = await resolvePdsServiceUrl(did);
  const { session, callWithRefresh } = await openSession(serviceUrl, args.accessJwt, args.refreshJwt, args.onSession);

  // Optionally upload link card thumbnail blob
  let thumbBlob: any = undefined;
  if (linkCard?.thumbUrl) {
    try {
      // The address comes from the customer. Loaded here because only these posts need it.
      const { fetchPublicImage } = await import("./publicImage");
      const image = await fetchPublicImage(linkCard.thumbUrl, BLUESKY_THUMB_MAX_BYTES);
      if (image) {
        const uploadThumb = (jwt: string) =>
          fetch(`${serviceUrl}/xrpc/com.atproto.repo.uploadBlob`, {
            method: "POST",
            headers: { Authorization: `Bearer ${jwt}`, "Content-Type": image.contentType },
            body: image.bytes as BodyInit,
          });
        const thumbRes = await callWithRefresh(uploadThumb, "Bluesky thumb upload failed");
        const thumbData = await thumbRes.json();
        if (!thumbData.error) thumbBlob = thumbData.blob;
      }
    } catch {
      // Thumbnail is non-fatal — post without it
    }
  }

  const now = new Date().toISOString();
  const text = shortenForBluesky(args.text);
  const facets = detectBlueskyFacets(text);

  const record: any = {
    $type: "app.bsky.feed.post",
    text,
    createdAt: now,
    ...(facets.length > 0 ? { facets } : {}),
  };

  if (linkCard) {
    record.embed = {
      $type: "app.bsky.embed.external",
      external: {
        uri: linkCard.uri,
        title: linkCard.title || "",
        description: linkCard.description || "",
        ...(thumbBlob ? { thumb: thumbBlob } : {}),
      },
    };
  }

  const createRecord = (jwt: string) =>
    fetch(`${serviceUrl}/xrpc/com.atproto.repo.createRecord`, {
      method: "POST",
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: JSON.stringify({ repo: did, collection: "app.bsky.feed.post", record }),
    });

  args.onPublish?.();
  const createRes = await callWithRefresh(createRecord, "Bluesky text post creation failed");
  const createData = await createRes.json();
  if (createData.error) throw new Error(`Bluesky text post error: ${createData.message || createData.error}`);

  return {
    uri: createData.uri,
    cid: createData.cid,
    accessJwt: session.accessJwt,
    refreshJwt: session.refreshJwt,
  };
}
