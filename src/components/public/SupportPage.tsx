"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/app/login/supabaseClient";
import { CaretDown, CheckCircle, ChatCircleDots } from "@phosphor-icons/react/dist/ssr";
import { AppNav } from "@/components/AppNav";
import { LogoLink } from "@/components/LogoLink";
import { LanguageBar } from "@/components/public/LanguageBar";
import { LanguageMenu } from "@/components/public/LanguageMenu";
import { Rich } from "@/components/public/Rich";
import { DEFAULT_LOCALE, LOCALE_INFO, localePath, type Locale } from "@/lib/i18n/locales";
import type { CommonMessages } from "@/lib/i18n/messages/en/common";
import type { SupportMessages } from "@/lib/i18n/messages/en/support";
import { fill } from "@/lib/i18n/text";
import { formatPrice, PLAN_PRICES } from "@/lib/planPrices";

const SUPPORT_EMAIL = "support@clipdash.org";

type SupportTab = "faq" | "submit" | "tickets" | "articles";
type TicketType = "bug" | "question" | "billing" | "feature";
type TicketStatus = "open" | "in_progress" | "resolved";

type Ticket = {
  id: string;
  subject: string;
  type: TicketType;
  status: TicketStatus;
  description: string;
  reply_message: string | null;
  created_at: string;
  updated_at: string;
};

// ── HELPERS ───────────────────────────────────────────────────────────────────

