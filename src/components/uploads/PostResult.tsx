"use client";

import Link from "next/link";
import { ArrowSquareOut, CheckCircle, Clock, Warning } from "@phosphor-icons/react/dist/ssr";
import { PLATFORM_LABELS, PlatformIcon } from "@/components/PlatformIcon";
import { resultHeading, resultLine, type ResultRow } from "@/lib/postResult";

/** Where a post stands, platform by platform. The page around it keeps `rows` up to date. */
export function PostResult({ rows, now, stalled, checkFailed, retrying, retryError, onRetry, onCheckAgain }: {
  rows: ResultRow[];
  now: number;
  /** The page has stopped asking by itself while something is still processing. */
  stalled: boolean;
  checkFailed: boolean;
  retrying: boolean;
  retryError: string | null;
  onRetry: (ids: string[]) => void;
  onCheckAgain: () => void;
}) {
  const lines = rows.map((row) => resultLine(row, now));
  const states = lines.map((l) => l.state);
  const heading = resultHeading(states);
  const failedIds = lines.filter((l) => l.state === "failed").map((l) => l.id);
  const processing = states.includes("processing");
  const title = rows.find((r) => r.title)?.title;

  return (
    <section className="rounded-3xl border border-white/10 bg-white/[0.03] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.35)] sm:p-8">
      <div role="status">
        <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">{heading.title}</h1>
        <p className="mt-2 text-sm text-white/70 sm:text-base">
          {stalled && processing
            ? "This is taking longer than usual, so we stopped checking every minute. Your post carries on by itself."
            : heading.detail}
        </p>
      </div>
      {title && <p className="mt-4 truncate text-sm text-white/60">{title}</p>}

      <ul className="mt-5 divide-y divide-white/[0.06] rounded-2xl border border-white/10 bg-white/[0.03]">
        {lines.map((line) => {
          const name = PLATFORM_LABELS[line.provider] ?? line.provider;
          return (
            <li key={line.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-4">
              <PlatformIcon provider={line.provider} className="h-5 w-5 shrink-0 text-white/80" />
              <div className="min-w-0 flex-1 basis-40">
                <p className="text-sm font-medium text-white/90">{name}</p>
                <p className={`mt-0.5 flex items-start gap-1.5 break-words text-sm ${
                  line.state === "failed" ? "text-red-300" : line.state === "live" || line.state === "only_you" ? "text-emerald-300" : "text-white/70"
                }`}>
                  {line.state === "failed" ? <Warning className="mt-0.5 h-4 w-4 shrink-0" weight="fill" />
                    : line.state === "live" || line.state === "only_you" ? <CheckCircle className="mt-0.5 h-4 w-4 shrink-0" weight="fill" />
                    : line.state === "processing" ? <span aria-hidden className="mt-1 h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-white/20 border-t-white/80 motion-reduce:animate-none" />
                    : <Clock className="mt-0.5 h-4 w-4 shrink-0" weight="bold" />}
                  <span className="min-w-0">{line.text}</span>
                </p>
              </div>
              {line.url && (
                <a
                  href={line.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-4 text-sm font-medium text-white/90 transition-colors hover:bg-white/10"
                >
                  See it on {name}
                  <ArrowSquareOut className="h-4 w-4" weight="bold" />
                </a>
              )}
            </li>
          );
        })}
      </ul>

      <div role="alert">
        {retryError && <p className="mt-3 break-words text-sm text-red-300">{retryError}</p>}
        {checkFailed && <p className="mt-3 text-sm text-amber-200">Couldn&apos;t refresh this just now. What you see may be out of date.</p>}
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        {failedIds.length > 0 && (
          <button
            type="button"
            onClick={() => onRetry(failedIds)}
            disabled={retrying}
            className="min-h-[44px] rounded-full bg-white px-6 text-sm font-semibold text-black transition-colors hover:bg-white/90 disabled:opacity-60"
          >
            {retrying ? "Retrying..." : "Retry"}
          </button>
        )}
        {(stalled || checkFailed) && (
          <button
            type="button"
            onClick={onCheckAgain}
            className="min-h-[44px] rounded-full border border-white/15 bg-white/5 px-6 text-sm font-medium text-white/90 transition-colors hover:bg-white/10"
          >
            Check again
          </button>
        )}
        <Link
          href="/uploads"
          className={`flex min-h-[44px] items-center justify-center rounded-full px-6 text-sm font-semibold transition-colors ${
            failedIds.length > 0 ? "border border-white/15 bg-white/5 text-white/90 hover:bg-white/10" : "bg-gradient-to-r from-blue-400 to-purple-400 text-black hover:from-blue-300 hover:to-purple-300"
          }`}
        >
          Schedule your next one
        </Link>
        <Link href={states.every((s) => s === "live" || s === "only_you") ? "/posted" : "/scheduled"} className="flex min-h-[44px] items-center justify-center px-3 text-sm text-white/70 transition-colors hover:text-white">
          All posts
        </Link>
      </div>
    </section>
  );
}
