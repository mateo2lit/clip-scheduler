// Run: node --test scripts/test-blog-content.mjs
//
// Every blog article, in every language, must compile the way src/components/public/routes/blogPost.tsx
// compiles it, and published copy must match what the product does: a card is asked for at checkout,
// YouTube links can't be imported, and AI Clips makes at most 10 clips from an uploaded file or a Twitch link.

import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import matter from "gray-matter";
import { evaluate } from "@mdx-js/mdx";
import * as runtime from "react/jsx-runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import { loadTs, root } from "./harness.mjs";
import { FRENCH_SPACE_MISSING, WRONG_VOICE } from "./languageRules.mjs";

const { DEFAULT_LOCALE, LOCALES, TRANSLATED_PATHS, localePath } = loadTs("src/lib/i18n/locales.ts");
const blogDir = join(root, "src/content/blog");
const readPosts = (dir) => (existsSync(dir) ? readdirSync(dir) : [])
  .filter((f) => f.endsWith(".mdx"))
  .map((file) => ({ file, slug: file.replace(/\.mdx$/, ""), ...matter(readFileSync(join(dir, file), "utf8")) }));

/** The English articles. */
const posts = readPosts(blogDir);
/** The articles of the other languages, each written for its own language. */
const others = LOCALES.filter((locale) => locale !== DEFAULT_LOCALE);
const otherPosts = others.flatMap((locale) => readPosts(join(blogDir, locale)).map((post) => ({ ...post, locale, file: `${locale}/${post.file}` })));
/** What a visitor reads, without the addresses of links. */
const words = ({ data, content }) => [data.title, data.description, data.readTime, ...data.tags, content.replace(/\]\([^)]*\)/g, "]").replace(/https?:\/\/\S+/g, "")].join("\n\n");

test("every language has at least one article, and every folder is a language", () => {
  assert.ok(posts.length > 0);
  for (const locale of others) assert.ok(otherPosts.some((post) => post.locale === locale), `Nothing in src/content/blog/${locale}`);
  const folders = readdirSync(blogDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  assert.deepEqual(folders.filter((name) => !others.includes(name)), []);
});

test("every article compiles, renders, and has complete frontmatter", async () => {
  for (const { file, slug, data, content } of [...posts, ...otherPosts]) {
    assert.equal(data.slug, slug, `${file}: slug must match the file name`);
    for (const key of ["title", "description", "date", "readTime"]) assert.ok(data[key], `${file}: missing ${key}`);
    assert.ok(Array.isArray(data.tags), `${file}: tags must be a list`);
    if (file.includes("/")) assert.ok(data.tags.length > 0, `${file}: missing tags`);
    for (const key of ["date", "updated"]) {
      if (data[key]) assert.match(String(data[key]), /^\d{4}-\d{2}-\d{2}$/, `${file}: ${key}`);
    }
    const { default: Content } = await evaluate(content, { ...runtime, remarkPlugins: [remarkFrontmatter, remarkGfm] });
    const html = renderToStaticMarkup(createElement(Content));
    assert.ok(html.length > 500, `${file}: rendered almost nothing`);
    // A malformed table is left in the page as plain text with pipes.
    assert.doesNotMatch(html, /<p>\|/, `${file}: a table did not render`);
  }
});

test("table rows have as many cells as their header", () => {
  const cells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").length;
  for (const { file, content } of [...posts, ...otherPosts]) {
    let header = null;
    for (const line of content.split(/\r?\n/)) {
      if (!line.trim().startsWith("|")) { header = null; continue; }
      header ??= cells(line);
      assert.equal(cells(line), header, `${file}: ${line}`);
    }
  }
});

test("internal article links point at articles that exist", () => {
  const slugs = new Set(posts.map((p) => p.slug));
  for (const { file, content } of posts) {
    for (const [, slug] of content.matchAll(/\]\(\/blog\/([a-z0-9-]+)\)/g)) assert.ok(slugs.has(slug), `${file}: /blog/${slug}`);
  }
});

