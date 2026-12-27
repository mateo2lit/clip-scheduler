// Run: node --test scripts/test-ui-basics.mjs
// Rules every page keeps: readable text, one shared menu, real dialogs, named fields.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { root } from "./harness.mjs";

const ts = createRequire(import.meta.url)("typescript");
// Being changed elsewhere, or not shown to users.
const SKIP = /^src[\\/]app[\\/](api|admin|uploads[\\/](page|CloudImportButtons)|privacy|auth)|TextPostComposer|opengraph-image/;
const files = fs.readdirSync(path.join(root, "src"), { recursive: true })
  .map((f) => path.join("src", f))
  .filter((f) => f.endsWith(".tsx") && !SKIP.test(f));

function eachTag(file, visit) {
  const text = fs.readFileSync(path.join(root, file), "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const icons = new Set(["svg", "path", "circle", "PlatformIcon", "ProviderIcon"]);
  sf.forEachChild((n) => {
    if (ts.isImportDeclaration(n) && /phosphor/.test(n.moduleSpecifier.text)) {
      n.importClause?.namedBindings?.elements?.forEach((e) => icons.add(e.name.text));
    }
  });
  const walk = (n) => {
    if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
      const attrs = {};
      for (const p of n.attributes.properties) if (ts.isJsxAttribute(p)) attrs[p.name.getText()] = p.initializer?.getText() ?? "";
      const tag = n.tagName.getText();
      const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
      const content = ts.isJsxOpeningElement(n) ? n.parent.children.map((c) => c.getText()).join("").trim() : "";
      visit({ node: n, tag, attrs, isIcon: icons.has(tag), content, where: `${file}:${line}`, text });
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
}

test("text is never fainter than white at 50%, which is about 5:1 on the page background", () => {
  const faint = [];
  for (const f of files) {
    eachTag(f, ({ tag, attrs, isIcon, content, where }) => {
      if (isIcon || !attrs.className || !content) return;
      if (/^[\s·|/•→←›—–-]*$/.test(content) && content !== "—") return; // separators
      if (/cursor-not-allowed/.test(attrs.className) && !/disabled:cursor/.test(attrs.className)) return;
      if (/(^|[\s"'`{])text-white\/([1-4]\d)(?!\d)/.test(attrs.className)) faint.push(`${where} <${tag}>`);
    });
  }
  assert.deepEqual(faint, []);
});

test("every field has a name for screen readers", () => {
  const unnamed = [];
  for (const f of files) {
    eachTag(f, ({ node, tag, attrs, where, text }) => {
      if (!/^(input|select|textarea)$/.test(tag) || /hidden/.test(attrs.type ?? "")) return;
      if (/file/.test(attrs.type ?? "") && /hidden/.test(attrs.className ?? "")) return; // opened by a named button
      for (let p = node.parent; p; p = p.parent) if (ts.isJsxElement(p) && p.openingElement.tagName.getText() === "label") return;
      // The chat box's own Field (src/mcp-box/parts.tsx) hands its label's id to the field inside it.
      if (/mcp-box/.test(f)) for (let p = node.parent; p; p = p.parent) {
        if (ts.isJsxElement(p) && p.openingElement.tagName.getText() === "Field") return void assert.match(p.openingElement.attributes.getText(), /\blabel=/, where);
      }
      if (attrs["aria-label"] || attrs["aria-labelledby"]) return;
      if (attrs.id && text.includes(`htmlFor=${attrs.id}`)) return;
      unnamed.push(where);
    });
  }
  assert.deepEqual(unnamed, []);
  assert.match(fs.readFileSync(path.join(root, "src/mcp-box/parts.tsx"), "utf8"), /<label class="label" for=\{id\}>\{label\}<\/label>[\s\S]*children\(\{ id,/);
});

test("full-screen overlays use the shared dialog", () => {
  // The calendar's bottom sheet is its own dialog; the rest are decoration behind the page.
  const own = files.filter((f) => !/Modal\.tsx$|calendar[\\/]components[\\/]Panel\.tsx$/.test(f));
  const fake = [];
  for (const f of own) {
    eachTag(f, ({ attrs, where }) => {
      const c = attrs.className ?? "";
      if (/fixed inset-0/.test(c) && !/pointer-events-none/.test(c)) fake.push(where);
    });
  }
  assert.deepEqual(fake, []);
});

test("signed-in pages use the shared menu instead of their own header", () => {
  const pages = ["dashboard", "uploads", "scheduled", "posted", "drafts", "calendar", "settings", "competitors", "comments", "analytics", "link-in-bio", "ai-clips", "ai-clips/[id]"].map((p) => `src/app/${p}/page.tsx`);
  for (const p of [...pages, "src/components/public/SupportPage.tsx"]) {
    const s = fs.readFileSync(path.join(root, p), "utf8");
    assert.match(s, /<AppNav/, p);
    assert.doesNotMatch(s, /Back to dashboard/, p);
  }
});

test("platform pages quote no audience or performance figures", () => {
  for (const f of [
    "src/components/public/PlatformsPage.tsx", "src/components/public/PlatformDetailPage.tsx",
    "src/lib/i18n/messages/en/platforms.ts", "src/lib/i18n/messages/es/platforms.ts",
  ]) {
    const s = fs.readFileSync(path.join(root, f), "utf8");
    assert.doesNotMatch(s, /\d[\d,.]*\+?\s*(million|billion|% |[×x] more)|per day|fastest-growing|most visited/i, f);
    assert.doesNotMatch(s, /\d[\d,.]*\+?\s*(mil\s|mil(lón|lones)|veces más)|(al|por) día|de (más rápido|mayor) crecimiento|más visitad/i, f);
  }
});

test("the homepage states the bio link limit that is enforced", () => {
  const limit = fs.readFileSync(path.join(root, "src/lib/bioPages.ts"), "utf8").match(/MAX_BIO_LINKS = (\d+)/)[1];
  for (const [locale, stated, unlimited] of [["en", `up to ${limit} links`, /unlimited links/i], ["es", `hasta ${limit} links`, /links ilimitados/i]]) {
    const home = fs.readFileSync(path.join(root, `src/lib/i18n/messages/${locale}/home.ts`), "utf8");
    assert.doesNotMatch(home, unlimited);
    assert.equal(home.match(new RegExp(stated, "gi"))?.length, 2, locale);
  }
});
