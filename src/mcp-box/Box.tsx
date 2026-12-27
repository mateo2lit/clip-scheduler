/** @jsxImportSource preact */
// The box's state: load, fill in, submit once, then show what became of the posts.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { formatLocalTime } from "@/lib/approvalForm";
import type { Issue } from "@/lib/apiV1/errors";
import { PLATFORM_LABELS, type Platform } from "@/lib/apiV1/schemas";
import { boxProblems, buildPost, chosenAccounts, initialForm, isDuplicate, serverProblems, type BoxAccount, type BoxContext, type BoxForm, type BoxProblem, type OffPlatform } from "@/lib/postBox/form";
import { knownZone, zoneName } from "@/lib/postBox/zone";
import type { ChatRefusal, ChatReview } from "@/lib/services/chatApprovals";
import { Compose, type Boards, type UploadWait, type Video } from "./Compose";
import type { Host, Start } from "./host";
import { Line, Logo, PlatformIcon, Toggle } from "./parts";
import { Review } from "./Review";

type BoxPost = { id: string; platform: Platform; account_id: string | null; state: "waiting" | "scheduled" | "posting" | "posted" | "failed" | "removed"; scheduled_for: string | null; post_url: string | null; error: string | null };
type BoxState = { state: "open" | "submitted" | "removed" | "expired"; approval_url: string | null; posts: BoxPost[] };
type Loaded = { boxId: string; accounts: BoxAccount[]; off: OffPlatform[]; videos: Video[]; names: Record<string, string>; boardsInBox: boolean; canSubmit: boolean; siteUrl: string; approveHere: boolean };

const APPROVE = "Review and approve";
const VIDEO_CHECK_MS = 5_000;
const VIDEO_CHECK_FOR_MS = 40 * 60_000;
/** The preview address lives 15 minutes; it is asked for again a little earlier. */
const PREVIEW_AGAIN_MS = 13 * 60_000;
/** How often the posts are looked at: often while the person is likely approving, then less. */
const statusDelay = (since: number) => (since < 2 * 60_000 ? 4_000 : since < 10 * 60_000 ? 15_000 : 60_000);
const STATUS_FOR_MS = 60 * 60_000;
const moving = (box: BoxState) => box.state === "submitted" && box.posts.some((p) => p.state !== "posted" && p.state !== "failed" && p.state !== "removed");
const soon = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function Box({ host, start, context }: { host: Host; start: Start; context: McpUiHostContext }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [box, setBox] = useState<BoxState | null>(null);
  const [form, setForm] = useState<BoxForm | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // An address the app would not open; the person can copy it.
  const [address, setAddress] = useState<string | null>(null);
  // What approving in the chat takes: only in memory, so a chat opened again goes through the website.
  const [review, setReview] = useState<ChatReview | null>(null);
  const locale = typeof context.locale === "string" ? context.locale : undefined;
  const timeZone = useMemo(() => knownZone(context.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone), [context.timeZone]);

  useEffect(() => {
    let gone = false;
    (async () => {
      setFailed(null);
      const r = await host.call("box_load", start.boxId ? { box_id: start.boxId } : {});
      if (gone) return;
      if (!r.ok) return setFailed(r.message);
      const d = r.data;
      const next: Loaded = {
        boxId: d.box_id, accounts: d.accounts ?? [], off: d.unavailable_platforms ?? [], videos: d.uploads ?? [], names: r.meta.account_names ?? {},
        boardsInBox: d.boards_in_box === true, canSubmit: d.can_submit !== false, siteUrl: d.site_url ?? "", approveHere: r.meta.approve_in_box === true,
      };
      const first = initialForm(start.draft, next.accounts, next.off, timeZone, Date.now());
      const kept = savedForm(host.saved(), next.boxId, first.form);
      setNotes(kept ? [] : first.notes);
      setForm(kept ?? first.form);
      setBox(d.box);
      setLoaded(next);
    })();
    return () => { gone = true; };
    // The time zone is only how the first form is read.
  }, [host, start, attempt]);

  if (failed) {
    return (
      <Frame>
        <p class="note bad" role="alert">{failed}</p>
        <div class="actions"><button type="button" class="plain" onClick={() => setAttempt(attempt + 1)}>Try again</button></div>
      </Frame>
    );
  }
  if (!loaded || !form || !box) return <Frame><p class="soft" role="status">Loading your accounts…</p></Frame>;
  if (box.state === "open") {
    return <Open host={host} context={context} loaded={loaded} setLoaded={setLoaded} form={form} setForm={setForm} notes={notes} timeZone={timeZone} locale={locale} onBox={setBox} onAddress={setAddress} onReview={setReview} />;
  }
  return <Outcome host={host} box={box} onBox={setBox} review={review} onReview={setReview} address={address} onAddress={setAddress} loaded={loaded} timeZone={timeZone} locale={locale} />;
}