test("links in the other languages' articles go to pages that exist, in the same language", () => {
  for (const { file, locale, content } of otherPosts) {
    const pages = new Set([
      ...TRANSLATED_PATHS.map((page) => localePath(locale, page)),
      ...otherPosts.filter((post) => post.locale === locale).map((post) => `/${locale}/blog/${post.slug}`),
    ]);
    for (const [, target] of content.matchAll(/\]\(\s*([^)\s]+)/g)) {
      const own = target.replace(/^https?:\/\/(www\.)?clipdash\.org(?=\/|$)/, "") || "/";
      if (/^(https?:|mailto:|#)/.test(own)) continue;
      assert.ok(pages.has(own.split(/[?#]/)[0]), `${file}: ${target}`);
    }
  }
});

test("each article speaks to the reader in the way of its language", () => {
  for (const post of otherPosts) {
    const found = WRONG_VOICE[post.locale].exec(words(post));
    assert.equal(found, null, `${post.file}: "${found?.[0].trim()}"`);
  }
});

test("French articles put a space that doesn't break before : ; ! ? and %", () => {
  for (const post of otherPosts.filter(({ locale }) => locale === "fr")) {
    const wrong = words(post).split("\n").filter((line) => FRENCH_SPACE_MISSING.test(line));
    assert.deepEqual(wrong, [], post.file);
  }
});

/** Per language: a promise that no card is asked for, and a free plan. "There is no free plan" is fine. */
const NOT_FREE = {
  es: [
    /(sin|no (necesitas|hace falta|se (pide|necesita|requiere)|pedimos|requiere|te pedimos)) ((dar|poner|usar|agregar|ingresar|registrar) )?((una|tu|ninguna|la) )?tarjeta/iu,
    /(?<!(^|\P{L})(no|sin|ningún)(?!\p{L})[^.\n]{0,30})((plan|versión|cuenta) (gratis|gratuit[oa])|gratis para siempre)/iu,
  ],
  pt: [
    /(sem|não (precisa|é preciso|é necessário|pedimos|pede|exige|exigimos)( de| ter| informar| cadastrar)*) ((um|o|seu|nenhum) )?cartão/iu,
    /(?<!(^|\P{L})(não|sem|nenhum|nenhuma)(?!\p{L})[^.\n]{0,30})((plano|versão|conta) (grátis|gratuit[oa])|grátis para sempre)/iu,
  ],
  fr: [
    /(sans|aucune|pas besoin de|pas de) (carte|CB)(?!\p{L})/iu,
    /(?<!(^|\P{L})(pas|aucune?|sans|ni)(?!\p{L})[^.\n]{0,30})((formule|version|offre|compte|plan|abonnement) gratuite?|gratuit à vie)(?!\p{L})/iu,
  ],
  de: [
    /(ohne|keine) ((Angabe|Eingabe) (einer|deiner) )?(Kredit)?karte(?!\p{L})/iu,
    /(?<!(^|\P{L})(kein\p{L}*|nicht|ohne)(?!\p{L})[^.\n]{0,30})((kostenlose[rnms]? |Gratis-?)(Plan|Tarif|Version|Konto|Account)|(dauerhaft|für immer) kostenlos)/iu,
  ],
};
/** What an article promises and the product does not do. Other tools may have a free plan. */
const falsePromises = (locale, text) => text.split(/\n\s*\n/).filter((p) => NOT_FREE[locale][0].test(p) || (/Clip ?Dash/i.test(p) && NOT_FREE[locale][1].test(p)));

test("articles in the other languages promise no free plan, and no trial without a card", () => {
  assert.deepEqual(Object.keys(NOT_FREE).sort(), [...others].sort(), "Say here how the new language would promise it");
  for (const post of otherPosts) assert.deepEqual(falsePromises(post.locale, words(post)), [], post.file);

  // The patterns find what they are for, and let the truth through.
  const examples = {
    es: [["Pruébalo sin tarjeta.", "No necesitas una tarjeta.", "Clip Dash tiene un plan gratis."], ["Clip Dash no tiene un plan gratis.", "Se pide una tarjeta al activar la prueba.", "Metricool tiene un plan gratis."]],
    pt: [["Teste sem cartão.", "Não precisa de cartão.", "O Clip Dash tem um plano gratuito."], ["O Clip Dash não tem plano grátis.", "Pedimos um cartão ao ativar o teste.", "O Metricool tem um plano grátis."]],
    fr: [["Essayez sans carte bancaire.", "Aucune carte demandée.", "Clip Dash a une formule gratuite."], ["Clip Dash n’a pas de formule gratuite.", "Carte bancaire demandée pour activer l’essai.", "Metricool a une version gratuite."]],
    de: [["Teste es ohne Kreditkarte.", "Keine Karte nötig.", "Clip Dash hat einen kostenlosen Plan."], ["Clip Dash hat keinen kostenlosen Plan.", "Für die Testphase ist eine Karte nötig.", "Metricool hat einen kostenlosen Tarif."]],
  };
  for (const [locale, [wrong, right]] of Object.entries(examples)) {
    assert.deepEqual(falsePromises(locale, [...wrong, ...right].join("\n\n")), wrong, locale);
  }
});

const NOT_TRUE = [
  [/no credit card/i, "the trial asks for a card at checkout"],
  [/(paste|import)[^.\n]{0,40}\b(YouTube URL|URL from[^.\n]*YouTube)/i, "YouTube links can't be imported"],
  [/1000\+/, "only Twitch, Kick, Reddit and Vimeo links can be imported"],
  [/\bonly (social media )?(scheduler|tool) (with|built)/i, "other schedulers can't be ruled out"],
  [/get back (8|10)-\d+/i, "AI Clips makes 3 to 10 clips"],
  [/review the queue (before|and)/i, "there is no approval step before a scheduled post publishes"],
];

test("articles and llms.txt do not promise what the product does not do", () => {
  const llms = readFileSync(join(root, "src/app/llms.txt/route.ts"), "utf8");
  const pages = [...posts.map((p) => [p.file, `${p.data.description}\n${p.content}`]), ["llms.txt", llms]];
  for (const [name, text] of pages) {
    for (const [pattern, why] of NOT_TRUE) assert.doesNotMatch(text, pattern, `${name}: ${why}`);
  }
});

test("the Terms link to the YouTube Terms of Service and say users agree to them", () => {
  const terms = readFileSync(join(root, "src/app/terms/page.tsx"), "utf8").replace(/\s+/g, " ");
  assert.match(terms, /you agree to be bound by the.{0,20}<a href="https:\/\/www\.youtube\.com\/t\/terms"/);
});

test("robots keeps private pages out of search", () => {
  const robots = readFileSync(join(root, "src/app/robots.ts"), "utf8");
  for (const path of ["/invites/", "/settings/", "/api/"]) assert.ok(robots.includes(`'${path}'`), path);
});
