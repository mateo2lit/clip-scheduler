import Link from "next/link";
import { LogoLink } from "@/components/LogoLink";
import { EnglishSuffix, SignupNote } from "@/components/public/EnglishOnly";
import { LanguageBar } from "@/components/public/LanguageBar";
import { LanguageMenu } from "@/components/public/LanguageMenu";
import { formatPostDate, postPath, type PostMeta } from "@/lib/blog";
import { DEFAULT_LOCALE, LOCALE_INFO, localePath, type Locale } from "@/lib/i18n/locales";
import type { BlogMessages } from "@/lib/i18n/messages/en/blog";
import type { CommonMessages } from "@/lib/i18n/messages/en/common";

/** The list of articles (/blog) in any language. `posts` are the articles of that language. */
export function BlogPage({ locale, common, t, posts }: {
  locale: Locale; common: CommonMessages; t: BlogMessages["list"]; posts: PostMeta[];
}) {
  const to = (href: string) => localePath(locale, href);

  return (
    <main className="min-h-screen bg-[#050505] text-white">
      {/* Nav */}
      <nav className="relative z-10 border-b border-white/5">
        <div className="mx-auto max-w-4xl px-4 py-3 sm:px-6 sm:py-4 flex items-center justify-between">
          <LogoLink className="min-w-0 [&_img]:max-h-8 [&_img]:object-contain sm:[&_img]:max-h-10 " homeHref={to("/")} />
          <Link
            href={to("/login?mode=signup")}
            className="inline-flex min-h-11 items-center rounded-full bg-white px-4 py-3 text-sm font-semibold text-black hover:bg-white/90 transition-colors"
          >
            {common.getStarted}
          </Link>
        </div>
      </nav>

      {/* Header */}
      <section className="relative z-10 mx-auto max-w-4xl px-5 pt-9 pb-6 sm:px-6 sm:pt-12 sm:pb-8">
        <h1 className="text-4xl sm:text-5xl font-bold tracking-tight">{t.title}</h1>
        <p className="mt-3 text-base leading-relaxed text-white/70 sm:text-lg max-w-2xl">
          {t.subtitle}
        </p>
      </section>

      {/* Post list */}
      <section className="relative z-10 mx-auto max-w-4xl px-5 pb-16 sm:px-6">
        <div className="divide-y divide-white/10 border-y border-white/10">
          {posts.map((post) => (
            <Link
              key={post.slug}
              href={postPath(post.slug, locale)}
              className="group block py-5 sm:py-6"
            >
              <div className="flex flex-wrap gap-2 mb-2">
                {post.tags.slice(0, 1).map((tag) => (
                  <span
                    key={tag}
                    className="text-xs font-semibold tracking-wide text-blue-200"
                  >
                    {tag}
                  </span>
                ))}
              </div>
              <h2 className="text-lg sm:text-xl font-semibold tracking-tight group-hover:text-blue-200 transition-colors">
                {post.title}
              </h2>
              <p className="mt-2 text-sm text-white/60 leading-relaxed line-clamp-2">{post.description}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-white/60">
                <time dateTime={post.date}>{formatPostDate(post.date, locale)}</time>
                <span>·</span>
                <span>{post.readTime}</span>
              </div>
            </Link>
          ))}
        </div>

        {/* The English blog has more articles */}
        {t.moreInEnglish && (
          <p className="mt-10 text-center text-sm text-white/60">
            <a
              href={localePath(DEFAULT_LOCALE, "/blog")}
              hrefLang={LOCALE_INFO[DEFAULT_LOCALE].hreflang}
              className="underline underline-offset-4 decoration-white/30 hover:text-white/90 transition-colors"
            >
              {t.moreInEnglish}
              <EnglishSuffix common={common} />
            </a>
          </p>
        )}
      </section>

      {/* Footer */}
      <footer className="relative z-10 border-t border-white/5">
        <div className="mx-auto max-w-4xl px-6 py-8">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="text-sm text-white/60">&copy; {new Date().getFullYear()} Clip Dash</div>
            <div className="flex items-center gap-6 text-sm text-white/60">
              <Link href={to("/")} className="hover:text-white/90 transition-colors">{common.footer.home}</Link>
              <Link href={to("/support")} className="hover:text-white/90 transition-colors">{common.footer.support}</Link>
              <Link href={to("/login?mode=signup")} className="hover:text-white/90 transition-colors">{common.getStarted}</Link>
            </div>
          </div>
          <SignupNote common={common} className="mt-3 text-center sm:text-right" />
          <div className="mt-6 flex justify-center">
            <LanguageMenu locale={locale} path="/blog" label={common.languageLabel} />
          </div>
        </div>
      </footer>
      <LanguageBar locale={locale} path="/blog" />
    </main>
  );
}