export function Frame({ children, title = "New post" }: { children: preact.ComponentChildren; title?: string }) {
  return (
    <main class="box">
      <header class="head"><h1>{title}</h1><Logo /></header>
      {children}
    </main>
  );
}

/** The form the person left in this same box, when the chat app kept it. Boards are asked for again: they are not kept. */
function savedForm(saved: Record<string, unknown> | null, boxId: string, fresh: BoxForm): BoxForm | null {
  if (!saved || saved.v !== 1 || saved.box_id !== boxId || typeof saved.form !== "object" || saved.form === null) return null;
  const f = saved.form as Record<string, unknown>;
  const same = Object.entries(fresh).every(([k, v]) => k === "boards" || k === "uploadId" || (typeof f[k] === typeof v && Array.isArray(f[k]) === Array.isArray(v) && f[k] !== null));
  return same ? { ...fresh, ...(f as Partial<BoxForm>), boards: {} } : null;
}

// ---- Filling in ----

type OpenProps = {
  host: Host; context: McpUiHostContext; loaded: Loaded; setLoaded: (l: Loaded) => void; form: BoxForm; setForm: (f: BoxForm) => void;
  notes: string[]; timeZone: string; locale?: string; onBox: (b: BoxState) => void; onAddress: (url: string | null) => void;
  onReview: (r: ChatReview | null) => void;
};

