"use client";

import Link from "next/link";
import { ArrowSquareOut, CheckCircle, Clock, Warning } from "@phosphor-icons/react/dist/ssr";
import { PLATFORM_LABELS, PlatformIcon } from "@/components/PlatformIcon";
import { PostThumbnail } from "@/components/PostThumbnail";
import { FirstPostCheck } from "@/components/uploads/FirstPostCheck";
import { canCelebrate, resultHeading, resultLine, type ResultRow } from "@/lib/postResult";

const focus = "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-300";
const button = `inline-flex items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold disabled:opacity-60 ${focus}`;
const primary = `${button} min-h-12 bg-gradient-to-r from-blue-400 to-purple-400 text-black hover:from-blue-300 hover:to-purple-300`;
const secondary = `${button} min-h-11 border border-white/15 text-white hover:bg-white/5`;
const plain = `inline-flex min-h-11 items-center justify-center gap-1.5 text-sm text-white/75 hover:text-white hover:underline ${focus}`;

function PostLink({ url, name, className }: { url: string; name: string; className: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={className}>
      See it on {name}
      <ArrowSquareOut aria-hidden className="h-4 w-4" weight="bold" />
    </a>
  );
}

export function PostResult({ rows, accountNames, now, stalled, checkFailed, retrying, retryError, onRetry, onCheckAgain }: {
  rows: ResultRow[];
  accountNames?: Map<string, string>;
  now: number;
  stalled: boolean;
  checkFailed: boolean;
  retrying: boolean;
  retryError: string | null;
  onRetry: (ids: string[]) => void;
  onCheckAgain: () => void;
}) {
  const lines = rows.map((row) => resultLine(row, now));
  const states = lines.map((l) => l.state);
  const celebrate = canCelebrate(rows, now);
  const heading = resultHeading(states, celebrate, lines.some((l) => l.moved));
  const detail = stalled && states.includes("processing")
    ? "We haven't heard back yet. Check again for an update."
    : heading.detail;
  const textPost = rows.every((r) => r.upload_id === null);
  const title = rows.find((r) => r.title?.trim())?.title || (textPost ? "Text post" : "Untitled video");
  const posted = rows.some((r) => r.status === "posted");
  const scheduled = rows.some((r) => r.status !== "posted");
  const direct = lines.length === 1 && lines[0].url ? lines[0] : null;
  const recovery = lines.find((l) => l.action && !l.dailyLimit);
  const check = stalled || checkFailed;
  const publishing = states.includes("processing");
  const mainList = !direct && !lines.some((l) => l.action) && !check && !publishing;
  const create = !states.some((s) => s === "failed" || s === "unknown" || s === "unconfirmed");

  return (
    <section className="relative isolate overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6">
      {celebrate && (
        <>
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-56 bg-[radial-gradient(ellipse_at_34%_0%,rgba(96,165,250,0.20),transparent_60%),radial-gradient(ellipse_at_70%_0%,rgba(192,132,252,0.18),transparent_58%)]" />
          <FirstPostCheck id={rows[0].group_id || rows[0].id} />
        </>
      )}
      <div role="status" className={celebrate ? "text-center" : ""}>
        <h1 className="text-balance text-[28px] font-semibold leading-[34px] tracking-tight sm:text-4xl sm:leading-[42px]">{heading.title}</h1>
        {detail && <p className="mt-2 text-[15px] leading-[22px] text-white/75 sm:text-base">{detail}</p>}
      </div>

      <div className="mt-6 flex items-center gap-3">
        {!textPost && <PostThumbnail posts={rows} />}
        <p className="line-clamp-2 min-w-0 text-base font-semibold [overflow-wrap:anywhere] sm:text-lg" title={title}>{title}</p>
      </div>

      <ul className="mt-4 divide-y divide-white/10 border-y border-white/10">
        {lines.map((line, index) => {
          const name = PLATFORM_LABELS[line.provider] ?? line.provider;
          const account = accountNames?.get(rows[index].platform_account_id ?? "");
          const failed = line.state === "failed";
          const done = line.state === "live" || line.state === "only_you";
          const actionStyle = `w-full sm:w-auto ${!publishing && !check && recovery === line ? primary : secondary}`;
          return (
            <li key={line.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
              <div className="flex min-w-0 flex-1 basis-48 items-start gap-3">
                <PlatformIcon provider={line.provider} className="mt-0.5 h-5 w-5 shrink-0" />
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="text-[15px] font-semibold sm:text-base">{name}</p>
                  {account && <p className="text-sm text-white/65">{account}</p>}
                  <p className={`mt-2 flex items-start gap-1.5 ${
                    failed ? "text-[15px] font-medium leading-[22px] text-white" : done ? "text-sm leading-5 text-emerald-300" : "text-sm leading-5 text-white/90"
                  }`}>
                    {failed ? <Warning aria-label="Failed" className="mt-0.5 h-4 w-4 shrink-0 text-red-300" weight="fill" />
                      : done ? <CheckCircle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" weight="fill" />
                      : line.state === "processing" && !stalled && !line.moved
                        ? <span aria-hidden className="mt-px h-[18px] w-[18px] shrink-0 rounded-full border-2 border-white/20 border-t-blue-400 motion-safe:animate-spin" />
                        : <Clock aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${line.moved || stalled || line.state === "unconfirmed" ? "text-amber-300" : "text-blue-300"}`} weight="bold" />}
                    {line.text}
                  </p>
                </div>
              </div>
              {!direct && line.url && <PostLink url={line.url} name={name} className={secondary} />}
              {line.action === "reconnect" && (
                <Link href="/settings?tab=connected" className={actionStyle}>Reconnect your {name} account</Link>
              )}
              {line.action === "retry" && (
                <button type="button" onClick={() => onRetry([line.id])} disabled={retrying} className={actionStyle}>
                  {retrying ? "Trying again" : "Try again"}{!line.dailyLimit && ` on ${name}`}
                </button>
              )}
            </li>
          );
        })}
      </ul>

      <div role="alert">
        {retryError && <p className="mt-4 break-words text-sm text-red-300">{retryError}</p>}
        {checkFailed && <p className="mt-4 text-sm text-amber-200">Couldn&apos;t refresh this just now. What you see may be out of date.</p>}
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        {check && <button type="button" onClick={onCheckAgain} className={publishing ? secondary : primary}>Check again</button>}
        {direct?.url && <PostLink url={direct.url} name={PLATFORM_LABELS[direct.provider] ?? direct.provider} className={check ? secondary : primary} />}
        {mainList && (scheduled
          ? <Link href="/scheduled" className={primary}>Scheduled posts</Link>
          : <Link href="/posted" className={primary}>Posted videos</Link>)}
        {create && <Link href="/uploads" className={secondary}>Create another post</Link>}
        {posted && (!mainList || scheduled) && <Link href="/posted" className={plain}>Posted videos</Link>}
        {scheduled && !mainList && <Link href="/scheduled" className={plain}>Scheduled posts</Link>}
      </div>
    </section>
  );
}
