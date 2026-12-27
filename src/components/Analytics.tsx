"use client";

// Google Analytics, on every page but the ones src/lib/analyticsPages.ts leaves out. Decided in the
// browser, because the root layout does not know the address. Those pages are always opened with a full
// page load, so a script from an earlier page never comes along.
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Script from "next/script";
import { analyticsAllowed } from "@/lib/analyticsPages";

export function Analytics() {
  const pathname = usePathname();
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (analyticsAllowed(window.location.pathname, window.location.search)) setOn(true);
  }, [pathname]);
  if (!on) return null;
  return (
    <>
      <Script src="https://www.googletagmanager.com/gtag/js?id=G-JMCPTQSXGB" strategy="afterInteractive" />
      <Script id="gtag-init" strategy="afterInteractive">{`
        window.dataLayer = window.dataLayer || [];
        function gtag(){dataLayer.push(arguments);}
        gtag('js', new Date());
        gtag('config', 'G-JMCPTQSXGB', {
          campaign_source: new URLSearchParams(window.location.search).get('utm_source') || undefined,
          campaign_medium: new URLSearchParams(window.location.search).get('utm_medium') || undefined,
          campaign_name: new URLSearchParams(window.location.search).get('utm_campaign') || undefined,
          campaign_term: new URLSearchParams(window.location.search).get('utm_term') || undefined,
          campaign_content: new URLSearchParams(window.location.search).get('utm_content') || undefined
        });
      `}</Script>
    </>
  );
}
