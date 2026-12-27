import Link from "next/link";
import { CalendarBlank, Plus } from "@phosphor-icons/react/dist/ssr";
import { PostsTabs } from "./AppNav";
import { PLATFORM_LABELS, PlatformIcon } from "./PlatformIcon";

export function PostsHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="mb-6">
      <PostsTabs />
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-[28px] font-semibold leading-[34px] tracking-tight sm:text-4xl sm:leading-[42px]">{title}</h1>
        <div className="flex items-center gap-2">
          <Link href="/calendar" aria-label="Calendar" title="Calendar"
            className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full border border-white/15 bg-white/5 text-sm text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 sm:px-4">
            <CalendarBlank className="h-5 w-5" /><span className="hidden sm:inline">Calendar</span>
          </Link>
          <Link href="/uploads" className="flex min-h-12 items-center gap-1 rounded-full bg-gradient-to-r from-blue-400 to-purple-400 px-3 text-sm font-semibold text-black hover:from-blue-300 hover:to-purple-300 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-300 sm:px-5">
            <Plus className="h-4 w-4" weight="bold" /> New post
          </Link>
        </div>
      </div>
      <div className="mt-3 flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-white/65 empty:hidden">{children}</div>
    </header>
  );
}

export function PostSectionHeading({ label, count }: { label: string; count: number }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 font-semibold">
      {label}
      <span className="rounded-full bg-white/[0.07] px-2 py-0.5 text-xs font-medium tabular-nums text-white/65">{count}</span>
    </h2>
  );
}

export function providerLabel(provider: string | null) {
  return provider ? PLATFORM_LABELS[provider.toLowerCase()] || provider : "Unknown";
}

export function ProviderIcon({ provider, className = "h-4 w-4" }: { provider: string | null; className?: string }) {
  return <PlatformIcon provider={provider?.toLowerCase() ?? ""} className={`shrink-0 ${className}`} />;
}

export const thumbnailSize = "h-16 w-16 shrink-0 rounded-xl border border-white/10 object-cover sm:h-[74px] sm:w-[112px]";
