// Run: node --test scripts/test-i18n-pages.mjs
// The public pages in every language: same text on both sides, addresses that point at each other,
// links that stay in the language, and the bar that offers the visitor's own language.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import * as mdx from "@mdx-js/mdx";
import matter from "gray-matter";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import { loadTs, root } from "./harness.mjs";
import { FRENCH_SPACE_MISSING, WRONG_VOICE } from "./languageRules.mjs";

const ORIGIN = "https://clipdash.org";
const e = React.createElement;
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value)); // Values from the test sandbox have their own Object

const L = loadTs("src/lib/i18n/locales.ts");
const { PLATFORM_KEYS } = loadTs("src/lib/platformPages.ts");
const { getMessages } = loadTs("src/lib/i18n/messages/index.ts");
const others = L.LOCALES.filter((locale) => locale !== L.DEFAULT_LOCALE);

let segment = null; // What the router says the first part of the address is
const mocks = {
  react: React,
  "react/jsx-runtime": jsxRuntime,
  "next/link": { __esModule: true, default: ({ children, ...props }) => e("a", props, children) },
  "next/script": { __esModule: true, default: ({ strategy: _, ...props }) => e("script", props) },
  "next/navigation": { notFound() { throw new Error("NOT_FOUND"); }, useSelectedLayoutSegment: () => segment },
  "@phosphor-icons/react/dist/ssr": new Proxy({}, { get: () => () => null }),
  "@/app/login/supabaseClient": { supabase: { auth: {} } },
  "@/components/AppNav": { AppNav: () => null },
  "next/og": { ImageResponse: class { constructor(element) { this.element = element; } } },
  "@mdx-js/mdx": mdx,
  "remark-frontmatter": { __esModule: true, default: remarkFrontmatter },
  "remark-gfm": { __esModule: true, default: remarkGfm },
  "gray-matter": matter,
  fs,
  path,
};
const load = (file, options) => loadTs(file, { mocks, ...options });
const { getAllPosts, postPath, formatPostDate } = load("src/lib/blog.ts"); // The real articles

/** Every text in a message tree as [key path, text or null]. */
function leaves(value, at = "") {
  if (value === null || typeof value === "string") return [[at, value]];
  return Object.entries(value).flatMap(([key, child]) => leaves(child, at ? `${at}.${key}` : key));
}

/** Route files: the folder of a language has one file per page, for the same English address. */
const ROUTES = [
  { file: "page.tsx", path: "/", params: {} },
  { file: "platforms/page.tsx", path: "/platforms", params: {} },
  ...PLATFORM_KEYS.map((platform) => ({ file: "platforms/[platform]/page.tsx", path: `/platforms/${platform}`, params: { platform } })),
  { file: "support/page.tsx", path: "/support", params: {} },
  { file: "blog/page.tsx", path: "/blog", params: {} },
];
const routeFile = (locale, file) => `src/app/${locale === L.DEFAULT_LOCALE ? "" : `${locale}/`}${file}`;
const loaded = new Map();
const rendered = new Map();
for (const locale of L.LOCALES) for (const r of ROUTES) {
  rendered.set(locale + r.path, await prepareRoute(locale, r));
}
function route(locale, r) { return rendered.get(locale + r.path); }

async function prepareRoute(locale, { file, params }) {
  const name = routeFile(locale, file);
  if (!loaded.has(name)) loaded.set(name, load(name));
  const page = loaded.get(name);
  const element = file.includes("[platform]") ? await page.default({params:Promise.resolve(params)}) : e(page.default,{params});
  return {
    metadata: plain(page.metadata ?? await page.generateMetadata({ params:Promise.resolve(params) })),
    html: () => renderToStaticMarkup(element),
  };
}

// ── Text ─────────────────────────────────────────────────────────────────────

