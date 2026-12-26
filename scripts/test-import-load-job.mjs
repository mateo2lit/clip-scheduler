// Run: node --test scripts/test-import-load-job.mjs
// Runs the real "Load job" step of import-clip.yml with a stand-in for curl: a stored link that
// can't be read stops a Kick import with a clear reason, and nothing else.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { root } from "./harness.mjs";

const ID = "11111111-1111-4111-8111-111111111111";
const works = (cmd, args, out) => spawnSync(cmd, args, { encoding: "utf8" }).stdout?.trim() === out;
const python = ["python3", "python"].find((p) => works(p, ["-c", "print(1)"], "1"));
const skip = !(python && works("bash", ["-c", "echo 1"], "1")) && "needs bash and Python 3";

function loadJobScript() {
  const yml = fs.readFileSync(path.join(root, ".github/workflows/import-clip.yml"), "utf8").replace(/\r\n/g, "\n");
  const step = yml.slice(yml.indexOf("- name: Load job"));
  const body = step.slice(step.indexOf("run: |\n") + 7).split("\n");
  const lines = [];
  for (const line of body) {
    if (line.trim() && !line.startsWith("          ")) break;
    lines.push(line.slice(10));
  }
  return lines.join("\n");
}

/** `secrets`: the rows the table answers with, or null when reading it fails. `inputs`: what the run was started with. */
function run(platform, secrets, inputs = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "loadjob-")).replace(/\\/g, "/");
  fs.writeFileSync(`${dir}/jobrow`, JSON.stringify([{ team_id: ID, user_id: ID, url: "https://example.invalid/clip", title: "T", duration_seconds: 5, status: "pending", source_platform: platform }]));
  if (secrets) fs.writeFileSync(`${dir}/secretrow`, JSON.stringify(secrets));
  fs.writeFileSync(`${dir}/event.json`, JSON.stringify({ inputs: { job_id: ID, ...inputs } }));
  const curl = `curl() { local out= want=jobrow; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift;; *import_job_secrets*) want=secretrow;; esac; shift; done
    [ -f "${dir}/$want" ] || return 22; cat "${dir}/$want" > "$out"; }
    python3() { command ${python} "$@"; }\n`;
  fs.writeFileSync(`${dir}/step.sh`, curl + loadJobScript().replaceAll("/tmp/", `${dir}/`));
  const res = spawnSync("bash", [`${dir}/step.sh`], { encoding: "utf8",
    env: { ...process.env, JOB_ID: ID, SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "k", GITHUB_OUTPUT: `${dir}/output`, GITHUB_EVENT_PATH: `${dir}/event.json` } });
  const read = (f) => (fs.existsSync(`${dir}/${f}`) ? fs.readFileSync(`${dir}/${f}`, "utf8") : null);
  const out = { code: res.status, stderr: res.stderr, reason: read("user_error.txt"), direct: read("direct_url"), url: read("job_source_url.txt"), output: read("output") };
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

test("Twitch, Reddit and Vimeo imports go on when the stored links can't be read", { skip }, () => {
  for (const platform of ["twitch", "reddit", "vimeo"]) {
    const out = run(platform, null);
    assert.equal(out.code, 0, out.stderr);
    assert.equal(out.url, "https://example.invalid/clip");
    assert.match(out.output, new RegExp(`team_id=${ID}`));
    assert.equal(out.reason, null);
  }
});

test("a Kick import without its stored link stops and says what to do instead", { skip }, () => {
  for (const secrets of [null, []]) {
    const out = run("kick", secrets);
    assert.notEqual(out.code, 0);
    assert.match(out.reason, /Kick imports aren't working right now\. Download the clip/);
  }
});

test("a Kick import with its stored link goes on", { skip }, () => {
  const out = run("kick", [{ secret: "https://clips.kick.com/v.mp4" }]);
  assert.equal(out.code, 0, out.stderr);
  assert.equal(out.direct, "https://clips.kick.com/v.mp4");
});

test("a Kick import started by an older deploy still finds its link", { skip }, () => {
  const out = run("kick", null, { direct_url: "https://clips.kick.com/v.mp4" });
  assert.equal(out.code, 0, out.stderr);
  assert.equal(out.direct, "https://clips.kick.com/v.mp4");
});
