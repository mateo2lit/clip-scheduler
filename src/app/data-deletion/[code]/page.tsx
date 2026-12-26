import type { Metadata } from "next";
import Link from "next/link";
import { LogoLink } from "@/components/LogoLink";
import { readDeletionReceipt } from "@/lib/deletionReceipt";

export const metadata: Metadata = {
  title: "Data deletion request",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const APP_NAMES = { facebook: "Facebook", instagram: "Instagram" } as const;

/** Where Meta sends someone who asks about their data deletion request (see /api/account/delete). */
export default async function DataDeletionStatusPage(props: { params: Promise<{ code: string }> }) {
  const params = await props.params;
  const receipt = readDeletionReceipt(params.code);
  const app = receipt ? APP_NAMES[receipt.app] : "";

  return (
    <div className="min-h-screen bg-[#050505] text-white">
      <header className="border-b border-white/[0.06]">
        <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
          <LogoLink className="inline-flex items-center" />
        </div>
      </header>
      <div className="mx-auto max-w-2xl px-6 py-12">
        <h1 className="text-3xl font-semibold tracking-tight">Data deletion request</h1>
        <div className="mt-6 space-y-4 rounded-3xl border border-white/10 bg-white/[0.03] p-6 text-sm leading-relaxed text-white/70 sm:p-8">
          {!receipt && <p>We don&apos;t recognise this confirmation code. Check that you opened the full link.</p>}

          {receipt && (
            <p>
              We received your request from {app} on{" "}
              {receipt.at.toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" })}.
            </p>
          )}
          {receipt?.deleted && (
            <p className="text-white">
              Done. Your {app} connection was deleted from Clip Dash, including the access we had to your account.
            </p>
          )}
          {receipt && !receipt.deleted && (
            <>
              <p className="text-white">
                Nothing was deleted, because we found no Clip Dash connection that matches your {app} account.
              </p>
              <p>
                It may already have been removed. If you still see the account in Clip Dash, disconnect it under
                Settings, or email us and we&apos;ll delete it for you.
              </p>
            </>
          )}
          {receipt && (
            <p>
              This covers your {app} connection only. To delete a whole Clip Dash account, use Delete account in
              Settings. Questions? Email{" "}
              <a className="text-white underline" href="mailto:privacy@clipdash.org">privacy@clipdash.org</a>.
            </p>
          )}
          {receipt && <p className="break-all text-white/60">Confirmation code: {params.code}</p>}
        </div>
        <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-white/60">
          <Link href="/" className="transition-colors hover:text-white/90">
            Back to home
          </Link>
          <Link href="/privacy" className="transition-colors hover:text-white/90">
            Privacy policy
          </Link>
        </div>
      </div>
    </div>
  );
}