/** English pages keep the date format of the browser. */
function formatDate(iso: string, locale: Locale) {
  try {
    return new Date(iso).toLocaleDateString(locale === DEFAULT_LOCALE ? undefined : LOCALE_INFO[locale].htmlLang, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}

const STATUS_STYLES: Record<TicketStatus, string> = {
  open: "border-amber-500/20 bg-amber-500/10 text-amber-300",
  in_progress: "border-blue-500/20 bg-blue-500/10 text-blue-300",
  resolved: "border-emerald-500/20 bg-emerald-500/10 text-emerald-300",
};

// ── PAGE ──────────────────────────────────────────────────────────────────────

/** The support page in any language. */
export function SupportPage({ locale, common, t }: { locale: Locale; common: CommonMessages; t: SupportMessages }) {
  const [tab, setTab] = useState<SupportTab>("faq");
  const [token, setToken] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null); // null until the session is read

  // FAQ accordion
  const [openItem, setOpenItem] = useState<string | null>(null);

  // Article expand
  const [openArticle, setOpenArticle] = useState<string | null>(null);

  // Submit form
  const [ticketType, setTicketType] = useState<TicketType>("question");
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketDescription, setTicketDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Tickets
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [expandedTicket, setExpandedTicket] = useState<string | null>(null);

  useEffect(() => {
    async function init() {
      const { data: auth } = await supabase.auth.getSession();
      setSignedIn(Boolean(auth.session));
      setToken(auth.session?.access_token ?? null);

      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab") as SupportTab | null;
      if (tabParam && ["faq", "submit", "tickets", "articles"].includes(tabParam)) {
        setTab(tabParam);
      }
    }
    init();
  }, []);

  useEffect(() => {
    if (tab === "tickets" && token) {
      loadTickets();
    }
  }, [tab, token]);

  async function loadTickets() {
    if (!token) return;
    setTicketsLoading(true);
    try {
      const res = await fetch("/api/support/tickets", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.ok) setTickets(json.tickets ?? []);
    } catch {}
    setTicketsLoading(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/support/tickets", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          type: ticketType,
          subject: ticketSubject,
          description: ticketDescription,
        }),
      });
      const json = await res.json();
      if (json.ok) {
        setSubmitSuccess(true);
        setTicketSubject("");
        setTicketDescription("");
        setTicketType("question");
      } else {
        setSubmitError(json.error || t.form.failed);
      }
    } catch {
      setSubmitError(t.form.failedTryAgain);
    }
    setSubmitting(false);
  }

  const signedOut = signedIn === false;
  const tabs: { id: SupportTab; label: string }[] = signedOut
    ? [
        { id: "faq", label: t.tabs.faq },
        { id: "submit", label: t.tabs.contact },
        { id: "articles", label: t.tabs.articles },
      ]
    : [
        { id: "faq", label: t.tabs.faq },
        { id: "submit", label: t.tabs.submit },
        { id: "tickets", label: t.tabs.tickets },
        { id: "articles", label: t.tabs.articles },
      ];
  const emailLink = (
    <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-blue-300 underline underline-offset-2 hover:text-blue-200">
      {SUPPORT_EMAIL}
    </a>
  );
  const signedOutText = tab === "tickets" ? t.signedOut.tickets : t.signedOut.submit;
  const prices = {
    creatorPrice: formatPrice(locale, PLAN_PRICES.creator.monthly),
    teamPrice: formatPrice(locale, PLAN_PRICES.team.monthly),
  };

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#050505] text-white">
      {signedIn ? (
        <AppNav />
      ) : (
        <nav aria-label={common.mainNavLabel} className="relative z-10 border-b border-white/[0.06]">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
            <LogoLink className="flex items-center" homeHref={localePath(locale, "/")} />
            <Link
              href={localePath(locale, "/login")}
              className={`flex h-11 items-center rounded-full border border-white/10 bg-white/5 px-5 text-sm font-medium text-white/80 transition-colors hover:bg-white/10 ${signedOut ? "" : "invisible"}`}
            >
              {t.signIn}
            </Link>
          </div>
        </nav>
      )}

      <div className="relative z-10 mx-auto max-w-5xl px-6 pb-20 pt-10">

        {/* Page header */}
        <section className="mb-8 rounded-3xl border border-white/10 bg-white/[0.03] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.35)] backdrop-blur-xl sm:p-8">
          <div className="mb-5 flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full border border-blue-400/30 bg-blue-400/10 px-3 py-1 font-medium text-blue-300">{t.supportBadge}</span>
            <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 font-medium text-white/60">{t.helpCenterBadge}</span>
          </div>
          <div className="flex items-start gap-3">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">{t.title}</h1>
              <p className="mt-2 text-sm text-white/60 sm:text-base">
                {signedOut ? t.subtitleSignedOut : t.subtitleSignedIn}
              </p>
              {signedOut && (
                <p className="mt-3 text-sm text-white/80">
                  <Rich text={t.emailPrompt} values={{ email: emailLink }} />
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Tab selector */}
        <div className="mb-6 flex flex-wrap gap-1.5 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-1.5">
          {tabs.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              aria-current={tab === item.id ? "page" : undefined}
              className={`rounded-xl px-4 py-2 text-sm font-medium transition-all ${
                tab === item.id
                  ? "bg-white text-black shadow-sm"
                  : "text-white/60 hover:text-white/90"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* ── FAQ TAB ── */}
        {tab === "faq" && (
          <div className="space-y-4">
            {Object.entries(t.faq).map(([catKey, cat]) => (
              <div key={catKey} className="rounded-2xl border border-white/[0.07] bg-white/[0.02] overflow-hidden">
                <div className="px-5 py-3 border-b border-white/[0.05]">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-white/60">
                    {cat.category}
                  </span>
                </div>
                <div className="divide-y divide-white/[0.05]">
                  {Object.entries<{ q: string; a: string }>(cat.items).map(([itemKey, item]) => {
                    const key = `${catKey}:${itemKey}`;
                    const isOpen = openItem === key;
                    return (
                      <button
                        key={key}
                        aria-expanded={isOpen}
                        onClick={() => setOpenItem(isOpen ? null : key)}
                        className="w-full text-left px-5 py-4 hover:bg-white/[0.02] transition-colors"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <span className="text-sm font-medium text-white/85">{item.q}</span>
                          <CaretDown
                            className={`mt-0.5 h-4 w-4 shrink-0 text-white/30 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
                            weight="bold"
                          />
                        </div>
                        {isOpen && (
                          <p className="mt-3 text-sm text-white/55 leading-relaxed">{fill(item.a, prices)}</p>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ── SIGNED OUT: tickets belong to an account, email works for everyone ── */}
        {signedOut && (tab === "submit" || tab === "tickets") && (
          <div className="mx-auto max-w-2xl rounded-2xl border border-white/[0.07] bg-white/[0.02] p-6">
            <h2 className="text-base font-semibold text-white">
              {signedOutText.title}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-white/70">
              <Rich text={signedOutText.text} values={{ email: emailLink }} />
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-white/90"
              >
                {t.signedOut.writeEmail}
              </a>
              <Link
                href={`/login?redirect=${encodeURIComponent(localePath(locale, `/support?tab=${tab}`))}`}
                className="rounded-full border border-white/10 bg-white/5 px-5 py-2.5 text-sm font-medium text-white/80 transition-colors hover:bg-white/10"
              >
                {signedOutText.signIn}
              </Link>
            </div>
          </div>
        )}

        {/* ── SUBMIT TICKET TAB ── */}
        {tab === "submit" && signedIn && (
          <div className="mx-auto max-w-2xl">
            {submitSuccess ? (
              <div role="status" className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] p-6 text-center">
                <div className="mb-3 flex justify-center">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full border border-emerald-400/20 bg-emerald-400/10">
                    <CheckCircle className="h-5 w-5 text-emerald-400" weight="duotone" />
                  </div>
                </div>
                <p className="font-semibold text-white">{t.submitted.title}</p>
                <p className="mt-1.5 text-sm text-white/60">
                  {t.submitted.text}
                </p>
                <div className="mt-5 flex justify-center gap-3">
                  <button
                    onClick={() => { setSubmitSuccess(false); setTab("tickets"); }}
                    className="rounded-full border border-white/10 bg-white/5 px-5 py-2.5 text-sm font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white/90"
                  >
                    {t.submitted.viewTickets}
                  </button>
                  <button
                    onClick={() => setSubmitSuccess(false)}
                    className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-white/90"
                  >
                    {t.submitted.submitAnother}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-6 space-y-5">
                <h2 className="text-base font-semibold text-white">{t.form.title}</h2>

                {submitError && (
                  <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/[0.08] px-4 py-3 text-sm text-red-300">
                    {submitError}
                  </div>
                )}

                <div className="space-y-1.5">
                  <p id="ticket-type" className="block text-xs font-medium text-white/60">{t.form.type}</p>
                  <div role="group" aria-labelledby="ticket-type" className="flex flex-wrap gap-2">
                    {(["question", "bug", "billing", "feature"] as TicketType[]).map((type) => (
                      <button
                        key={type}
                        type="button"
                        aria-pressed={ticketType === type}
                        onClick={() => setTicketType(type)}
                        className={`rounded-full border px-4 py-2 text-sm transition-all ${
                          ticketType === type
                            ? "border-white/20 bg-white/10 text-white"
                            : "border-white/10 bg-white/[0.03] text-white/60 hover:border-white/15 hover:text-white/90"
                        }`}
                      >
                        {t.ticketTypes[type]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="ticket-subject" className="block text-xs font-medium text-white/60">{t.form.subject}</label>
                  <input
                    id="ticket-subject"
                    type="text"
                    value={ticketSubject}
                    onChange={(e) => setTicketSubject(e.target.value.slice(0, 200))}
                    placeholder={t.form.subjectPlaceholder}
                    className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm text-white placeholder-white/50 focus:border-white/20 focus:outline-none"
                  />
                  <p className="text-right text-[11px] text-white/60">{ticketSubject.length}/200</p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="ticket-description" className="block text-xs font-medium text-white/60">{t.form.description}</label>
                  <textarea
                    id="ticket-description"
                    value={ticketDescription}
                    onChange={(e) => setTicketDescription(e.target.value.slice(0, 5000))}
                    placeholder={t.form.descriptionPlaceholder}
                    rows={7}
                    className="w-full resize-none rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-white placeholder-white/50 focus:border-white/20 focus:outline-none"
                  />
                  <p className="text-right text-[11px] text-white/60">{ticketDescription.length}/5000</p>
                </div>

                <button
                  type="submit"
                  disabled={submitting || !ticketSubject.trim() || !ticketDescription.trim()}
                  className="w-full rounded-xl bg-white py-3 text-sm font-semibold text-black transition-colors hover:bg-white/90 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {submitting ? t.form.submitting : t.form.submit}
                </button>
                <p className="text-center text-xs text-white/60"><Rich text={t.form.preferEmail} values={{ email: emailLink }} /></p>
              </form>
            )}
          </div>
        )}

        {/* ── MY TICKETS TAB ── */}
        {tab === "tickets" && signedIn && (
          <div>
            {ticketsLoading ? (
              <div className="space-y-3">
                {[...Array(3)].map((_, i) => (
                  <div key={i} className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
                    <div className="flex items-center gap-2 mb-3">
                      <div className="h-5 w-16 animate-pulse rounded-full bg-white/[0.06]" />
                      <div className="h-5 w-20 animate-pulse rounded-full bg-white/[0.04]" />
                    </div>
                    <div className="h-4 w-64 animate-pulse rounded bg-white/[0.06]" />
                    <div className="mt-2 h-3 w-32 animate-pulse rounded bg-white/[0.03]" />
                  </div>
                ))}
              </div>
            ) : tickets.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.07] bg-white/[0.02] px-6 py-16 text-center">
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04]">
                  <ChatCircleDots className="h-5 w-5 text-white/30" weight="duotone" />
                </div>
                <p className="font-semibold text-white">{t.tickets.emptyTitle}</p>
                <p className="mt-1.5 max-w-xs text-sm text-white/60">
                  {t.tickets.emptyText}
                </p>
                <button
                  onClick={() => setTab("submit")}
                  className="mt-5 rounded-full border border-white/10 bg-white/[0.04] px-5 py-2.5 text-sm font-medium text-white/60 transition-colors hover:bg-white/[0.08] hover:text-white/80"
                >
                  {t.tickets.submitTicket}
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {tickets.map((ticket) => {
                  const isExpanded = expandedTicket === ticket.id;
                  return (
                    <div
                      key={ticket.id}
                      className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4 hover:border-white/[0.12] transition-colors"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${STATUS_STYLES[ticket.status]}`}>
                            {t.ticketStatuses[ticket.status]}
                          </span>
                          <span className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-white/60">
                            {t.ticketTypes[ticket.type]}
                          </span>
                        </div>
                        <span className="shrink-0 text-xs text-white/60">{formatDate(ticket.created_at, locale)}</span>
                      </div>

                      <p className="mt-2 text-sm font-medium text-white/90">{ticket.subject}</p>

                      <button
                        onClick={() => setExpandedTicket(isExpanded ? null : ticket.id)}
                        className="mt-2 text-xs text-white/60 hover:text-white/90 transition-colors"
                      >
                        {isExpanded ? t.tickets.hideDetails : t.tickets.showDetails}
                      </button>

                      {isExpanded && (
                        <div className="mt-3 space-y-3">
                          <p className="text-sm text-white/60 leading-relaxed whitespace-pre-wrap">
                            {ticket.description}
                          </p>
                          {ticket.reply_message && (
                            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] px-4 py-3">
                              <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400 mb-1.5">{t.tickets.reply}</p>
                              <p className="text-sm text-emerald-200/80 leading-relaxed whitespace-pre-wrap">
                                {ticket.reply_message}
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── ARTICLES TAB ── */}
        {tab === "articles" && (
          <div className="grid gap-3 sm:grid-cols-2">
            {Object.entries(t.articles).map(([key, article], idx) => {
              const isOpen = openArticle === key;
              return (
                <div
                  key={key}
                  className={`rounded-2xl border border-white/[0.07] bg-white/[0.02] p-5 transition-all hover:border-white/[0.12] hover:bg-white/[0.035] ${isOpen ? "sm:col-span-2" : ""}`}
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenArticle(isOpen ? null : key)}
                    className="flex w-full items-start justify-between gap-3 text-left"
                  >
                    <div className="min-w-0">
                      <div className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold text-white/60 mb-2">
                        {String(idx + 1).padStart(2, "0")}
                      </div>
                      <p className="text-sm font-semibold text-white/90 leading-snug">{article.title}</p>
                      <p className="mt-1 text-xs text-white/60 leading-relaxed">{article.excerpt}</p>
                      <p className="mt-2 text-[11px] text-white/60">{article.readTime}</p>
                    </div>
                    <CaretDown
                      className={`mt-1 h-4 w-4 shrink-0 text-white/25 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
                      weight="bold"
                    />
                  </button>

                  {isOpen && (
                    <div className="mt-4 border-t border-white/[0.05] pt-4">
                      <div className="text-sm text-white/60 leading-relaxed whitespace-pre-wrap">
                        {article.content}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      <footer className="relative z-10 border-t border-white/5">
        <div className="mx-auto flex max-w-5xl justify-center px-6 py-8">
          <LanguageMenu locale={locale} path="/support" label={common.languageLabel} />
        </div>
      </footer>
      <LanguageBar locale={locale} path="/support" />
    </main>
  );
}