function Open({ host, context, loaded, setLoaded, form, setForm, notes, timeZone, locale, onBox, onAddress, onReview }: OpenProps) {
  const [all, setAll] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const [refused, setRefused] = useState<{ problems: BoxProblem[]; duplicate: boolean; text: string | null } | null>(null);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const formRef = useRef(form);
  formRef.current = form;
  const set = useCallback((change: (f: BoxForm) => BoxForm) => {
    formRef.current = change(formRef.current);
    setForm(formRef.current);
    setRefused(null);
  }, [setForm]);

  const { video, preview, videoProblem, onPreviewError } = useVideo(host, form.uploadId, loaded.videos);
  const { upload, uploadError, startUpload, openAgain } = useUpload(host, (v) => {
    setLoaded({ ...loaded, videos: [v, ...loaded.videos.filter((x) => x.id !== v.id)] });
    set((f) => ({ ...f, uploadId: v.id }));
  });
  const boards = useBoards(host, loaded, form);

  const ctx: BoxContext = { accounts: loaded.accounts, video, videoProblem, timeZone, boardsInBox: loaded.boardsInBox };
  const problems = boxProblems(form, ctx, Date.now()).filter((p) => !(p.field === "board_id" && p.accountId && boards[p.accountId]?.state === "none"));

  // Kept by the chat app for when this chat is opened again. Never a board: its name came from Pinterest.
  useEffect(() => {
    const t = setTimeout(() => host.save({ v: 1, box_id: loaded.boxId, form: { ...form, boards: {} } }), 600);
    return () => clearTimeout(t);
  }, [form]);

  // The app's own way out of full screen closes "All options" too.
  const wasFull = useRef(false);
  useEffect(() => {
    const full = context.displayMode === "fullscreen";
    if (wasFull.current && !full) setAll(false);
    wasFull.current = full;
  }, [context.displayMode]);

  const showAll = async (platform?: Platform) => {
    if (!all) {
      if (host.canGoFull()) await host.mode("fullscreen");
      setAll(true);
    }
    if (!platform) return;
    // Going full screen changes the size of everything first.
    await soon(all ? 0 : 250);
    const card = document.getElementById(`options-${platform}`);
    card?.scrollIntoView({ block: "start" });
    card?.focus({ preventScroll: true });
  };
  const showLess = async () => {
    setAll(false);
    if (context.displayMode === "fullscreen") await host.mode("inline");
  };

  const submit = async () => {
    // One press at a time. The server makes sure of it too: this box makes its posts once.
    if (busy.current) return;
    setShowProblems(true);
    if (problems.length > 0) {
      const needy = problems.find((p) => p.platform !== null)?.platform;
      if (needy && !problems.some((p) => p.platform === null)) void showAll(needy);
      return;
    }
    busy.current = true;
    setSending(true);
    setRefused(null);
    try {
      const post = buildPost(formRef.current, ctx);
      const r = await host.call("box_submit", { box_id: loaded.boxId, ...post });
      if (!r.ok) return setRefused({ problems: [], duplicate: false, text: r.message });
      let next = r.data.box as BoxState;
      // Another press, here or in a copy of this box, is still being handled: wait for its posts.
      for (let i = 0; r.data.busy && next.state === "open" && i < 10; i++) {
        await soon(1_500);
        const s = await host.call("box_status", { box_id: loaded.boxId });
        if (s.ok) next = s.data as BoxState;
      }
      if (next.state === "open") {
        const issues = (r.data.problems ?? []) as Issue[];
        const found = serverProblems(issues, post, loaded.accounts);
        return setRefused({ problems: found, duplicate: isDuplicate(issues), text: found.length > 0 ? null : "ClipDash couldn't prepare this yet. Try again in a moment." });
      }
      if (context.displayMode === "fullscreen") void host.mode("inline");
      const review = readReview(r.meta.approval);
      onReview(review);
      onBox(next);
      if (next.state === "submitted" && next.approval_url) {
        void host.tell(preparedText(next, loaded.boxId, timeZone, locale));
        if (!review) onAddress((await host.open(next.approval_url)) ? null : next.approval_url);
      }
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  const general = problems.filter((p) => p.platform === null);
  const perPlatform = problems.filter((p) => p.platform !== null);
  return (
    <Frame title={all ? "All options" : "New post"}>
      <Compose form={form} set={set} ctx={ctx} off={loaded.off} notes={notes} names={loaded.names} videos={loaded.videos} video={video} preview={preview} onPreviewError={onPreviewError}
        upload={upload} uploadError={uploadError} onUpload={startUpload} onUploadAgain={openAgain} boards={boards} problems={problems} showProblems={showProblems} all={all} onAll={showAll} locale={locale} />
      <div class="stack notices">
        {showProblems && problems.length > 0 && (
          <div class="note warn" role="alert">
            <p style={{ fontWeight: 600 }}>Before you can go on:</p>
            <ul class="tight" style={{ gap: "2px" }}>
              {[...general, ...perPlatform].slice(0, 8).map((p) => <li key={`${p.platform}-${p.accountId}-${p.field}`}>{p.message}</li>)}
            </ul>
          </div>
        )}
        {refused && (
          <div class="note bad tight" role="alert">
            {refused.text && <p>{refused.text}</p>}
            {refused.problems.map((p) => <p key={`${p.accountId}-${p.message}`}>{p.platform ? `${PLATFORM_LABELS[p.platform]}: ` : ""}{p.message}</p>)}
          </div>
        )}
        {(refused?.duplicate || form.allowDuplicate) && <Toggle label="Post it again anyway" checked={form.allowDuplicate} onChange={(allowDuplicate) => set((f) => ({ ...f, allowDuplicate }))} />}
        {!loaded.canSubmit && <p class="note warn">This connection can only read, so it can't prepare posts. You can change that in Settings on ClipDash.</p>}
      </div>
      <div class="foot tight">
        <div class="actions">
          <button type="button" class="button" onClick={() => void submit()} disabled={sending || !loaded.canSubmit} aria-busy={sending}>{sending ? "Preparing…" : APPROVE}</button>
          <button type="button" class="plain" onClick={() => void (all ? showLess() : showAll())}>{all ? "Fewer options" : "All options"}</button>
        </div>
        <p class="small soft">{loaded.approveHere ? "Shows you the finished posts first. Nothing is posted until you approve." : "Opens ClipDash with everything filled in. Nothing is posted until you approve there."}</p>
      </div>
    </Frame>
  );
}

const readReview = (v: unknown): ChatReview | null => {
  const r = v as Partial<ChatReview> | null | undefined;
  return r && typeof r.ticket === "string" && typeof r.content_version === "string" && typeof r.video?.url === "string" && Array.isArray(r.posts) && r.posts.length > 0 ? (r as ChatReview) : null;
};

/** What the assistant is told. Platform names and times only: never an account's real name. */
function preparedText(box: BoxState, boxId: string, timeZone: string, locale?: string): string {
  const platforms = [...new Set(box.posts.map((p) => PLATFORM_LABELS[p.platform]))].join(", ");
  const at = box.posts[0]?.scheduled_for;
  const when = at && Date.parse(at) > Date.now() + 60_000 ? ` for ${formatLocalTime(at, { timeZone, locale })}` : "";
  return `In the ClipDash box I prepared ${box.posts.length === 1 ? "1 post" : `${box.posts.length} posts`} (${platforms})${when}. Nothing is published until I approve at ${box.approval_url}. get_post with group_id ${boxId} shows the status.`;
}

// ---- The chosen video ----

function useVideo(host: Host, id: string | null, known: Video[]) {
  const [state, setState] = useState<{ id: string; video: Video | null; preview: string | null; error: string | null } | null>(null);
  const [turn, setTurn] = useState(0);
  const failures = useRef(0);
  useEffect(() => { failures.current = 0; }, [id]);
  useEffect(() => {
    if (!id) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      const r = await host.call("box_video", { upload_id: id });
      if (gone) return;
      if (!r.ok) return setState({ id, video: null, preview: null, error: r.code === "upload_not_found" ? "This video is no longer there. Choose another one." : r.message });
      setState({ id, video: r.data as Video, preview: r.meta.preview_url ?? null, error: null });
      timer = setTimeout(() => setTurn((n) => n + 1), r.data.usable ? PREVIEW_AGAIN_MS : VIDEO_CHECK_MS * 2);
    })();
    return () => { gone = true; clearTimeout(timer); };
  }, [host, id, turn]);
  const mine = state?.id === id ? state : null;
  const video = mine?.video ?? known.find((v) => v.id === id) ?? null;
  const onPreviewError = () => {
    // Once: the address may have run out. After that this app or browser can't play it, which stops nothing.
    if (failures.current++ === 0) setTurn((n) => n + 1);
    else setState((s) => (s ? { ...s, preview: null } : s));
  };
  const videoProblem = mine?.error ?? (video && !video.usable ? (video.status === "completed" ? "This video can't be used right now. Choose another one, or try again in a minute." : "This video isn't ready yet.") : null);
  return { video, preview: mine?.preview ?? null, videoProblem, onPreviewError };
}

// ---- A new video, dropped on clipdash.org ----

function useUpload(host: Host, onReady: (v: Video) => void) {
  const [upload, setUpload] = useState<UploadWait | null>(null);
  const [uploadError, setError] = useState<string | null>(null);
  const ready = useRef(onReady);
  ready.current = onReady;
  const asking = useRef(false);

  const open = async (u: UploadWait) => {
    const opened = await host.open(u.url);
    setUpload({ ...u, opened });
    if (!opened) setError(`Open this address in your browser: ${u.url}`);
  };
  const startUpload = async () => {
    if (asking.current) return;
    asking.current = true;
    setError(null);
    const r = await host.call("box_upload", {});
    asking.current = false;
    if (!r.ok) return setError(r.message);
    const u = { id: r.data.upload_id, url: r.data.upload_url, opened: false };
    setUpload(u);
    await open(u);
  };

  const id = upload?.id ?? null;
  useEffect(() => {
    if (!id) return;
    const began = Date.now();
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      if (!document.hidden) {
        const r = await host.call("box_video", { upload_id: id });
        if (gone) return;
        if (r.ok && r.data.usable) {
          setUpload(null);
          setError(null);
          return ready.current(r.data as Video);
        }
        if (r.ok && (r.data.status === "failed" || r.data.status === "expired")) {
          setUpload(null);
          return setError(r.data.status === "failed" ? `That video couldn't be used: ${r.data.error ?? "the file was refused"}.` : "The upload link ran out. Start a new upload.");
        }
      }
      if (Date.now() - began < VIDEO_CHECK_FOR_MS) timer = setTimeout(look, VIDEO_CHECK_MS);
      else { setUpload(null); setError("No video arrived. Start a new upload when you're ready."); }
    };
    timer = setTimeout(look, VIDEO_CHECK_MS);
    return () => { gone = true; clearTimeout(timer); };
  }, [host, id]);
  return { upload, uploadError, startUpload, openAgain: () => { if (upload) void open(upload); } };
}

