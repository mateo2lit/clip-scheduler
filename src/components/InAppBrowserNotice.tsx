"use client";

import { useEffect, useState } from "react";
import { inAppBrowser, linkToOpenElsewhere, type InAppBrowser } from "@/lib/inAppBrowser";
import { track } from "@/lib/funnel";

/** Copies text, also in the older browsers some apps use. False when the browser refuses. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  const box = document.createElement("textarea");
  box.value = text;
  box.style.position = "fixed";
  box.style.opacity = "0";
  document.body.appendChild(box);
  box.select();
  let copied = false;
  try { copied = document.execCommand("copy"); } catch {}
  box.remove();
  return copied;
}

/** Shown on the sign-in page inside Instagram, TikTok and other apps, where Google sign-in is refused. */
export function InAppBrowserNotice({ mode }: { mode: "login" | "signup" }) {
  const [found, setFound] = useState<InAppBrowser | null>(null);
  const [link, setLink] = useState<{ url: string; copied: boolean } | null>(null);

  // The server doesn't know the browser, so this is decided once the page is open.
  useEffect(() => {
    const inApp = inAppBrowser(navigator.userAgent);
    setFound(inApp);
    if (inApp) track("in_app_browser", { app: inApp.app ?? "other" });
  }, []);

  if (!found) return null;
  return <InAppBrowserMessage found={found} link={link} onCopy={async () => {
    const url = linkToOpenElsewhere(window.location.href, mode);
    setLink({ url, copied: await copyText(url) });
  }} />;
}

export function InAppBrowserMessage({ found, link, onCopy }: {
  found: InAppBrowser;
  link: { url: string; copied: boolean } | null;
  onCopy: () => void;
}) {
  return (
    <div className="mt-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100">
      <p className="font-semibold">Open this page in {found.openIn}</p>
      <p className="mt-1">
        You&apos;re in {found.app ? `${found.app}'s` : "another app's"} browser, and Google doesn&apos;t allow sign-in here.
        Copy the link and paste it in {found.openIn}. Signing in with your email works here too.
      </p>
      <button
        type="button"
        onClick={onCopy}
        className="mt-3 min-h-[44px] w-full rounded-full bg-amber-300 px-5 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-amber-200"
      >
        Copy link
      </button>
      <div role="status">
        {link?.copied && <p className="mt-2">Copied. Now open {found.openIn} and paste it.</p>}
        {link && !link.copied && (
          <>
            <p className="mt-2">Couldn&apos;t copy it. Press and hold the link to copy it yourself:</p>
            <p className="mt-1 select-all break-all rounded-lg bg-black/30 px-3 py-2 text-white">{link.url}</p>
          </>
        )}
      </div>
    </div>
  );
}
