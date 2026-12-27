// Run: node --test scripts/test-workflow-requirements.mjs
// The video workflows install exact package versions, checked by hash. yt-dlp is the one exception:
// it has to be the newest, so it is installed alone and never runs in a step that has a secret.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, ".github/workflows");
const requirements = path.join(root, ".github/requirements");
const workflows = fs.readdirSync(dir).map((name) => [name, yaml.load(fs.readFileSync(path.join(dir, name), "utf8"))]);
const allSteps = workflows.flatMap(([name, wf]) =>
  Object.entries(wf.jobs).flatMap(([job, { steps }]) => steps.map((step, i) => ({ name, job, i, step, steps }))));

test("every pip install is from a list with hashes, or yt-dlp on its own", () => {
  let seen = 0;
  for (const { name, step } of allSteps) {
    for (const line of (step.run ?? "").split("\n")) {
      if (line.trim().startsWith("#")) continue;
      for (const [, args] of line.matchAll(/\bpip install ([^|;&>]*)/g)) {
        seen++;
        const pinned = /--require-hashes -r \.github\/requirements\/[\w-]+\.txt/.test(args);
        const ytDlp = /--upgrade --no-deps yt-dlp(\s+2)?\s*$/.test(args);
        assert.ok(pinned || ytDlp, `${name}: pip install ${args}`);
      }
      assert.doesNotMatch(line, /\bnpm install\b|\bnpx\b/, name);
    }
  }
  assert.ok(seen >= 7, `only ${seen} found`);
});

test("a job checks out the package list it installs from, before it does", () => {
  for (const { name, i, step, steps } of allSteps) {
    for (const [file] of (step.run ?? "").matchAll(/\.github\/requirements\/[\w-]+\.txt/g)) {
      assert.ok(fs.existsSync(path.join(root, file)), file);
      const checkout = steps.slice(0, i).find((s) => s.uses?.startsWith("actions/checkout@"));
      assert.ok(checkout, `${name}: no checkout before ${file}`);
      const only = checkout.with?.["sparse-checkout"];
      assert.ok(!only || only.split("\n").includes(file), `${name}: ${file} isn't checked out`);
    }
  }
});

test("yt-dlp never runs in a step that has a secret", () => {
  for (const { name, step } of allSteps) {
    const runs = (step.run ?? "").split("\n").some((l) => !l.trim().startsWith("#") && /(^|[\s(])yt-dlp /.test(l));
    if (!runs) continue;
    assert.ok(!JSON.stringify(step.env ?? {}).includes("secrets."), `${name}: ${step.name}`);
  }
});

test("each list has only exact versions with hashes, and the versions the workflows depend on", () => {
  for (const file of fs.readdirSync(requirements).filter((f) => f.endsWith(".txt"))) {
    const text = fs.readFileSync(path.join(requirements, file), "utf8").replaceAll("\r\n", "\n");
    const entries = text.replace(/^#.*\n/gm, "").replaceAll("\\\n", " ").split("\n").filter(Boolean);
    assert.ok(entries.length > 0, file);
    for (const entry of entries) assert.match(entry, /^[a-z0-9-]+==\S+(\s+--hash=sha256:[0-9a-f]{64})+$/, file);
    // faster-whisper 1.2.x can't open audio with PyAV 19 or newer
    const av = text.match(/^av==(\d+)/m);
    if (/^faster-whisper==/m.test(text)) assert.ok(av && Number(av[1]) < 19, `${file}: av ${av?.[1]}`);
    // OpenCV 5 has no CascadeClassifier, which the auto-reframe step uses
    const cv = text.match(/^opencv-python-headless==(\d+)/m);
    if (cv) assert.equal(cv[1], "4");
  }
});

test("the merge job installs the locked versions without install scripts, and runs without tsx", () => {
  const { steps } = workflows.find(([name]) => name === "ai-clips-merge.yml")[1].jobs.merge;
  assert.ok(steps.some((s) => /^npm ci .*--ignore-scripts/.test(s.run ?? "")));
  assert.ok(steps.some((s) => /^node merge-job\.mts$/m.test(s.run ?? "")));
});

test("every workflow limits its GitHub token", () => {
  for (const [name, wf] of workflows) {
    assert.ok(wf.permissions && Object.values(wf.permissions).every((v) => v === "read"), name);
  }
  // Without the dispatch token in secrets, this job starts the merge with GitHub's own token
  assert.equal(workflows.find(([name]) => name === "ai-clips-transcribe-chunk.yml")[1].jobs["trigger-merge"].permissions.actions, "write");
});
