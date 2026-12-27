// Run: node --test scripts/test-upload-page-names.mjs
// Upload page: every field has a name for screen readers, and every button whose look depends on a
// choice says whether it is chosen.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { root } from "./harness.mjs";

const files = ["src/app/uploads", "src/components/uploads"].flatMap((dir) =>
  fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith(".tsx")).map((f) => `${dir}/${f}`)
);

function elements(file) {
  const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  assert.deepEqual(source.parseDiagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, " ")), [], file);
  const found = [];
  (function walk(node, inLabel) {
    const open = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    if (open) {
      const attrs = Object.fromEntries(open.attributes.properties.filter((p) => p.name).map((p) => [p.name.getText(), p.initializer?.getText() ?? ""]));
      const tag = open.tagName.getText();
      found.push({ tag, attrs, inLabel, where: `${file}:${source.getLineAndCharacterOfPosition(open.getStart()).line + 1}` });
      if (tag === "label") inLabel = true;
    }
    ts.forEachChild(node, (child) => walk(child, inLabel));
  })(source, false);
  return found;
}
const all = files.flatMap(elements);

test("every input, select and textarea has a name", () => {
  const unnamed = all.filter(({ tag, attrs, inLabel }) =>
    ["input", "select", "textarea"].includes(tag) && !inLabel && !attrs["aria-label"] && !attrs.id && !/hidden/.test(attrs.className ?? ""));
  assert.deepEqual(unnamed.map((e) => e.where), []);
});

test("buttons that look different when chosen also say so", () => {
  const silent = all.filter(({ tag, attrs }) =>
    tag === "button" && /===[^?`]*\?/.test(attrs.className ?? "") && !attrs["aria-pressed"] && !attrs["aria-expanded"] && !attrs.role);
  assert.deepEqual(silent.map((e) => e.where), []);
});

test("switches have a name", () => {
  const unnamed = all.filter(({ tag, attrs }) => tag === "button" && attrs.role === '"switch"' && !attrs["aria-label"]);
  assert.deepEqual(unnamed.map((e) => e.where), []);
});
