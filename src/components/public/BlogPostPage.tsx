import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";
import { LogoLink } from "@/components/LogoLink";
import { SignupNote } from "@/components/public/EnglishOnly";
import { Rich } from "@/components/public/Rich";
import { formatPostDate, postPath, type PostMeta } from "@/lib/blog";
import { DEFAULT_LOCALE, LOCALE_INFO, localePath, type Locale } from "@/lib/i18n/locales";
import type { BlogMessages } from "@/lib/i18n/messages/en/blog";
import type { CommonMessages } from "@/lib/i18n/messages/en/common";

/**
 * One article (/blog/<slug>) in any language. `children` is its text. It has no language menu:
 * each language has its own articles.
 */
export function BlogPostPage({ locale, common, t, post, children }: {
  locale: Locale; common: CommonMessages; t: BlogMessages["post"]; post: PostMeta; children: ReactNode;
}) {
  const to = (href: string) => localePath(locale, href);
  const url = `https://clipdash.org${postPath(post.slug, locale)}`;

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "Article",
            headline: post.title,
            description: post.description,
            datePublished: post.date,
            dateModified: post.updated ?? post.date,
            author: {
              "@type": "Organization",
              name: "Clip Dash",
              url: "https://clipdash.org",
            },
            publisher: {
              "@type": "Organization",
              name: "Clip Dash",
              url: "https://clipdash.org",
            },
            mainEntityOfPage: {
              "@type": "WebPage",
              "@id": url,
            },
            keywords: post.tags.join(", "),
            ...(locale !== DEFAULT_LOCALE && { url, inLanguage: LOCALE_INFO[locale].htmlLang }),
          }),
        }}
      />
      {/* Nav */}
      <nav className="relative z-10 border-b border-white/5">
        <div className="mx-auto max-w-3xl px-4 py-3 sm:px-6 sm:py-4 flex items-center justify-between">
          <LogoLink className="min-w-0 [&_img]:max-h-8 [&_img]:object-contain sm:[&_img]:max-h-10 " homeHref={to("/")} />
          <Link
            href={to("/login?mode=signup")}
            className="inline-flex min-h-11 items-center rounded-full bg-white px-4 py-3 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
          >
            {common.getStarted}
          </Link>
        </div>
      </nav>

      {/* Article */}
      <article className="relative z-10 mx-auto max-w-3xl px-5 pt-4 pb-16 sm:px-6 sm:pt-8">
        {/* Back */}
        <Link href={to("/blog")} className="inline-flex items-center gap-1.5 text-sm text-white/60 hover:text-white/90 transition-colors mb-4 min-h-11">
          <ArrowLeft className="w-4 h-4" weight="bold" />
          {t.allArticles}
        </Link>

        {/* Tags */}
        <div className="flex flex-wrap gap-2 mb-3">
          {post.tags.map((tag) => (
            <span
              key={tag}
              className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-white/60"
            >
              {tag}
            </span>
          ))}
        </div>

        {/* Title */}
        <h1 className="text-balance text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight leading-tight text-white">
          {post.title}
        </h1>

        {/* Meta */}
        <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-white/10 pb-5 mb-6 text-xs text-white/70 sm:text-sm">
          <time dateTime={post.date}>{formatPostDate(post.date, locale)}</time>
          {post.updated && post.updated !== post.date && (
            <>
              <span>·</span>
              <span>
                <Rich text={t.updated} values={{ date: <time dateTime={post.updated}>{formatPostDate(post.updated, locale)}</time> }} />
              </span>
            </>
          )}
          <span>·</span>
          <span>{post.readTime}</span>
        </div>

        {/* Content */}
        {children}

        {/* CTA */}
        <div className="mt-16 rounded-2xl border border-blue-500/20 bg-blue-500/[0.05] p-8 text-center">
          <h2 className="text-xl sm:text-2xl font-bold">{t.cta.title}</h2>
          <p className="mt-3 text-white/60 text-sm max-w-md mx-auto">
            {t.cta.text}
          </p>
          <Link
            href={to("/login?mode=signup")}
            className="mt-6 inline-block rounded-full bg-white px-8 py-3 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
          >
            {t.cta.button}
          </Link>
          {locale !== DEFAULT_LOCALE && <p className="mt-3 text-xs text-white/60">{common.cardNote}</p>}
          <SignupNote common={common} />
        </div>
      </article>

      {/* Footer */}
      <footer className="relative z-10 border-t border-white/5">
        <div className="mx-auto max-w-3xl px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-sm text-white/60">&copy; {new Date().getFullYear()} Clip Dash</div>
          <div className="flex items-center gap-6 text-sm text-white/60">
            <Link href={to("/blog")} className="hover:text-white/90 transition-colors">{common.footer.blog}</Link>
            <Link href={to("/support")} className="hover:text-white/90 transition-colors">{common.footer.support}</Link>
            <Link href={to("/login?mode=signup")} className="hover:text-white/90 transition-colors">{common.getStarted}</Link>
          </div>
        </div>
      </footer>
    </main>
  );
}
