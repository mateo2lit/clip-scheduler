"use client";

import Link from "next/link";
import { CheckCircle } from "@phosphor-icons/react/dist/ssr";
import { formatMoney } from "@/lib/plans";

const primary = "inline-flex min-h-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-blue-400 to-purple-400 px-5 text-sm font-semibold text-black hover:from-blue-300 hover:to-purple-300 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-300 disabled:opacity-60";
const secondary = "min-h-11 rounded-full border border-white/15 px-5 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-300 disabled:opacity-60";

type Destination = {
  id: string;
  profileName?: string;
  label?: string;
  needsReconnect?: boolean;
  updatedAt?: string;
};

/** The callback names the platform. Its most recent account may be a reconnection. */
export function latestConnection(accounts: Destination[]) {
  const latest = accounts.reduce<Destination | undefined>((last, next) =>
    !last || (next.updatedAt ?? "") >= (last.updatedAt ?? "") ? next : last, undefined);
  return latest && !latest.needsReconnect && (latest.profileName || latest.label) ? latest : null;
}

export function ConnectedNotice({ name, avatar, hasUpload, fromPost }: {
  name: string;
  avatar?: string | null;
  hasUpload: boolean;
  fromPost: boolean;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
      <div role="status" className="flex min-w-0 items-center gap-3">
        <div aria-hidden className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-lg font-semibold">
          {name[0].toUpperCase()}
          {avatar && <img src={avatar} alt="" className="absolute inset-0 h-full w-full rounded-xl object-cover" onError={(e) => { e.currentTarget.hidden = true; }} />}
          <CheckCircle weight="fill" className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-[#0d0d0d] text-emerald-300" />
        </div>
        <p className="min-w-0 text-[15px] text-white/80 [overflow-wrap:anywhere] sm:text-base">
          You&apos;re connected to <strong className="font-semibold text-white">{name}</strong>
          {fromPost && <span className="mt-1 block text-sm text-white/75">Go back to your post in the other tab.</span>}
        </p>
      </div>
      {!fromPost && (
        <Link href={hasUpload ? "/drafts" : "/uploads"} className={primary}>
          {hasUpload ? "Continue your post" : "Upload a video"}
        </Link>
      )}
    </div>
  );
}

export function CurrentPlan({ plan, trial, trialEndsAt, renewalDate, cancelsAt, amount, interval, owner, busy, onManage }: {
  plan: string;
  trial: boolean;
  trialEndsAt: string | null;
  renewalDate: string | null;
  cancelsAt: string | null;
  amount: number | null;
  interval: "month" | "year" | null;
  owner: boolean;
  busy: boolean;
  onManage: (flow?: "change_plan") => void;
}) {
  const name = plan === "creator" ? "Creator" : plan === "team" ? "Team" : "ClipDash";
  const price = amount !== null && Number.isSafeInteger(amount) && amount >= 0 && (interval === "month" || interval === "year")
    ? formatMoney(amount) : null;
  const date = cancelsAt ?? (trial ? trialEndsAt : null) ?? renewalDate;
  const day = date && Number.isFinite(Date.parse(date))
    ? new Date(date).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : null;

  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-lg font-semibold tracking-tight sm:text-xl">{name} plan</h3>
        <span className={`rounded-full px-3 py-1 text-[13px] font-medium ${cancelsAt ? "bg-amber-500/10 text-amber-200" : trial ? "bg-blue-400/10 text-blue-200" : "bg-emerald-500/10 text-emerald-300"}`}>
          {cancelsAt ? "Canceled" : trial ? "Free trial" : "Active"}
        </span>
      </div>
      {cancelsAt ? (
        <p className="mt-2 text-[15px] leading-[22px] text-amber-200 sm:text-base">
          Your plan is canceled.{day && ` You can keep using it until ${day}.`}
          {!owner && " The team owner can resume it."}
        </p>
      ) : (
        <>
          {day && <p className="mt-2 text-[15px] leading-[22px] sm:text-base">{trial ? "Your trial ends" : "Your plan renews on"} {day}.</p>}
          {price && <p className="mt-2 text-pretty text-sm text-white/75">
            {trial ? <>Your first charge is <strong className="text-white">{price}</strong>, then {price} each {interval}.</> : <>{price} each {interval}</>}
          </p>}
        </>
      )}
      {owner && (
        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <button type="button" onClick={() => onManage()} disabled={busy} className={cancelsAt ? primary : `${secondary} bg-white/5 font-semibold hover:bg-white/10`}>
            {busy ? "Opening…" : cancelsAt ? "Resume plan" : "Manage or cancel plan"}
          </button>
          {plan === "creator" && (
            <button type="button" onClick={() => onManage("change_plan")} disabled={busy} className={`${secondary} font-medium hover:bg-white/5`}>
              Upgrade to Team
            </button>
          )}
        </div>
      )}
    </div>
  );
}
