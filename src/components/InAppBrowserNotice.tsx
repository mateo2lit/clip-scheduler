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
export function InAppBrowserNotice({ mode, children }: { mode: "login" | "signup"; children: React.ReactNode }) {
  const [found, setFound] = useState<InAppBrowser | null>();
  const [link, setLink] = useState<{ url: string; copied: boolean } | null>(null);

  // The server doesn't know the browser, so this is decided once the page is open.
  useEffect(() => {
    const inApp = inAppBrowser(navigator.userAgent);
    setFound(inApp);
    if (inApp) track("in_app_browser", { app: inApp.app ?? "other" });
  }, []);

  // Reserve the Google row until we know it can be used.
  if (found === undefined) return <div aria-hidden="true" className="mt-6 h-20" />;
  if (!found) return children;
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
    <div className="mt-6 rounded-xl border border-amber-300/20 bg-amber-300/[0.04] p-4 text-sm text-amber-100">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex-1 basis-40">
          <span className="block font-medium">Want to use Google?</span>{" "}
          Open this page in {found.openIn}.
        </p>
        <button
          type="button"
          onClick={onCopy}
          className="min-h-11 rounded-full border border-white/15 px-4 font-medium text-white hover:bg-white/10"
        >
          Copy link
        </button>
      </div>
      <div role="status">
        {link?.copied && <p className="mt-2">Copied. Now open {found.openIn} and paste it.</p>}
        {link && !link.copied && (
          <>
            <p className="mt-2">Couldn&apos;t copy it. Press and hold the link to copy it yourself.</p>
            <p className="mt-1 select-all break-all rounded-xl bg-black/30 px-3 py-2 text-white">{link.url}</p>
          </>
        )}
      </div>
    </div>
  );
}