test("every language has the same texts, with the same places to fill and the same numbers", () => {
  const english = new Map(leaves(getMessages("en")));
  // Notes that only make sense outside the English pages.
  const extra = /^(common\.(englishOnly|notFound)|home\.pricing\.currencyNote|blog\.list\.moreInEnglish)(\.|$)/;
  // 1,000 / 1.000 / 1 000 are the same number.
  const numbers = (text) => (text.replace(/(\d)[.,\u00a0\u202f](\d{3})(?!\d)/g, "$1$2").match(/\d+(?:[.:]\d+)?/g) ?? []).sort();
  // "7–11pm" on the 24-hour clock most languages use. Spanish keeps a.m. and p.m.
  const hour24 = (hour, half) => String((Number(hour) % 12) + (half === "pm" ? 12 : 0));
  const clock24 = (text) => text
    .replace(/(\d+)–(\d+)(am|pm)/g, (_, from, to, half) => `${hour24(from, half)}–${hour24(to, half)}`)
    .replace(/(\d+)(am|pm)/g, (_, hour, half) => hour24(hour, half));
  const places = (text) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const locale of others) {
    const translated = new Map(leaves(getMessages(locale)));
    const keys = (map) => [...map.keys()].filter((key) => !extra.test(key)).sort();
    assert.deepEqual(keys(translated), keys(english), locale);
    for (const [key, text] of translated) {
      if (extra.test(key)) { assert.ok(text?.trim(), `${locale} ${key} is empty`); continue; }
      const original = english.get(key);
      assert.equal(text === null, original === null, `${locale} ${key}`);
      if (text === null) continue;
      assert.ok(text.trim(), `${locale} ${key} is empty`);
      assert.deepEqual(places(text), places(original), `${locale} ${key}`);
      assert.deepEqual(numbers(text), numbers(locale === "es" ? original : clock24(original)), `${locale} ${key}: ${text}`);
    }
  }
});

test("no sentence was left in English", () => {
  const english = new Map(leaves(getMessages("en")));
  for (const locale of others) {
    const same = leaves(getMessages(locale)).filter(([key, text]) => text !== null && text === english.get(key) && text.split(/\s+/).length > 3);
    assert.deepEqual(same, [], locale);
  }
});

test("each language speaks to the reader in its own way", () => {
  assert.deepEqual(Object.keys(WRONG_VOICE).sort(), [...others].sort(), "Say in languageRules.mjs how the new language must not sound");
  for (const locale of others) {
    assert.deepEqual(leaves(getMessages(locale)).filter(([, text]) => text && WRONG_VOICE[locale].test(text)), [], locale);
  }
});

test("French puts a space that doesn't break before : ; ! ? and %", () => {
  const wrong = leaves(getMessages("fr")).filter(([, text]) => text && FRENCH_SPACE_MISSING.test(text));
  assert.deepEqual(wrong, []);
});

test("prices are written the way each language writes them, and say they are in US dollars", () => {
  const { formatPrice } = loadTs("src/lib/planPrices.ts");
  const written = Object.fromEntries(L.LOCALES.map((locale) => [locale, formatPrice(locale, "9.99").replaceAll("\u00a0", " ")]));
  assert.deepEqual(written, { en: "$9.99", es: "US$9.99", pt: "US$ 9,99", fr: "9,99 $US", de: "9,99 $" });
  for (const locale of others) {
    assert.match(getMessages(locale).home.pricing.currencyNote, /USD/, locale);
    const html = route(locale, ROUTES[0]).html();
    assert.ok(html.includes(formatPrice(locale, "9.99")) && html.includes(formatPrice(locale, "19.99")), locale);
  }
});

// ── Addresses ────────────────────────────────────────────────────────────────

test("a language goes once, right after the domain, and only on pages that exist in it", () => {
  assert.equal(L.localePath("es", "/"), "/es");
  assert.equal(L.localePath("es", "/#pricing"), "/es#pricing");
  assert.equal(L.localePath("es", "/platforms/youtube"), "/es/platforms/youtube");
  assert.equal(L.localePath("es", "/support?tab=submit"), "/es/support?tab=submit");
  assert.equal(L.localePath("es", "/blog"), "/es/blog");
  for (const same of ["#how", "/login?mode=signup", "/blog/a-post", "/terms", "/platforms/nope", "https://x.com/", "/es/platforms"]) {
    assert.equal(L.localePath("es", same), same);
  }
  for (const page of L.TRANSLATED_PATHS) assert.equal(L.localePath("en", page), page);
});

