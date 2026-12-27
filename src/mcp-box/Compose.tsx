/** @jsxImportSource preact */
// The form itself: the small card, and "All options" with a card per platform.
import { useState } from "preact/hooks";
import { PLATFORM_LABELS, type Platform } from "@/lib/apiV1/schemas";
import { PLATFORM_OPTIONS } from "@/lib/postBox/options";
import {
  changedCount, chosenAccounts, chosenPlatforms, fieldApplies, fitsShort, hasOwnTitle, leftForApproval, supportsAiLabel, textCount, withAccount, withSetting,
  type BoxAccount, type BoxContext, type BoxForm, type BoxProblem, type OffPlatform,
} from "@/lib/postBox/form";
import { zoneName } from "@/lib/postBox/zone";
import { Choices, Field, Line, More, Option, PlatformIcon, Toggle } from "./parts";

export type Video = { id: string; filename: string; status: string; usable: boolean; duration_seconds: number | null; width: number | null; height: number | null; size_bytes: number | null; created_at: string };
export type Boards = { state: "loading" } | { state: "none" } | { state: "ready"; boards: Array<{ id: string; name: string }>; more: boolean };
export type UploadWait = { id: string; url: string; opened: boolean };

type Set = (change: (f: BoxForm) => BoxForm) => void;
export type ComposeProps = {
  form: BoxForm;
  set: Set;
  ctx: BoxContext;
  off: OffPlatform[];
  notes: string[];
  names: Record<string, string>;
  videos: Video[];
  video: Video | null;
  preview: string | null;
  onPreviewError: () => void;
  upload: UploadWait | null;
  uploadError: string | null;
  onUpload: () => void;
  onUploadAgain: () => void;
  boards: Record<string, Boards>;
  problems: BoxProblem[];
  /** Problems are named only once the person tried to go on, or where they already changed something. */
  showProblems: boolean;
  all: boolean;
  onAll: (platform?: Platform) => void;
  locale?: string;
};

const seconds = (n: number) => (n < 60 ? `${Math.round(n)} s` : `${Math.floor(n / 60)}:${String(Math.round(n % 60)).padStart(2, "0")}`);
const facts = (v: Video) => [v.duration_seconds !== null && seconds(v.duration_seconds), v.width && v.height && `${v.width}×${v.height}`].filter(Boolean).join(" · ");
const nameOf = (a: BoxAccount, names: Record<string, string>) => names[a.id] ?? a.display_name;

export function Compose(p: ComposeProps) {
  const platforms = chosenPlatforms(p.form, p.ctx.accounts);
  const problem = (field: string, platform: Platform | null = null) => (p.showProblems ? (p.problems.find((x) => x.platform === platform && x.field === field)?.message ?? null) : null);
  const basics = (
    <div class="stack">
      {p.notes.length > 0 && <div class="note warn tight" role="status">{p.notes.map((n) => <p key={n}>{n}</p>)}</div>}
      <VideoPart {...p} problem={problem("video")} />
      <AccountsPart {...p} problem={problem("accounts")} />
      <TimePart {...p} problem={problem("time")} />
      <CaptionPart {...p} platforms={platforms} />
      {p.all && <AiLabelPart {...p} platforms={platforms} />}
    </div>
  );
  if (!p.all) {
    return (
      <>
        {basics}
        {platforms.length > 0 && <Summary {...p} platforms={platforms} />}
      </>
    );
  }
  return (
    <div class="columns stack">
      {basics}
      <div class="stack">
        {platforms.length === 0 && <p class="note">Choose an account to see its options.</p>}
        {platforms.map((platform) => <PlatformCard key={platform} platform={platform} {...p} />)}
      </div>
    </div>
  );
}

// ---- Video ----

