"use client";

// Google Analytics, on every page but the ones src/lib/analyticsPages.ts leaves out. Decided in the
// browser, because the root layout does not know the address. Those pages are always opened with a full
// page load, so a script from an earlier page never comes along.
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Script from "next/script";
import { analyticsAllowed } from "@/lib/analyticsPages";

import { cookies as en } from "@/lib/i18n/messages/en/cookies";
import { cookies as es } from "@/lib/i18n/messages/es/cookies";
import { cookies as pt } from "@/lib/i18n/messages/pt/cookies";
import { cookies as fr } from "@/lib/i18n/messages/fr/cookies";
import { cookies as de } from "@/lib/i18n/messages/de/cookies";
import { rememberSignupSource } from "@/lib/signupSource";

const copy = { en, es, pt, fr, de };
const preference = "clipdash:analytics";
type Choice = "yes" | "no" | null;
function saved(): Choice {
  try {
    const value = localStorage.getItem(preference);
    if (value === "yes" || value === "no") return value;
  } catch {}
  return null;
}

// Keep the initialized tag available for a future opt-in without navigating
// away from an upload or a draft in this tab.
let pausedTag: ((...args:unknown[])=>void) | undefined;
function enable() {
  const browser=window as any;
  browser["ga-disable-G-JMCPTQSXGB"]=false;
  if(!browser.gtag && pausedTag)browser.gtag=pausedTag;
  rememberSignupSource();
}

function disable() {
  const browser = window as any;
  browser["ga-disable-G-JMCPTQSXGB"] = true;
  if(typeof browser.gtag==="function")pausedTag=browser.gtag;
  browser.gtag = undefined;
  if(Array.isArray(browser.dataLayer))browser.dataLayer.length=0;
  try { localStorage.removeItem("clipdash:signup-source"); } catch {}
  const domains = ["", location.hostname, "clipdash.org"];
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.trim().split("=")[0];
    if (!/^_ga(?:_[A-Za-z0-9]+)?$/.test(name)) continue;
    for (const domain of domains) {
      document.cookie = name + "=; Max-Age=0; Path=/" + (domain ? "; Domain=" + domain : "");
    }
  }
}

export function Analytics({ imprint = false }: { imprint?: boolean }) {
  const pathname = usePathname();
  const locale = pathname?.split("/")[1] as keyof typeof copy;
  const [settings, title, detail, accept, decline, privacy] = Object.hasOwn(copy,locale) ? copy[locale] : en;
  const [ready,setReady] = useState(false);
  const [editing,setEditing] = useState(false);
  const [choice,setChoice] = useState<Choice>(null);
  const [on,setOn] = useState(false);

  useEffect(() => {
    const allowed = analyticsAllowed(window.location.pathname, window.location.search);
    const sync = () => {
      const next = saved();
      setChoice(next);
      setReady(allowed);
      setOn(allowed && next === "yes");
      if (allowed && next === "yes") {
        enable();
      } else if (next !== "yes") disable();
    };
    sync();
    const changed = (event: StorageEvent) => {
      if (event.key === preference || event.key === null) {
        sync();
      }
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [pathname]);

  function choose(value: Exclude<Choice,null>) {
    try { localStorage.setItem(preference,value); } catch {}
    setChoice(value);
    setEditing(false);
    if (value === "no") {
      disable();
      setOn(false);
      return;
    }
    enable();
    setOn(true);
  }

  if (!ready) return null;
  // Keep the form, editor and sticky scheduling controls usable before a choice.
  // Analytics stays off until acceptance, including when storage is unavailable.
  const inStudio = pathname === "/ai-clips" || pathname?.startsWith("/ai-clips/");
  const placement = inStudio
    ? "mx-auto my-3 w-[calc(100%-1.5rem)]"
    : "fixed inset-x-3 bottom-3 z-[150] max-h-[90dvh] overflow-auto sm:left-auto sm:right-5 sm:bottom-5";
  const action = "min-h-11 rounded-xl border border-white/30 bg-white/10 px-3 text-sm font-semibold hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-violet-300";
  return <>
    {choice && !editing ? (
      <div className="flex flex-wrap justify-center gap-4 bg-[#0d0d0f] px-4 py-2 text-xs text-white/75">
        <button type="button" className="min-h-8 underline" data-choice="edit" onClick={() => setEditing(true)}>{settings}</button>
        {imprint && <a className="self-center underline" href="/de/impressum">Impressum</a>}
      </div>
    ) : (
      <section aria-labelledby="cookie-title" className={placement + " max-w-md rounded-2xl border border-white/20 bg-[#171621] p-5 text-white shadow-2xl"}>
        <h2 id="cookie-title" className="font-semibold">{title}</h2>
        <p className="mt-2 text-sm leading-relaxed text-white/80">{detail}{" "}
          <a href="/privacy" className="underline">{privacy}</a>
          {imprint && <> · <a href="/de/impressum" className="underline">Impressum</a></>}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <button type="button" data-choice="no" className={action} onClick={() => choose("no")}>{decline}</button>
          <button type="button" data-choice="yes" className={action} onClick={() => choose("yes")}>{accept}</button>
        </div>
      </section>
    )}
    {on && choice === "yes" && <Tags />}
  </>;
}

function Tags() {
  return (
    <>
      <Script src="https://www.googletagmanager.com/gtag/js?id=G-JMCPTQSXGB" strategy="afterInteractive" />
      <Script id="gtag-init" strategy="afterInteractive">{`
        if (!window["ga-disable-G-JMCPTQSXGB"]) {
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
        }
      `}</Script>
    </>
  );
}