// ---- Pinterest boards (only for connections that may have them) ----

function useBoards(host: Host, loaded: Loaded, form: BoxForm): Record<string, Boards> {
  const [boards, setBoards] = useState<Record<string, Boards>>({});
  const wanted = loaded.boardsInBox ? chosenAccounts(form, loaded.accounts).filter((a) => a.platform === "pinterest" && !boards[a.id]).map((a) => a.id) : [];
  useEffect(() => {
    for (const id of wanted) {
      setBoards((b) => ({ ...b, [id]: { state: "loading" } }));
      void host.call("box_boards", { account_id: id }).then((r) => {
        const list = r.ok && Array.isArray(r.meta.boards) ? r.meta.boards : null;
        setBoards((b) => ({ ...b, [id]: list ? { state: "ready", boards: list, more: r.ok && r.meta.more_boards === true } : { state: "none" } }));
      });
    }
  }, [wanted.join()]);
  return boards;
}

// ---- After submitting ----

const STATE_WORDS: Record<BoxPost["state"], string> = { waiting: "Waiting for your approval", scheduled: "Scheduled", posting: "Posting now", posted: "Posted", failed: "Didn't go out", removed: "Removed" };

/** Shown when approving in the chat did not work. The posts still wait, and the button below opens the website. */
const REFUSED: Record<ChatRefusal | "no_video", string> = {
  not_allowed: "Approving in the chat is switched off for this app. You can approve on ClipDash.",
  no_video: "The video can't be shown in this chat. Watch it and approve on ClipDash.",
  ticket: "This box can't approve these posts any more. You can approve them on ClipDash.",
  changed: "These posts changed since they were shown here. Check them on ClipDash.",
  refused: "ClipDash couldn't approve these posts here. Finish them on ClipDash.",
};
/** A little before the ticket itself runs out. */
const REVIEW_FOR_MS = 14.5 * 60_000;