function VideoPart({ form, set, videos, video, preview, onPreviewError, upload, uploadError, onUpload, onUploadAgain, all, problem }: ComposeProps & { problem: string | null }) {
  const [picking, setPicking] = useState(false);
  const open = picking || !form.uploadId;
  const pick = (id: string) => {
    set((f) => ({ ...f, uploadId: id }));
    setPicking(false);
  };
  return (
    <section class="tight" aria-label="Video">
      {form.uploadId && (
        <>
          {all && preview && <video key={preview} class="player" src={preview} controls muted playsInline preload="metadata" onError={onPreviewError} aria-label="Video preview" />}
          <div class="video">
            {!(all && preview) && (preview
              ? <video key={preview} class="thumb" src={`${preview}#t=${Math.min(1, (video?.duration_seconds ?? 1) / 2)}`} muted playsInline preload="metadata" onError={onPreviewError} aria-hidden="true" tabIndex={-1} />
              : <div class="thumb"><Line name="film" /></div>)}
            <div class="grow tight" style={{ gap: "2px" }}>
              <p class="wrap" style={{ fontWeight: 600 }}>{video ? video.filename : "Loading video…"}</p>
              {video && <p class="small soft">{facts(video)}</p>}
              <button type="button" class="link small" aria-expanded={open} onClick={() => setPicking(!picking)}>{picking ? "Keep this video" : "Change video"}</button>
            </div>
          </div>
        </>
      )}
      {open && (
        <div class="tight">
          {!form.uploadId && <p class="label">Choose a video</p>}
          {videos.length > 0 && (
            <div class="videos">
              {videos.slice(0, all ? 12 : 3).map((v) => (
                <button type="button" key={v.id} aria-pressed={v.id === form.uploadId} onClick={() => pick(v.id)}>
                  <span class="wrap">{v.filename}</span>
                  <span class="small soft" style={{ whiteSpace: "nowrap" }}>{v.duration_seconds !== null ? seconds(v.duration_seconds) : ""}</span>
                </button>
              ))}
            </div>
          )}
          {upload ? (
            <div class="note tight" role="status">
              <p>{upload.opened ? "Drop your video on the page that opened. It shows up here when it's in." : "Your upload page is ready."}</p>
              <button type="button" class="link" onClick={onUploadAgain}>Open the upload page{upload.opened ? " again" : ""}</button>
            </div>
          ) : (
            <button type="button" class="link" onClick={onUpload}>Upload a new video</button>
          )}
          {uploadError && <p class="small bad" role="alert">{uploadError}</p>}
        </div>
      )}
      {problem && <p class="small warn">{problem}</p>}
    </section>
  );
}

// ---- Accounts ----

function AccountsPart({ form, set, ctx, off, names, problem }: ComposeProps & { problem: string | null }) {
  const toggle = (a: BoxAccount) =>
    set((f) => ({ ...f, accountIds: f.accountIds.includes(a.id) ? f.accountIds.filter((id) => id !== a.id) : withAccount(f.accountIds, a, ctx.accounts) }));
  const reconnect = chosenAccounts(form, ctx.accounts).filter((a) => a.needs_reconnect);
  return (
    <section class="tight" aria-label="Where to post">
      <p class="label">Post to</p>
      {ctx.accounts.length === 0 && <p class="note">No account is available here yet. Connect your accounts on the Clip Dash website.</p>}
      <div class="chips">
        {ctx.accounts.map((a) => (
          <button type="button" class="chip" key={a.id} aria-pressed={form.accountIds.includes(a.id)} aria-label={`${PLATFORM_LABELS[a.platform]}: ${nameOf(a, names)}`} onClick={() => toggle(a)}>
            <PlatformIcon platform={a.platform} />
            <span>{nameOf(a, names)}</span>
          </button>
        ))}
      </div>
      {problem && <p class="small warn">{problem}</p>}
      {reconnect.map((a) => <p class="small warn" key={a.id}>{PLATFORM_LABELS[a.platform]} · {nameOf(a, names)} needs reconnecting in Settings on Clip Dash, or this post will fail.</p>)}
      {off.length > 0 && (
        <More label={`${off.map((o) => PLATFORM_LABELS[o.platform]).join(", ")}: not available here`}>
          <ul class="tight small soft">{off.map((o) => <li key={o.platform}>{o.reason}</li>)}</ul>
        </More>
      )}
    </section>
  );
}

// ---- Time ----

function TimePart({ form, set, ctx, locale, problem }: ComposeProps & { problem: string | null }) {
  return (
    <section class="tight" aria-label="When">
      <Choices label="When" value={form.when} options={[{ value: "now", label: "As soon as I approve" }, { value: "at", label: "At a set time" }]} onChange={(when) => set((f) => ({ ...f, when }))} />
      {form.when === "at" && (
        <Field label="Date and time" hideLabel problem={problem} hint={`Your time zone: ${zoneName(ctx.timeZone, locale)}`}>
          {(f) => <input {...f} type="datetime-local" value={form.local} onInput={(e) => { const local = e.currentTarget.value.slice(0, 16); set((x) => ({ ...x, local })); }} />}
        </Field>
      )}
    </section>
  );
}

// ---- Text ----

