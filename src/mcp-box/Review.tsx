/** @jsxImportSource preact */
// Approving in the chat. Shown only when the server sent a one-use ticket with the posts, which it does
// for a person who switched this on. Everything here is what the server says it will publish, not what
// was typed in the box. The ticket lives in this component's props and nowhere else: never saved, never told.
import { useEffect, useRef, useState } from "preact/hooks";
import { formatLocalTime } from "@/lib/approvalForm";
import { PLATFORM_LABELS } from "@/lib/apiV1/schemas";
import type { ChatReview, ReviewPost } from "@/lib/services/chatApprovals";
import { isMobileDevice, youtubeNoticeButton, youtubeUploadNotice } from "@/lib/youtubeNotice";
import { PlatformIcon } from "./parts";

/** The button comes up where the last one was: a double click there must not approve. */
const SETTLE_MS = 1_500;

export function Review({ review, timeZone, locale, busy, onApprove, onSite, onOpen }: {
  review: ChatReview; timeZone: string; locale?: string; busy: boolean; onApprove: () => void; onSite: () => void; onOpen: (url: string) => void;
}) {
  const [settled, setSettled] = useState(false);
  const top = useRef<HTMLUListElement>(null);
  useEffect(() => {
    top.current?.focus({ preventScroll: true });
    const t = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(t);
  }, []);
  const here = review.posts.filter((p) => p.finish_on_site === null);
  const rest = review.posts.length - here.length;
  const label = here.length === 1 ? "Approve this post" : `Approve ${here.length} posts`;
  return (
    <div class="stack">
      <p class="small">This is exactly what will be posted. Check it, then approve.</p>
      <ul class="lines" ref={top} tabIndex={-1} aria-label="Posts to approve">
        {review.posts.map((p) => <li key={p.post_id}><Post post={p} hold={review.hold_minutes} timeZone={timeZone} locale={locale} /></li>)}
      </ul>
      <div class="tight">
        <div class="actions">
          <button type="button" class="button" onClick={onApprove} disabled={busy || !settled} aria-busy={busy}>{busy ? "Approving…" : label}</button>
          <button type="button" class="plain" onClick={onSite} disabled={busy}>Approve on Clip Dash</button>
        </div>
        {here.some((p) => p.platform === "youtube") && <YouTubeNotice label={label} onOpen={onOpen} />}
        <p class="small soft">
          Nothing goes out in the first {review.hold_minutes} minutes, and we email you a link to stop {here.length === 1 ? "it" : "them"}.
          {rest > 0 && ` ${rest === 1 ? "1 post stays" : `${rest} posts stay`} waiting for you on Clip Dash.`}
        </p>
      </div>
    </div>
  );
}

function Post({ post: p, hold, timeZone, locale }: { post: ReviewPost; hold: number; timeZone: string; locale?: string }) {
  const later = !!p.scheduled_for && Date.parse(p.scheduled_for) > Date.now() + hold * 60_000;
  return (
    <div class="line review">
      <PlatformIcon platform={p.platform} />
      <div class="grow tight">
        <p class="wrap"><span style={{ fontWeight: 600 }}>{PLATFORM_LABELS[p.platform]}</span> <span class="small soft">{p.account}</span></p>
        {p.finish_on_site && <p class="small warn">{p.finish_on_site}</p>}
        {/* Not approved here, so its text and settings are for the approval page to show. */}
        {!p.finish_on_site && <Details post={p} goesOut={later ? formatLocalTime(p.scheduled_for, { timeZone, locale }) : null} hold={hold} />}
      </div>
    </div>
  );
}

function Details({ post: p, goesOut, hold }: { post: ReviewPost; goesOut: string | null; hold: number }) {
  return (
    <>
      {p.title && <p class="wrap" style={{ fontWeight: 600 }}>{p.title}</p>}
      {p.caption ? <p class="wrap text">{p.caption}</p> : !p.title && <p class="small soft">No text</p>}
      <dl class="small">
        <div><dt>Goes out</dt><dd>{goesOut ?? `${hold} minutes after you approve`}</dd></div>
        {p.settings.map((s) => <div key={s.label}><dt>{s.label}</dt><dd class="wrap">{s.value}</dd></div>)}
      </dl>
    </>
  );
}

/** YouTube's own words, beside the button that sends a video there (src/lib/youtubeNotice.ts). */
function YouTubeNotice({ label, onOpen }: { label: string; onOpen: (url: string) => void }) {
  const { before, url, after } = youtubeUploadNotice(isMobileDevice(navigator.userAgent));
  return (
    <p class="small soft">
      {before}<button type="button" class="link wrap" style={{ display: "inline", width: "auto", minHeight: 0, padding: 0 }} onClick={() => onOpen(url)}>{url}</button>{after} {youtubeNoticeButton(label)}
    </p>
  );
}
