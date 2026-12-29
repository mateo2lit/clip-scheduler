// A sign-in from an AI app that we stopped before anyone was asked anything. Only fixed texts, chosen
// by ?reason=: nothing from the request is ever shown.
import Link from "next/link";
import { notFound } from "next/navigation";
import { WarningCircle } from "@phosphor-icons/react/dist/ssr";
import { signInEnabled } from "@/lib/oauth/config";
import { errorTextFor } from "@/lib/oauth/errorTexts";

export const dynamic = "force-dynamic";

export default async function ConnectErrorPage(props: { searchParams: Promise<{ reason?: string | string[] }> }) {
  const searchParams = await props.searchParams;
  if (!signInEnabled()) notFound();
  const { title, text } = errorTextFor(searchParams.reason);
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#050505] px-4 py-10 text-white">
      <div className="w-full max-w-lg text-center">
        <img src="/logo.svg" alt="ClipDash" className="mx-auto mb-8 h-10 w-auto" />
        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-6 sm:p-8">
          <WarningCircle className="mx-auto h-9 w-9 text-amber-300" weight="duotone" />
          <h1 className="mt-4 text-xl font-semibold">{title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-white/70">{text}</p>
          <div className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm">
            <Link href="/settings?tab=api" className="text-white/80 underline underline-offset-4 hover:text-white">Open Settings</Link>
            <Link href="/support" className="text-white/80 underline underline-offset-4 hover:text-white">Get help</Link>
          </div>
        </div>
      </div>
    </main>
  );
}