function CaptionPart({ form, set, platforms, all, problems, showProblems }: ComposeProps & { platforms: Platform[] }) {
  // Counted as each platform counts, title included where it goes in front of the caption.
  const shared = platforms.filter((x) => !form.ownText[x]);
  const counts = shared.flatMap((platform) => { const count = textCount(form, platform, "caption"); return count ? [{ platform, count }] : []; })
    .sort((a, b) => b.count.length / b.count.max - a.count.length / a.count.max)
    // The small card names the platforms closest to their limit.
    .slice(0, all ? undefined : 3);
  // As on the website: these have no title of their own.
  const inFront = platforms.filter((x) => !hasOwnTitle(x));
  const tooLong = problems.filter((x) => x.platform !== null && x.field === "caption" && shared.includes(x.platform));
  return (
    <section class="tight" aria-label="Caption">
      {(all || platforms.includes("youtube")) && (
        <Field label={platforms.includes("youtube") ? "Title" : "Title (optional)"} count={platforms.includes("youtube") && !form.ownText.youtube ? textCount(form, "youtube", "title") : null}
          hint={form.title.trim() && inFront.length > 0 ? `Goes in front of the caption on ${inFront.map((x) => PLATFORM_LABELS[x]).join(", ")}.` : undefined}
          problem={showProblems || form.title !== "" ? (problems.find((x) => x.platform === "youtube" && x.field === "title" && !form.ownText.youtube)?.message ?? null) : null}>
          {(f) => <input {...f} type="text" maxLength={300} value={form.title} onInput={(e) => { const title = e.currentTarget.value; set((x) => ({ ...x, title })); }} />}
        </Field>
      )}
      <Field label="Caption">
        {(f) => <textarea {...f} rows={all ? 6 : 3} maxLength={10_000} placeholder="What should the post say?" value={form.caption} onInput={(e) => { const caption = e.currentTarget.value; set((x) => ({ ...x, caption })); }} />}
      </Field>
      {counts.length > 0 && (
        <p class="small soft">
          {counts.map(({ platform, count }, i) => (
            <span key={platform} class={count.length > count.max ? "bad" : ""}>
              {i > 0 ? " · " : ""}{PLATFORM_LABELS[platform]} {count.length.toLocaleString("en-US")}/{count.max.toLocaleString("en-US")}
            </span>
          ))}
        </p>
      )}
      <div role="status" class="tight">{tooLong.map((x) => <p class="small bad" key={x.platform}>{x.message}</p>)}</div>
    </section>
  );
}

function AiLabelPart({ form, set, platforms }: ComposeProps & { platforms: Platform[] }) {
  const labels = platforms.filter((x) => supportsAiLabel(x) && x !== "tiktok");
  if (labels.length === 0) return null;
  return (
    <Toggle label="Label as AI-generated" checked={form.aiGenerated} onChange={(aiGenerated) => set((f) => ({ ...f, aiGenerated }))}
      hint={`Turn on if AI made or significantly changed this video. Shown on ${labels.map((x) => PLATFORM_LABELS[x]).join(", ")}.`} />
  );
}

// ---- One line per platform (small card) ----