function Outcome({ host, box, onBox, review, onReview, address, onAddress, loaded, timeZone, locale }: {
  host: Host; box: BoxState; onBox: (b: BoxState) => void; review: ChatReview | null; onReview: (r: ChatReview | null) => void; address: string | null; onAddress: (url: string | null) => void; loaded: Loaded; timeZone: string; locale?: string;
}) {
  const [paused, setPaused] = useState(false);
  const [approving, setApproving] = useState(false);
  const [notice, setNotice] = useState<{ tone: "good" | "warn"; text: string; detail?: string } | null>(null);
  const pressed = useRef(false);
  // Every post seen so far, so one that is rejected or cancelled is shown as removed instead of vanishing.
  const seen = useRef(new Map<string, BoxPost>());
  for (const p of box.posts) seen.current.set(p.id, p);
  const posts = [...seen.current.values()].map((p) => (box.posts.some((x) => x.id === p.id) ? p : { ...p, state: "removed" as const }));
  const active = moving(box);

  const refresh = useCallback(async () => {
    const r = await host.call("box_status", { box_id: loaded.boxId });
    if (r.ok) onBox(r.data as BoxState);
  }, [host, loaded.boxId, onBox]);

  useEffect(() => {
    if (!active || paused) return;
    const began = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const turn = () => {
      const since = Date.now() - began;
      if (since > STATUS_FOR_MS) return setPaused(true);
      timer = setTimeout(async () => {
        if (!document.hidden) await refresh();
        turn();
      }, statusDelay(since));
    };
    turn();
    // Back from the approval page: look at once.
    const back = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", back);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", back); };
  }, [active, paused, refresh]);

  useEffect(() => {
    if (!review) return;
    const t = setTimeout(() => {
      onReview(null);
      setNotice({ tone: "warn", text: REFUSED.ticket });
    }, REVIEW_FOR_MS);
    return () => clearTimeout(t);
  }, [review]);

  const approve = async () => {
    if (!review || pressed.current) return;
    pressed.current = true;
    setApproving(true);
    const r = await host.call("box_approve", { box_id: loaded.boxId, ticket: review.ticket, content_version: review.content_version });
    setApproving(false);
    // Used up, whatever came of it.
    onReview(null);
    if (!r.ok) {
      setNotice({ tone: "warn", text: `${r.message} If your posts still wait below, approve them on ClipDash.` });
      return void refresh();
    }
    onBox(r.data.box as BoxState);
    if (r.data.approved > 0) {
      setNotice({ tone: "good", text: r.data.emailed ? "Approved. We emailed you a link to stop them until they go out." : "Approved. We couldn't email you, but you can stop them until they go out with the button below." });
      void host.tell(`I approved ${r.data.approved === 1 ? "1 post" : `${r.data.approved} posts`} in the ClipDash box. get_post with group_id ${loaded.boxId} shows the status.`);
    } else {
      setNotice({ tone: "warn", text: REFUSED[r.data.reason as ChatRefusal] ?? REFUSED.refused, detail: typeof r.meta.detail === "string" ? r.meta.detail : undefined });
    }
  };

  const open = async (url: string) => onAddress((await host.open(url)) ? null : url);
  if (box.state === "expired") {
    return (
      <Frame>
        <p class="note">This box is from an earlier chat and is closed. Ask your assistant to open a new one.</p>
      </Frame>
    );
  }
  const waiting = posts.some((p) => p.state === "waiting");
  const stoppable = posts.filter((p) => p.state === "scheduled").length;
  const title = box.state === "removed" || posts.every((p) => p.state === "removed") ? "Removed" : waiting ? (stoppable > 0 ? "Your posts" : "Ready for your approval") : posts.every((p) => p.state === "posted") ? "Posted" : "Your posts";
  // Something else approved, changed or removed them meanwhile: the list below says so.
  if (review && posts.every((p) => p.state === "waiting")) {
    return (
      <Frame title="Check and approve">
        <Review review={review} timeZone={timeZone} locale={locale} busy={approving} onApprove={() => void approve()} onNoVideo={() => { if (pressed.current) return; onReview(null); setNotice({ tone: "warn", text: REFUSED.no_video }); }} onSite={() => void open(box.approval_url ?? loaded.siteUrl)} onOpen={(url) => void open(url)} />
        {address && <p class="note tight" role="status"><span>Open this address in your browser:</span> <span class="address wrap">{address}</span></p>}
      </Frame>
    );
  }
  const onlyTikTok = posts.filter((p) => p.state === "waiting").every((p) => p.platform === "tiktok");
  const name = (p: BoxPost) => {
    const a = loaded.accounts.find((x) => x.id === p.account_id);
    return a ? (loaded.names[a.id] ?? a.display_name) : "";
  };
  return (
    <Frame title={title}>
      {notice && (notice.tone === "warn" || stoppable > 0) && (
        <div class={`note tight ${notice.tone}`} role={notice.tone === "warn" ? "alert" : "status"}>
          <p>{notice.text}</p>
          {notice.detail && <p class="wrap">{notice.detail}</p>}
        </div>
      )}
      {posts.length === 0 && <p class="note">These posts were removed, so nothing goes out. Ask your assistant to open a new box to post again.</p>}
      {posts.length > 0 && (
        <ul class="lines" aria-live="polite">
          {posts.map((p) => {
            const at = p.scheduled_for ? formatLocalTime(p.scheduled_for, { timeZone, locale }) : null;
            const later = !!p.scheduled_for && Date.parse(p.scheduled_for) > Date.now() + 60_000;
            return (
              <li key={p.id}>
                <div class="line">
                  <PlatformIcon platform={p.platform} />
                  <div class="grow">
                    <p class="wrap"><span style={{ fontWeight: 600 }}>{PLATFORM_LABELS[p.platform]}</span> <span class="small soft">{name(p)}</span></p>
                    <p class={`small ${p.state === "failed" ? "bad" : p.state === "posted" ? "good" : p.state === "waiting" ? "warn" : "soft"}`}>
                      {STATE_WORDS[p.state]}
                      {(p.state === "waiting" || p.state === "scheduled") && (later && at ? ` · ${at}` : p.state === "waiting" ? " · posts as soon as you approve" : " · goes out in a minute or two")}
                    </p>
                    {p.error && <p class="small soft wrap">{p.error}</p>}
                  </div>
                  {p.post_url && <button type="button" class="link small" style={{ width: "auto" }} onClick={() => void open(p.post_url!)}>View<span class="sr"> on {PLATFORM_LABELS[p.platform]}</span></button>}
                  {p.state === "posted" && !p.post_url && <span class="good"><Line name="check" /></span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {waiting && posts.some((p) => p.state === "waiting" && p.scheduled_for && Date.parse(p.scheduled_for) > Date.now()) && <p class="small soft">Times are in {zoneName(timeZone, locale)}.</p>}
      {waiting && box.approval_url && (
        <div class="tight">
          <div class="actions"><button type="button" class="button" onClick={() => void open(box.approval_url!)}>{onlyTikTok ? "Finish TikTok on ClipDash" : "Approve on ClipDash"}</button></div>
          <p class="small soft">{stoppable > 0 ? "The rest is posted only after you approve it." : "Nothing is posted until you approve."} Posts not approved within 7 days are removed.</p>
        </div>
      )}
      {stoppable > 0 && loaded.siteUrl && <div class="actions"><button type="button" class="plain" onClick={() => void open(`${loaded.siteUrl}/approve/${loaded.boxId}/stop`)}>{stoppable === 1 ? "See or stop this post" : "See or stop these posts"}</button></div>}
      {address && <p class="note tight" role="status"><span>Open this address in your browser:</span> <span class="address wrap">{address}</span></p>}
      {posts.some((p) => p.state === "failed") && <p class="small soft">You can see why and try again on the Scheduled page of ClipDash.</p>}
      {paused && active && <div class="actions"><button type="button" class="plain" onClick={() => { void refresh(); setPaused(false); }}>Check again</button></div>}
    </Frame>
  );
}