test("the tests cover every translated page", () => {
  assert.deepEqual(ROUTES.map((r) => r.path).sort(), plain(L.TRANSLATED_PATHS).sort());
});

test("each page names its own address and links to every language, itself included, both ways", () => {
  for (const r of ROUTES) {
    const expected = { "x-default": r.path };
    for (const locale of L.LOCALES) expected[L.LOCALE_INFO[locale].hreflang] = L.localePath(locale, r.path);
    for (const locale of L.LOCALES) {
      const { alternates } = route(locale, r).metadata;
      assert.equal(alternates.canonical, L.localePath(locale, r.path), `${locale} ${r.path}`);
      // Equal sets on every page mean every link has its return link.
      assert.deepEqual(alternates.languages, expected, `${locale} ${r.path}`);
    }
  }
});

test("translated pages have their own title, description and link preview", () => {
  for (const r of ROUTES) {
    const english = route("en", r).metadata;
    for (const locale of others) {
      const m = route(locale, r).metadata;
      const title = m.title.absolute ?? m.title;
      assert.ok(title && m.description, r.path);
      assert.notEqual(title, english.title);
      assert.notEqual(m.description, english.description);
      assert.ok(m.openGraph.title.startsWith(title));
      assert.equal(m.openGraph.locale, L.LOCALE_INFO[locale].ogLocale);
      assert.equal(m.openGraph.url, L.localePath(locale, r.path));
      for (const image of [m.openGraph.images[0].url, m.twitter.images[0]]) assert.equal(image, `/${locale}/opengraph-image`);
      assert.ok(fs.existsSync(path.join(root, `src/app/${locale}/opengraph-image.tsx`)));
    }
  }
});

test("the sitemap lists every translated page once, with its languages", () => {
  const { default: sitemap } = load("src/app/sitemap.ts");
  const entries = plain(sitemap());
  const urls = entries.map((entry) => entry.url);
  assert.equal(new Set(urls).size, urls.length);
  const absolute = (p) => (p === "/" ? ORIGIN : ORIGIN + p);
  for (const page of L.TRANSLATED_PATHS) {
    const languages = Object.fromEntries(Object.entries(L.languageAlternates(page)).map(([lang, p]) => [lang, absolute(p)]));
    for (const locale of L.LOCALES) {
      const entry = entries.find(({ url }) => url === absolute(L.localePath(locale, page)));
      if (page === "/support" && locale === "en" && !entry) continue; // The English one was never listed
      assert.deepEqual(entry?.alternates?.languages, languages, `${locale} ${page}`);
    }
  }
  // Pages that exist in English only stay as they were.
  for (const page of ["/privacy", "/terms"]) {
    assert.equal(entries.find(({ url }) => url === ORIGIN + page).alternates, undefined, page);
  }
  // Every article is listed with its date, and without languages: it is not a translation.
  for (const locale of L.LOCALES) for (const post of getAllPosts(locale)) {
    const entry = entries.find(({ url }) => url === ORIGIN + postPath(post.slug, locale));
    assert.equal(entry?.lastModified, post.updated ?? post.date, `${locale} ${post.slug}`);
    assert.equal(entry.alternates, undefined, `${locale} ${post.slug}`);
  }
});

test("a new page is either translated or listed here as English only", () => {
  // The app behind the login, plus pages that stay in English on purpose (see AGENTS.md).
  const englishOnly = [
    "ai-clips", "analytics", "approve", "auth", "bio", "calendar", "comments", "competitors", "dashboard", "data-deletion",
    "drafts", "drop", "invites", "link-in-bio", "login", "oauth", "onboarding", "posted", "privacy", "reset-password", "scheduled", "settings",
    "terms", "upload", "uploads", "welcome",
  ];
  const skip = new Set(["admin", "api", ...L.LOCALES, ...englishOnly]);
  const hasPage = (dir) => fs.readdirSync(path.join(root, "src/app", dir), { recursive: true }).some((f) => /(^|[\\/])page\.(tsx|mdx)$/.test(f));
  const pages = fs.readdirSync(path.join(root, "src/app"), { withFileTypes: true }).filter((d) => d.isDirectory() && !skip.has(d.name) && hasPage(d.name));
  const missing = pages.map((d) => `/${d.name}`).filter((page) => !L.TRANSLATED_PATHS.includes(page));
  assert.deepEqual(missing, [], "Public page in English only. Add its translations (AGENTS.md says how), or list it here if it stays in English.");
});