function Summary({ form, ctx, platforms, problems, onAll }: ComposeProps & { platforms: Platform[] }) {
  return (
    <ul class="lines" aria-label="Options by platform">
      {platforms.map((platform) => {
        const mine = problems.filter((x) => x.platform === platform);
        const left = leftForApproval(platform, ctx);
        return (
          <li key={platform}>
            <button type="button" onClick={() => onAll(platform)}>
              <PlatformIcon platform={platform} />
              <span class="grow">
                <span style={{ fontWeight: 600 }}>{PLATFORM_LABELS[platform]}</span>{" "}
                <span class={`small ${mine.length > 0 ? "warn" : "soft"}`}>{mine.length > 0 ? mine[0].message + (mine.length > 1 ? ` (+${mine.length - 1})` : "") : left?.split(". ")[0] ?? summaryOf(form, platform)}</span>
              </span>
              <Line name="caret" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function summaryOf(form: BoxForm, platform: Platform): string {
  const raw = form.settings[platform] ?? {};
  const parts = PLATFORM_OPTIONS[platform].flatMap((f) => {
    if (f.kind === "choice" && (raw[f.key] ?? f.fallback) !== undefined) return [f.options.find((o) => o.value === String(raw[f.key] ?? f.fallback))?.label ?? ""];
    return raw[f.key] !== undefined && raw[f.key] !== "" ? [f.label] : [];
  });
  if (form.ownText[platform]) parts.push("own caption");
  return parts.filter(Boolean).slice(0, 3).join(" · ") || "Standard options";
}

// ---- One card per platform (all options) ----

function PlatformCard({ platform, form, set, ctx, names, boards, problems, showProblems }: ComposeProps & { platform: Platform }) {
  const raw = form.settings[platform] ?? {};
  const accounts = chosenAccounts(form, ctx.accounts).filter((a) => a.platform === platform);
  const fields = PLATFORM_OPTIONS[platform].filter((f) => fieldApplies(platform, f, raw));
  const left = leftForApproval(platform, ctx);
  const draw = (more: boolean) => fields.filter((f) => !!f.more === more).map((field) => {
    const problem = problems.find((x) => x.platform === platform && x.field === field.key)?.message ?? null;
    const missing = "required" in field && field.required;
    return (
      <Option key={field.key} field={field} value={field.key === "is_short" ? (raw.is_short ?? fitsShort(ctx.video)) : raw[field.key]}
        problem={missing && !showProblems ? null : problem} onChange={(value) => set((f) => withSetting(f, platform, field, value))} />
    );
  });
  const hidden = draw(true);
  return (
    <article class="card" id={`options-${platform}`} tabIndex={-1} aria-label={`${PLATFORM_LABELS[platform]} options`}>
      <header>
        <PlatformIcon platform={platform} />
        <h2>{PLATFORM_LABELS[platform]}</h2>
        <span class="small soft wrap">{accounts.map((a) => nameOf(a, names)).join(", ")}</span>
      </header>
      <div class="body">
        {left && <p class="note">{left}</p>}
        {draw(false)}
        {platform === "pinterest" && ctx.boardsInBox && accounts.map((a) => (
          <BoardPicker key={a.id} account={a} name={accounts.length > 1 ? nameOf(a, names) : null} boards={boards[a.id] ?? { state: "loading" }} value={form.boards[a.id] ?? ""}
            problem={showProblems ? (problems.find((x) => x.accountId === a.id && x.field === "board_id")?.message ?? null) : null}
            onChange={(board) => set((f) => ({ ...f, boards: { ...f.boards, [a.id]: board } }))} />
        ))}
        {hidden.length > 0 && <More label={`More ${PLATFORM_LABELS[platform]} options`} changed={changedCount(form, platform)}><div class="stack">{hidden}</div></More>}
        {raw.ig_type === "story" && platform === "instagram"
          ? <p class="small soft">Instagram Stories show no caption.</p>
          : <OwnText platform={platform} form={form} set={set} problems={problems} />}
        {platform === "youtube" && <p class="small soft">Playlists and translated titles are set on the Clip Dash website.</p>}
      </div>
    </article>
  );
}

function OwnText({ platform, form, set, problems }: { platform: Platform; form: BoxForm; set: Set; problems: BoxProblem[] }) {
  const own = form.ownText[platform];
  const label = PLATFORM_LABELS[platform];
  const find = (field: string) => problems.find((x) => x.platform === platform && x.field === field)?.message ?? null;
  if (!own) {
    return (
      <div class="tight">
        <button type="button" class="link" onClick={() => set((f) => ({ ...f, ownText: { ...f.ownText, [platform]: { title: "", caption: f.caption } } }))}>Write a different caption for {label}</button>
      </div>
    );
  }
  const change = (patch: Partial<typeof own>) => set((f) => ({ ...f, ownText: { ...f.ownText, [platform]: { ...(f.ownText[platform] ?? own), ...patch } } }));
  return (
    <div class="stack" style={{ gap: "10px" }}>
      {hasOwnTitle(platform) && (
        <Field label={`${label} title`} problem={find("title")} count={textCount(form, platform, "title")} hint={form.title.trim() ? "Blank uses the shared title." : undefined}>
          {(f) => <input {...f} type="text" maxLength={300} value={own.title} onInput={(e) => change({ title: e.currentTarget.value })} />}
        </Field>
      )}
      <Field label={`${label} caption`} problem={find("caption")} count={textCount(form, platform, "caption")}>
        {(f) => <textarea {...f} rows={4} maxLength={10_000} value={own.caption} onInput={(e) => change({ caption: e.currentTarget.value })} />}
      </Field>
      <button type="button" class="link" onClick={() => set((f) => { const { [platform]: _gone, ...rest } = f.ownText; return { ...f, ownText: rest }; })}>Use the shared caption again</button>
    </div>
  );
}

function BoardPicker({ account, name, boards, value, problem, onChange }: { account: BoxAccount; name: string | null; boards: Boards; value: string; problem: string | null; onChange: (id: string) => void }) {
  if (boards.state === "loading") return <p class="small soft" role="status">Loading boards…</p>;
  if (boards.state === "none") return <p class="note">Couldn't load the boards of {account.display_name}. You'll pick the board on Clip Dash.</p>;
  if (boards.boards.length === 0) return <p class="note">This account has no boards. Create one on Pinterest first.</p>;
  return (
    <Field label={name ? `Board for ${name}` : "Board"} problem={problem} hint={boards.more ? "Not every board fits in this list. You can also change it on Clip Dash." : undefined}>
      {(f) => (
        <select {...f} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
          <option value="">Choose a board…</option>
          {boards.boards.map((b) => <option key={b.id} value={b.id}>{b.name || b.id}</option>)}
        </select>
      )}
    </Field>
  );
}
