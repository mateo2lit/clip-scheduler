// Run: node --test scripts/test-blog-content.mjs
//
// Every blog article must compile the way src/app/blog/[slug]/page.tsx compiles it, and published
// copy must match what the product does: a card is asked for at checkout, YouTube links can't be
// imported, and AI Clips makes at most 10 clips from an uploaded file or a Twitch link.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import matter from "gray-matter";
import { evaluate } from "@mdx-js/mdx";
import * as runtime from "react/jsx-runtime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const blogDir = join(root, "src/content/blog");
const posts = readdirSync(blogDir)
  .filter((f) => f.endsWith(".mdx"))
  .map((file) => ({ file, slug: file.replace(/\.mdx$/, ""), ...matter(readFileSync(join(blogDir, file), "utf8")) }));

test("every article compiles, renders, and has complete frontmatter", async () => {
  assert.ok(posts.length > 0);
  for (const { file, slug, data, content } of posts) {
    assert.equal(data.slug, slug, `${file}: slug must match the file name`);
    for (const key of ["title", "description", "date", "readTime"]) assert.ok(data[key], `${file}: missing ${key}`);
    assert.ok(Array.isArray(data.tags), `${file}: tags must be a list`);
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
  for (const { file, content } of posts) {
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