// ── Pages ────────────────────────────────────────────────────────────────────

/** The attributes of every link in a page. */
const links = (html) => [...html.matchAll(/<a\s([^>]*)>/g)].map(([, attrs]) => ({
  href: /href="([^"]*)"/.exec(attrs)?.[1].replaceAll("&amp;", "&"),
  lang: /hrefLang="([^"]*)"/i.exec(attrs)?.[1],
}));

const englishOnly = /^\/(login|dashboard|terms|privacy)(\?|$)/;

test("links on a translated page stay in its language wherever the page exists", () => {
  for (const locale of others) for (const r of ROUTES) {
    const found = links(route(locale, r).html());
    assert.ok(found.length > 3, r.path);
    for (const { href, lang } of found) {
      if (!href.startsWith("/")) continue; // Outside links, mail and anchors
      const [page] = href.split(/[?#]/);
      if (lang) {
        const other = L.LOCALES.find((l) => L.LOCALE_INFO[l].hreflang === lang);
        assert.equal(href, L.localePath(other, r.path), `${r.path}: language menu`);
        continue;
      }
      const known = L.TRANSLATED_PATHS.some((p) => L.localePath(locale, p) === page) || getAllPosts(locale).some((post) => postPath(post.slug, locale) === page);
      assert.ok(known || englishOnly.test(href), `${locale} ${r.path} links to ${href}`);
      // Coming back from the sign-in page keeps the language too.
      const back = new URL(href, ORIGIN).searchParams.get("redirect");
      if (back?.startsWith("/support")) assert.fail(`${href} comes back in English`);
    }
  }
});

test("English pages link to English pages, apart from the language menu", () => {
  for (const r of ROUTES) {
    const found = links(route("en", r).html());
    for (const { href, lang } of found) if (!lang) assert.ok(!others.includes(href.split(/[/?#]/)[1]), `${r.path}: ${href}`);
  }
});

test("every page has a language menu that marks the current language", () => {
  for (const locale of L.LOCALES) for (const r of ROUTES) {
    const html = route(locale, r).html();
    const label = getMessages(locale).common.languageLabel;
    const menu = [...html.matchAll(new RegExp(`<nav aria-label="${label}"[\\s\\S]*?</nav>`, "g"))];
    assert.equal(menu.length, 1, `${locale} ${r.path}`);
    assert.deepEqual(links(menu[0][0]).map((l) => l.href), plain(L.LOCALES.map((other) => L.localePath(other, r.path))));
    assert.match(menu[0][0], new RegExp(`hrefLang="${L.LOCALE_INFO[locale].hreflang}" aria-current="page"`, "i"));
  }
});

test("translated pages say which links and buttons lead to English", () => {
  for (const locale of others) {
    const { linkSuffix, signupNote } = getMessages(locale).common.englishOnly;
    const escape = (text) => text.replaceAll("'", "&#x27;");
    const home = route(locale, ROUTES[0]).html();
    for (const page of ["terms", "privacy"]) {
      const link = new RegExp(`<a [^>]*href="/${page}"[^>]*>([\\s\\S]*?)</a>`).exec(home)[1];
      assert.ok(link.includes(escape(linkSuffix)), `${locale} ${page}`);
    }
    // The blog is in every language, and links to the English one because it has more articles.
    assert.ok(home.includes(`href="/${locale}/blog" class="hover:text-white/90 transition-colors">${getMessages(locale).common.footer.blog}</a>`), locale);
    const more = /<a href="\/blog"[^>]*>([\s\S]*?)<\/a>/.exec(route(locale, ROUTES.find((x) => x.path === "/blog")).html())[1];
    assert.ok(more.includes(escape(getMessages(locale).blog.list.moreInEnglish)) && more.includes(escape(linkSuffix)), locale);
    for (const r of ROUTES.filter((x) => x.path !== "/support")) assert.ok(route(locale, r).html().includes(escape(signupNote)), `${locale} ${r.path}`);
  }
});

test("the top bar's buttons are short enough for a phone", () => {
  for (const locale of L.LOCALES) {
    const { signIn, getStarted } = getMessages(locale).common;
    assert.ok(signIn.length + getStarted.length <= 20, `${locale}: ${signIn} / ${getStarted}`);
  }
});

test("the questions for search engines are in the language of the page", () => {
  for (const locale of L.LOCALES) {
    const html = route(locale, ROUTES[0]).html();
    const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
    assert.equal(data["@type"], "FAQPage");
    assert.deepEqual(data.mainEntity.map((q) => q.name), Object.values(getMessages(locale).home.faq.items).map((item) => item.q));
  }
});

test("<html lang> and the product data follow the first part of the address", () => {
  const { HtmlRoot, OnEnglishPages } = load("src/components/public/RouteLanguage.tsx");
  const at = (value, ...element) => { segment = value; try { return renderToStaticMarkup(e(...element)); } finally { segment = null; } };
  for (const locale of others) {
    assert.equal(at(locale, HtmlRoot), `<html lang="${L.LOCALE_INFO[locale].htmlLang}"><head></head></html>`);
    assert.equal(at(locale, OnEnglishPages, null, "English"), "");
    const layout = load(`src/app/${locale}/layout.tsx`).default;
    const html = renderToStaticMarkup(e(layout, null, "PAGE"));
    assert.ok(html.endsWith("PAGE"));
    const data = JSON.parse(/<script [^>]*>([\s\S]*?)<\/script>/.exec(html)[1]);
    assert.equal(data.description, getMessages(locale).site.schemaDescription);
    assert.equal(data.offers.price, "9.99");
  }
  for (const other of [null, "platforms", "login", "estate", "ptah"]) {
    assert.equal(at(other, HtmlRoot), '<html lang="en"><head></head></html>');
    assert.equal(at(other, OnEnglishPages, null, "English"), "English");
  }
  const layout = read("src/app/layout.tsx");
  assert.match(layout, /<HtmlRoot>/);
  assert.match(layout, /<OnEnglishPages><SoftwareSchema locale="en"/);
  assert.doesNotMatch(layout, /headers\(|cookies\(|force-dynamic/); // These would make every page dynamic
});

test("browser code never imports the text of every language at once", () => {
  for (const file of fs.readdirSync(path.join(root, "src"), { recursive: true }).filter((f) => f.endsWith(".tsx"))) {
    const text = read(path.join("src", file));
    if (/^\s*"use client"/.test(text)) assert.doesNotMatch(text, /import \{ getMessages|from "@\/lib\/i18n\/messages"/, file);
  }
});

// ── Blog articles ────────────────────────────────────────────────────────────

/** Every article as { locale, post, page (its route file), params }. */
const articles = L.LOCALES.flatMap((locale) => {
  const page = load(`src/app/${locale === L.DEFAULT_LOCALE ? "" : `${locale}/`}blog/[slug]/page.tsx`);
  return getAllPosts(locale).map((post) => ({ locale, post, page, params: { slug: post.slug } }));
});
const translatedArticles = articles.filter(({ locale }) => locale !== L.DEFAULT_LOCALE);
const jsonLd = (html) => JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);

test("the article list of each language shows its own articles, newest first", () => {
  const list = ROUTES.find((r) => r.path === "/blog");
  for (const locale of L.LOCALES) {
    const posts = getAllPosts(locale);
    assert.ok(posts.length > 0, `${locale} has no articles`);
    const found = links(route(locale, list).html()).map((l) => l.href).filter((href) => /\/blog\/./.test(href));
    assert.deepEqual(found, plain(posts.map((post) => postPath(post.slug, locale))), locale);
    assert.deepEqual(plain(posts.map((post) => post.date)), plain(posts.map((post) => post.date)).sort().reverse(), locale);
  }
});

test("an article names its own address and no other language", async () => {
  for (const { locale, post, page, params } of translatedArticles) {
    const url = `/${locale}/blog/${post.slug}`;
    const m = plain(await page.generateMetadata({ params:Promise.resolve(params) }));
    assert.equal(postPath(post.slug, locale), url);
    assert.deepEqual(m.alternates, { canonical: url });
    assert.equal(m.openGraph.url, url);
    assert.equal(m.openGraph.locale, L.LOCALE_INFO[locale].ogLocale);
    // Naming a picture here would replace the one drawn for the article.
    assert.ok(!m.openGraph.images && !m.twitter.images, url);
    assert.ok(plain(page.generateStaticParams()).some(({ slug }) => slug === post.slug), url);
  }
});

test("articles are drawn in their language, with links that stay in it", async () => {
  for (const { locale, post, page, params } of translatedArticles) {
    const { common, blog } = getMessages(locale);
    const html = renderToStaticMarkup(await page.default({ params }));
    const escape = (text) => text.replaceAll("'", "&#x27;");
    const found = links(html);
    assert.ok(found.some((l) => l.href === `/${locale}/blog`) && found.some((l) => l.href === "/login?mode=signup"));
    for (const { href, lang } of found) {
      assert.equal(lang, undefined, "An article has no language menu");
      if (href.startsWith("/")) assert.ok(href.split(/[/?#]/)[1] === locale || englishOnly.test(href), `${locale} ${post.slug} links to ${href}`);
    }
    for (const text of [blog.post.allArticles, blog.post.cta.button, common.cardNote, common.englishOnly.signupNote, formatPostDate(post.date, locale), post.readTime]) {
      assert.ok(html.includes(escape(text)), `${locale} ${post.slug}: ${text}`);
    }
    const data = jsonLd(html);
    assert.equal(data.inLanguage, L.LOCALE_INFO[locale].htmlLang);
    assert.equal(data.url, `${ORIGIN}/${locale}/blog/${post.slug}`);
    assert.equal(data.mainEntityOfPage["@id"], data.url);
  }
});

test("English articles keep their metadata and show no notes about English", async () => {
  const { post, page, params } = articles.find(({ locale }) => locale === L.DEFAULT_LOCALE);
  const { title, description } = post;
  assert.deepEqual(plain(await page.generateMetadata({ params:Promise.resolve(params) })), {
    title, description,
    openGraph: { title, description, type: "article", publishedTime: post.date },
    twitter: { card: "summary_large_image", title, description },
  });
  const html = renderToStaticMarkup(await page.default({ params }));
  assert.ok(!html.includes(getMessages("en").common.cardNote));
  const data = jsonLd(html);
  assert.equal(data.inLanguage, undefined);
  assert.equal(data.mainEntityOfPage["@id"], `${ORIGIN}/blog/${post.slug}`);
});

test("dates are written the way each language writes them", () => {
  const written = Object.fromEntries(L.LOCALES.map((locale) => [locale, formatPostDate("2026-12-01", locale)]));
  assert.deepEqual(written, {
    en: "December 1, 2026", es: "1 de diciembre de 2026", pt: "1 de dezembro de 2026", fr: "1 décembre 2026", de: "1. Dezember 2026",
  });
});

test("each article has its own picture for shared links, in its language", async () => {
  for (const { locale, post, params } of articles) {
    const image = load(`src/app/${locale === L.DEFAULT_LOCALE ? "" : `${locale}/`}blog/[slug]/opengraph-image.tsx`);
    assert.ok(plain(image.generateStaticParams()).some(({ slug }) => slug === post.slug));
    assert.equal(image.alt, getMessages(locale).blog.post.shareImageAlt);
    const drawn = renderToStaticMarkup((await image.default({ params:Promise.resolve(params) })).element);
    for (const text of [post.title, getMessages(locale).site.shareImageTagline]) {
      assert.ok(drawn.includes(renderToStaticMarkup(text)), `${locale} ${post.slug}`);
    }
  }
});

test("an article that doesn't exist, or is in another language, gets the not-found page", async () => {
  const english = getAllPosts()[0].slug;
  for (const locale of others) {
    const page = load(`src/app/${locale}/blog/[slug]/page.tsx`);
    for (const slug of ["nope", english, "../en", `${locale}/nope`]) {
      await assert.rejects(page.default({ params: { slug } }), /NOT_FOUND/, `${locale} ${slug}`);
      assert.equal((await page.generateMetadata({ params: Promise.resolve({ slug }) })).title, getMessages(locale).common.notFound.title);
    }
  }
  const englishPage = load("src/app/blog/[slug]/page.tsx");
  for (const { locale, post } of translatedArticles) for (const slug of [post.slug, `${locale}/${post.slug}`]) {
    if (getAllPosts().some((p) => p.slug === slug)) continue;
    await assert.rejects(englishPage.default({ params: { slug } }), /NOT_FOUND/, slug);
  }
});

// ── The bar ──────────────────────────────────────────────────────────────────

test("the bar offers a language only on English pages, to browsers that put it before English", () => {
  const { offeredLocale } = loadTs("src/lib/i18n/languageBar.ts");
  const ask = (browserLanguages, over = {}) => offeredLocale({ pageLocale: "en", browserLanguages, dismissed: false, ...over });
  assert.equal(ask(["es-MX", "es", "en-US"]), "es");
  assert.equal(ask(["ES"]), "es");
  assert.equal(ask(["pt-BR", "pt", "en"]), "pt");
  assert.equal(ask(["pt-PT"]), "pt");
  assert.equal(ask(["fr-CA", "en-CA"]), "fr");
  assert.equal(ask(["de-AT", "es", "en"]), "de");
  assert.equal(ask(["it-IT", "es", "en"]), "es"); // We have no Italian, and Spanish comes before English
  assert.equal(ask(["en-US", "es-MX"]), null);
  assert.equal(ask(["it-IT", "ja"]), null);
  assert.equal(ask(["en-GB", "de"]), null);
  assert.equal(ask([]), null);
  assert.equal(ask(["es-MX"], { dismissed: true }), null);
  assert.equal(ask(["es-MX"], { pageLocale: "es" }), null);
});

test("closing the bar is remembered, and a browser that blocks storage doesn't break it", () => {
  const { dismissLanguageBar, languageBarDismissed } = loadTs("src/lib/i18n/languageBar.ts");
  const kept = new Map();
  const works = () => ({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) });
  assert.equal(languageBarDismissed(works), false);
  dismissLanguageBar(works);
  assert.equal(languageBarDismissed(works), true);
  const blocked = () => { throw new Error("SecurityError"); };
  dismissLanguageBar(blocked);
  assert.equal(languageBarDismissed(blocked), false);
});

test("the bar and the menu never send anyone anywhere on their own", () => {
  for (const file of ["LanguageBar", "LanguageMenu", "RouteLanguage"]) {
    assert.doesNotMatch(read(`src/components/public/${file}.tsx`), /useRouter|redirect|location\.(href|assign|replace)\s*[=(]|router\./, file);
  }
  assert.doesNotMatch(read("src/proxy.ts"), /accept-language/i);
});

test("the bar is not in the server's HTML and sits on top of the page, so nothing moves", () => {
  const { LanguageBar } = load("src/components/public/LanguageBar.tsx");
  assert.equal(renderToStaticMarkup(e(LanguageBar, { locale: "en", path: "/" })), "");
  assert.match(read("src/components/public/LanguageBar.tsx"), /className="fixed /);
});

test("a wrong address under a language gets that language's not-found page", () => {
  for (const locale of others) {
    const page = load(`src/app/${locale}/[...rest]/page.tsx`);
    assert.throws(() => page.default(), /NOT_FOUND/);
    assert.ok(links(renderToStaticMarkup(e(load(`src/app/${locale}/not-found.tsx`).default))).some((l) => l.href === `/${locale}`));
  }
});
