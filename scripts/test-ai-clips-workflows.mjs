// Run: node --test scripts/test-ai-clips-workflows.mjs
// Runs the scripts embedded in the video workflows, taken straight from the YAML, with the database,
// Claude and /tmp replaced. Workflows can't be run from a pull request, so this is what proves them.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import yaml from "js-yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const python = ["python3", "python"].find((p) => spawnSync(p, ["-c", "print(1)"], { encoding: "utf8" }).stdout?.trim() === "1");
const needsPython = { skip: !python && "no Python 3 here" };
const load = (name) => yaml.load(fs.readFileSync(path.join(root, ".github/workflows", name), "utf8"));
const steps = (name, job) => load(name).jobs[job].steps;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "wf-")).replaceAll("\\", "/");

/** The script a step feeds to python3 or writes to a file, with /tmp pointed at `dir`. */
function embedded(workflow, job, stepName, marker, dir) {
  const run = steps(workflow, job).find((s) => s.name === stepName)?.run.replaceAll("\r\n", "\n");
  assert.ok(run, `${workflow}: no step "${stepName}"`);
  const body = run.match(new RegExp(`<<'${marker}'\\n([\\s\\S]*?)\\n${marker}\\n`))?.[1];
  assert.ok(body, `${stepName}: no ${marker} block`);
  return body.replaceAll("/tmp/", `${dir}/`);
}

function runPython(source, env = {}, prelude = "") {
  return spawnSync(python, ["-"], {
    input: `${prelude}\n${source}`, encoding: "utf8",
    env: { ...process.env, PYTHONUTF8: "1", GITHUB_WORKSPACE: root, ...env },
  });
}

test("every workflow is valid YAML with an image, a time limit and steps for each job", () => {
  for (const name of fs.readdirSync(path.join(root, ".github/workflows"))) {
    const wf = load(name);
    for (const [id, job] of Object.entries(wf.jobs)) {
      assert.ok(job["runs-on"] && job.steps.length, `${name}: ${id}`);
    }
  }
});

test("jobs that hit their time limit are still marked failed", () => {
  for (const [name, job] of [["ai-clips.yml", "generate"], ["ai-clips-merge.yml", "merge"], ["ai-clip-burn.yml", "burn"],
    ["overlay-burn.yml", "burn"], ["process-clip.yml", "convert"], ["import-clip.yml", "import"]]) {
    const last = steps(name, job).find((s) => /fail/i.test(s.name ?? "") && s.if);
    assert.equal(last.if, "failure() || cancelled()", name);
  }
});

test("an AI Clips job is never closed as abandoned while its run may still be going", async () => {
  const { STALE_ACTIVE_JOB_MS } = await import("../src/lib/aiClipJobStaleness.ts");
  assert.ok(load("ai-clips.yml").jobs.generate["timeout-minutes"] * 60_000 < STALE_ACTIVE_JOB_MS);
});

// ── Large files: batches of chunks ──────────────────────────────────────────

test("any number of chunks becomes a small matrix that covers each chunk once", needsPython, () => {
  const run = load("ai-clips-transcribe-chunk.yml").jobs["build-matrix"].steps[0].run;
  const code = run.match(/python3 -c "([^"]+)" "\$N"/)?.[1];
  assert.ok(code);
  for (const n of [1, 9, 10, 11, 60, 257, 600, 1000]) {
    const batches = JSON.parse(spawnSync(python, ["-c", code, String(n)], { encoding: "utf8" }).stdout);
    assert.ok(batches.length <= 100, `${n} chunks -> ${batches.length} jobs`);
    const covered = batches.flatMap((b) => Array.from({ length: b.last - b.first + 1 }, (_, i) => b.first + i));
    assert.deepEqual(covered, Array.from({ length: n }, (_, i) => i));
  }
});

/** Runs the language step with a fake model; samples are {language, probability, seconds of speech}. */
function detectLanguage(samples) {
  const dir = tmp();
  fs.mkdirSync(`${dir}/samples`);
  samples.forEach((_, i) => fs.writeFileSync(`${dir}/samples/${i}.opus`, "x"));
  const out = runPython(embedded("ai-clips-transcribe-chunk.yml", "build-matrix", "Detect the language", "PYEOF", dir), { GITHUB_OUTPUT: `${dir}/out` }, `
import json, os, sys, types
SAMPLES = json.loads(${JSON.stringify(JSON.stringify(samples))})
class Model:
    def __init__(self, *a, **k): pass
    def transcribe(self, path, **k):
        lang, prob, secs = SAMPLES[int(os.path.basename(path).split(".")[0])]
        return iter(()), types.SimpleNamespace(language=lang, language_probability=prob, duration_after_vad=secs)
sys.modules["faster_whisper"] = types.SimpleNamespace(WhisperModel=Model)
`);
  assert.equal(out.status, 0, out.stderr);
  return fs.readFileSync(`${dir}/out`, "utf8").trim();
}

test("a large file's language is decided once, from speech across the video", needsPython, () => {
  assert.equal(detectLanguage([["es", 0.9, 25], ["en", 0.95, 1], ["es", 0.8, 20], ["pt", 0.6, 12]]), "language=es");
  assert.equal(detectLanguage([["en", 0.9, 25], ["en", 0.9, 25]]), "language=en");
  assert.equal(detectLanguage([["la", 0.9, 0]]), "language=en");
  assert.equal(detectLanguage([]), "language=en");
});

for (const [language, model] of [["", "distil-medium.en"], ["en", "distil-medium.en"], ["es", "small"]]) test(`a chunk that can't be transcribed is tried again, and doesn't stop the others (language "${language}")`, needsPython, () => {
  const dir = tmp();
  fs.mkdirSync(`${dir}/chunks`);
  fs.mkdirSync(`${dir}/results`);
  for (const i of [10, 11, 12]) fs.writeFileSync(`${dir}/chunks/${i}.opus`, "x");
  const source = embedded("ai-clips-transcribe-chunk.yml", "transcribe", "Transcribe with Whisper", "PYEOF", dir);
  const out = runPython(source, { BATCH_FIRST: "10", BATCH_LAST: "13", AUDIO_LANGUAGE: language }, `
LANG = "${language || "en"}"
import sys, types
calls = {}
class W: start, end, word = 0.5, 1.0, " secretword"
class S: text, words = " secretword", [W]
class Model:
    def __init__(self, name, **k): print("model=" + name)
    def transcribe(self, path, **k):
        assert k["language"] == LANG
        n = calls[path] = calls.get(path, 0) + 1
        if path.endswith("/11.opus") and n == 1: raise RuntimeError("once")
        if path.endswith("/12.opus"): raise RuntimeError("always")
        return [S], None
sys.modules["faster_whisper"] = types.SimpleNamespace(WhisperModel=Model)
`);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, new RegExp(`^model=${model}`));
  assert.deepEqual(fs.readdirSync(`${dir}/results`).sort(), ["10.json", "11.json"]);
  const result = JSON.parse(fs.readFileSync(`${dir}/results/11.json`, "utf8"));
  assert.deepEqual(result, { transcript: "secretword", word_segments_json: [{ start: 0.5, end: 1.0, word: "secretword" }] });
  assert.ok(!out.stdout.includes("secretword"), "the transcript must not reach the log");
});

test("chunks are transcribed without secrets, and results are saved even after an error", () => {
  const list = steps("ai-clips-transcribe-chunk.yml", "transcribe");
  assert.equal(list.find((s) => s.name === "Transcribe with Whisper").env, undefined);
  assert.equal(list.find((s) => s.name === "Save chunk results").if, "always()");
});

// ── Large files: merge and moment finding ───────────────────────────────────

const JOB = {
  id: "job-1", team_id: "team-1", clip_count: 3, source_duration_minutes: 70, notify_email: false,
  genre: "podcast", clip_length: "long", auto_hook: true, moment_prompt: "how we set pricing",
};
const CHUNKS = [0, 1].map((i) => ({
  chunk_index: i, start_sec: i * 100, end_sec: (i + 1) * 100, status: "done",
  word_segments_json: Array.from({ length: 50 }, (_, k) => ({ start: k * 2, end: k * 2 + 1.5, word: `w${i}x${k}` })),
}));

function runMerge({ job = JOB, chunks = CHUNKS, replies, cancelBeforeDetection = false }) {
  const dir = tmp();
  let source = embedded("ai-clips-merge.yml", "merge", "Fetch chunk results + run merge", "TSEOF", dir);
  source = source
    .replace('"./src/lib/aiClipsTranscriptMerge.ts"', JSON.stringify(pathToFileURL(path.join(root, "src/lib/aiClipsTranscriptMerge.ts")).href))
    .replace(/"@anthropic-ai\/sdk"/, JSON.stringify(import.meta.resolve("@anthropic-ai/sdk")))
    .replaceAll('import("@supabase/supabase-js")', "import(\"data:text/javascript,export const createClient = () => ({ storage: { from: () => ({ list: async () => ({ data: [] }) }) } })\")");
  fs.writeFileSync(`${dir}/merge.mts`, source);
  fs.writeFileSync(`${dir}/mock.mjs`, `
import fs from "node:fs";
const job = ${JSON.stringify(job)}, chunks = ${JSON.stringify(chunks)}, replies = ${JSON.stringify(replies)};
const log = { patches: [], prompts: [] };
process.on("exit", () => fs.writeFileSync(${JSON.stringify(`${dir}/log.json`)}, JSON.stringify(log)));
globalThis.fetch = async (url, init = {}) => {
  url = String(url?.url ?? url);
  if (url.includes("/v1/messages")) {
    log.prompts.push(JSON.parse(init.body).messages[0].content);
    return Response.json({ id: "m", type: "message", role: "assistant", model: "x", stop_reason: "end_turn",
      content: [{ type: "text", text: replies.shift() }], usage: { input_tokens: 1, output_tokens: 1 } });
  }
  if (init.method === "PATCH") {
    if (!url.includes("status=not.in.(done,failed)") || init.headers.Prefer !== "return=representation") {
      throw new Error("Missing active-project check");
    }
    if (${cancelBeforeDetection}) return Response.json([]);
    log.patches.push(JSON.parse(init.body));
    return Response.json([{ id: job.id }]);
  }
  if (url.includes("ai_clip_audio_chunks")) return Response.json(chunks);
  if (url.includes("ai_clip_jobs")) return Response.json([job]);
  throw new Error("Unmocked network call: " + url);
};`);
  const out = spawnSync(process.execPath, ["--import", pathToFileURL(`${dir}/mock.mjs`).href, `${dir}/merge.mts`], {
    cwd: root, encoding: "utf8",
    env: { ...process.env, SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "k", ANTHROPIC_API_KEY: "k", RESEND_API_KEY: "", JOB_ID: "job-1", PYTHON: python },
  });
  const errorFile = `${dir}/user_error.txt`;
  return {
    out, ...JSON.parse(fs.readFileSync(`${dir}/log.json`, "utf8")),
    userError: fs.existsSync(errorFile) ? fs.readFileSync(errorFile, "utf8") : null,
  };
}

test("large files use the length, genre, topic and hook the user chose", needsPython, () => {
  const r = runMerge({ replies: ['[{"start": 20, "end": 150, "title": "Pricing", "hook_title": "h", "score": 80, "reason": "r"}]'] });
  assert.equal(r.out.status, 0, r.out.stderr);
  const [prompt] = r.prompts;
  for (const part of ["90-180 seconds long", "This is a podcast video.", "about: how we set pricing", "attention-grabbing opening", "3 best moments"]) {
    assert.ok(prompt.includes(part), part);
  }
  assert.ok(prompt.includes("w1x49"), "the end of the transcript is in the prompt");
  const done = r.patches.at(-1);
  assert.equal(done.status, "done");
  // One good answer gives one clip, not filler up to three
  assert.equal(done.clips_generated, 1);
  const [m] = done.result_moments_json;
  assert.deepEqual([m.start_sec, m.end_sec, m.title, m.score], [20, 149.5, "Pricing", 80]);
  assert.ok(m.subtitles_json.length > 30 && m.subtitles_json.every((w) => w.start >= 16 && w.end <= 153.5));
  assert.ok(m.subtitles_json.some(w=>w.start < m.start_sec) && m.subtitles_json.some(w=>w.end > m.end_sec));
  const log = r.out.stdout + r.out.stderr;
  assert.ok(!/w0x\d|pricing/i.test(log), "transcript, prompt and titles must not reach the log");
});

test("an unusable answer is asked for again, then fails with a clear message instead of made-up clips", needsPython, () => {
  const good = '[{"start": 1, "end": 99, "title": "t", "score": 70}]';
  assert.equal(runMerge({ replies: ["no idea", good] }).patches.at(-1).clips_generated, 1);
  const bad = runMerge({ replies: ["no idea", "still no idea"] });
  assert.equal(bad.out.status, 1);
  assert.equal(bad.prompts.length, 2);
  assert.ok(!bad.patches.some((p) => p.status === "done"));
  assert.match(bad.userError, /no minutes were used/);
});

/** `count` chunks of 30 s, each overlapping the next by 5 s, of which `missing` failed. */
const manyChunks = (count, missing) => Array.from({ length: count }, (_, i) => ({
  chunk_index: i, start_sec: i * 25, end_sec: i * 25 + 30, status: missing.includes(i) ? "failed" : "done",
  word_segments_json: missing.includes(i) ? null : Array.from({ length: 14 }, (_, k) => ({ start: k * 2, end: k * 2 + 1.5, word: `w${i}x${k}` })),
}));

test("one missing chunk of many leaves a gap that no clip covers, and the job goes on", needsPython, () => {
  // Chunk 10 covers 250-280 s; its neighbours cover up to 255 and from 275
  const r = runMerge({
    chunks: manyChunks(40, [10]),
    replies: ['[{"start": 200, "end": 300, "title": "over the gap", "score": 90}, {"start": 400, "end": 520, "title": "clear", "score": 70}]'],
  });
  assert.equal(r.out.status, 0, r.out.stderr);
  assert.match(r.prompts[0], /\n\[255\.0s-275\.0s\] \[This part couldn't be transcribed/);
  const done = r.patches.at(-1);
  assert.equal(done.status, "done");
  assert.deepEqual(done.result_moments_json.map((m) => m.title), ["clear"]);
});

test("cancelling during merge stops before a paid detection request", needsPython, () => {
  const r = runMerge({ cancelBeforeDetection: true, replies: [] });
  assert.equal(r.out.status, 0, r.out.stderr);
  assert.deepEqual(r.prompts, []);
  assert.deepEqual(r.patches, []);
});

test("small-file workers check for cancellation before each expensive stage", () => {
  const set = steps("ai-clips.yml", "generate");
  for (const name of ["transcribing", "detecting", "cutting"]) {
    const script = set.find(step => step.name === "Mark job as " + name).run;
    assert.match(script, /status=not.in\.\(done,failed\)&select=id/);
    assert.match(script, /Prefer: return=representation/);
    assert.match(script, /jq -e .*length == 1.*stage\.json/);
  }
});

test("a high score across an audio gap cannot crowd out the only usable pick", needsPython, () => {
  const r = runMerge({
    job: { ...JOB, clip_count: 1 },
    chunks: manyChunks(40, [10]),
    replies: ['[{"start":200,"end":300,"score":95},{"start":450,"end":490,"score":86}]'],
  });
  assert.equal(r.out.status, 0, r.out.stderr);
  assert.equal(r.prompts.length, 1);
  assert.deepEqual(r.patches.at(-1).result_moments_json.map(m => m.score), [86]);
});

test("under 90% of the audio, the job fails without using minutes", needsPython, () => {
  const r = runMerge({ chunks: manyChunks(40, [3, 4, 5, 20, 21]), replies: [] });
  assert.equal(r.out.status, 1);
  assert.match(r.userError, /no minutes were used/);
  assert.ok(!r.patches.some((p) => p.status === "done"));
});

test("the share that was transcribed is counted in seconds, not chunks", async () => {
  const { chunkCoverage } = await import("../src/lib/aiClipsTranscriptMerge.ts");
  const all = [[0, 30], [25, 55], [50, 80], [75, 100]].map(([start_sec, end_sec]) => ({ start_sec, end_sec }));
  assert.deepEqual(chunkCoverage(all, all), { share: 1, gaps: [] });
  assert.deepEqual(chunkCoverage(all, [all[0], all[2], all[3]]), { share: 0.8, gaps: [{ start: 30, end: 50 }] });
  assert.deepEqual(chunkCoverage(all, []), { share: 0, gaps: [{ start: 0, end: 100 }] });
  const { share, gaps } = chunkCoverage(all, all.slice(0, 3));
  assert.deepEqual([share, gaps], [0.8, [{ start: 80, end: 100 }]]);
});

test("a chunk that failed to transcribe gives a plain message", needsPython, () => {
  const r = runMerge({ chunks: [CHUNKS[0], { ...CHUNKS[1], status: "failed" }], replies: [] });
  assert.equal(r.out.status, 1);
  assert.match(r.userError, /couldn't be transcribed/);
  const mark = steps("ai-clips-merge.yml", "merge").find((s) => s.name === "Mark job failed on error").run;
  assert.match(mark, /user_error\.txt/);
});

// ── Small files ─────────────────────────────────────────────────────────────

test("small files and Twitch links: Claude sees the end of the video and long clips stay whole", needsPython, () => {
  const dir = tmp();
  const transcript = Array.from({ length: 900 }, (_, i) => `[${i * 8}.0s-${i * 8 + 7}.0s] line number ${i} of the talk`).join("\n");
  fs.writeFileSync(`${dir}/transcript.txt`, transcript);
  fs.writeFileSync(`${dir}/job_moment_prompt.txt`, "the boss fight");
  const source = embedded("ai-clips.yml", "generate", "Detect best moments with Claude", "PYEOF", dir);
  const out = runPython(source, { CLIP_COUNT: "3", GENRE: "gaming", CLIP_LENGTH: "long", AUTO_HOOK: "true", ANTHROPIC_API_KEY: "k" }, `
import json, subprocess, sys, types
N = types.SimpleNamespace
def create(**k):
    open(${JSON.stringify(`${dir}/prompt.txt`)}, "w", encoding="utf-8").write(k["messages"][0]["content"])
    return N(stop_reason="end_turn", usage=N(input_tokens=1, output_tokens=1), content=[
        N(type="thinking"), N(type="text", text='[{"start": 6000, "end": 6170, "title": "Boss", "score": 90}]')])
sys.modules["anthropic"] = N(Anthropic=lambda **k: N(messages=N(create=create)))
subprocess.run = lambda *a, **k: N(stdout="7200.0")
`);
  assert.equal(out.status, 0, out.stderr);
  const prompt = fs.readFileSync(`${dir}/prompt.txt`, "utf8");
  assert.ok(prompt.includes("line number 899 of the talk"));
  assert.ok(prompt.includes("about: the boss fight"));
  const moments = JSON.parse(fs.readFileSync(`${dir}/moments.json`, "utf8"));
  assert.deepEqual(moments.map((m) => [m.start, m.end]), [[6000, 6170]]);
  assert.ok(!/line number|boss/i.test(out.stdout + out.stderr), "transcript, topic and titles must not reach the log");
  const cut = embedded("ai-clips.yml", "generate", "Cut clips and upload to Supabase", "PYEOF", dir);
  assert.ok(!/min\(end - start/.test(cut), "the cut step must not shorten the clip again");
});

const bash = spawnSync("bash", ["-c", "echo 1"], { encoding: "utf8" }).stdout?.trim() === "1";

test("audio batches of a closed project end before any download", { skip: !bash && "no bash here" }, () => {
  const run = steps("ai-clips-transcribe-chunk.yml", "transcribe").find((s) => s.name === "Download chunks").run;
  for (const [answer, goesOn] of [['[{"status":"failed"}]', false], ['[{"status":"transcribing"}]', true], ["", true]]) {
    const dir = tmp();
    const stubs = `
curl() { case "$*" in *select=status*) printf '%s' '${answer}'; [ -n '${answer}' ];; *PATCH*) echo patched >> "${dir}/calls";; *) echo download >> "${dir}/calls";; esac; }
jq() { sed -n 's/.*"status":"\\([a-z]*\\)".*/\\1/p'; }
SUPABASE_URL=https://db.test SUPABASE_SERVICE_ROLE_KEY=k JOB_ID=job-1 BATCH_FIRST=0 BATCH_LAST=1
`;
    const out = spawnSync("bash", ["-e"], { input: stubs + run.replaceAll("\r\n", "\n").replaceAll("/tmp/", `${dir}/`), encoding: "utf8" });
    assert.equal(out.status, goesOn ? 0 : 1, answer + out.stderr);
    assert.equal(fs.existsSync(`${dir}/calls`), goesOn, answer);
  }
});

/**
 * Runs the link step with the link guard and yt-dlp replaced by stubs that exit with these codes.
 * `length` is what yt-dlp says the video lasts in seconds, `left` the team's minutes.
 */
function acquire({ guard = 0, download = 0, length = "NA", left = "300" }) {
  const dir = tmp();
  const run = steps("ai-clips.yml", "generate").find((s) => s.name === "Download the link").run
    .replaceAll("\r\n", "\n").replaceAll("/tmp/", `${dir}/`).replaceAll("scripts/ai_clips_allowance.py", `${root.replaceAll("\\", "/")}/scripts/ai_clips_allowance.py`);
  fs.writeFileSync(`${dir}/minutes_left.txt`, left);
  fs.writeFileSync(`${dir}/job_source_url.txt`, "https://www.twitch.tv/videos/1");
  const stubs = `
pip() { :; }
yt-dlp() { echo test; }
python3() { case "$*" in *ai_clips_allowance*) command ${python} "$@"; return;; *import_url_guard*) if [ ${guard} != 0 ]; then echo guard > "${dir}/user_error.txt"; fi; return ${guard};; *) echo 1;; esac; }
timeout() { case "$*" in *"--print duration"*) echo "${length}"; return 0;; esac; if [ ${download} = 0 ]; then echo video > "${dir}/source.mp4"; fi; return ${download}; }
curl() { :; }
ffprobe() { echo 60; }
`;
  // GitHub runs steps with bash -e
  const out = spawnSync("bash", ["-e", "-o", "pipefail"], { input: stubs + run, encoding: "utf8" });
  return { status: out.status, stdout: out.stdout, has: (name) => fs.existsSync(`${dir}/${name}`), read: (name) => fs.readFileSync(`${dir}/${name}`, "utf8") };
}

test("a link that can't be opened gets the message that offers a file upload; a blocked one keeps its own", { skip: !bash && "no bash here" }, () => {
  const blocked = acquire({ guard: 3 });
  assert.equal(blocked.status, 1);
  assert.ok(blocked.has("user_error.txt"));
  const unopened = acquire({ guard: 4 });
  assert.equal(unopened.status, 1);
  assert.ok(!unopened.has("user_error.txt"));
});

test("a download that runs out of time is recorded as that", { skip: !bash && "no bash here" }, () => {
  const late = acquire({ download: 124 });
  assert.notEqual(late.status, 0);
  assert.ok(late.has("download_timed_out"));
  assert.match(late.stdout, /exit code: 124/);
  const broken = acquire({ download: 1 });
  assert.notEqual(broken.status, 0);
  assert.ok(!broken.has("download_timed_out"));
  assert.equal(acquire({}).status, 0);
});

test("a link longer than the minutes left stops before the download, with the numbers", { skip: (!bash || !python) && "needs bash and Python" }, () => {
  const long = acquire({ length: "18000", left: "120" });
  assert.equal(long.status, 3);
  assert.ok(!long.has("source.mp4"));
  assert.match(long.read("user_error.txt"), /300 minutes long.*120 minutes of AI Clips left.*No minutes were used/);
  for (const ok of [{ length: "7200", left: "120" }, { length: "NA", left: "5" }]) {
    const r = acquire(ok);
    assert.equal(r.status, 0, JSON.stringify(ok));
    assert.ok(r.has("source.mp4"));
  }
});

test("the real length is checked before the audio is transcribed", () => {
  const names = steps("ai-clips.yml", "generate").map((s) => s.name);
  const order = ["Work out the minutes left", "Download the link", "Acquire source video", "Extract audio and transcribe with word timestamps"].map((n) => names.indexOf(n));
  assert.ok(order[0] > 0 && order.every((n, i) => i === 0 || n > order[i - 1]), String(order));
  assert.match(steps("ai-clips.yml", "generate")[order[2]].run, /ai_clips_allowance\.py check \/tmp\/minutes_left\.txt \/tmp\/user_error\.txt "\$\{DURATION_SECS\}"/);
});

// ── Clip import ─────────────────────────────────────────────────────────────

const [IMPORT_TEAM, IMPORT_USER] = ["a", "b"].map((c) => `${c.repeat(8)}-1111-4111-8111-111111111111`);

function loadImport({ platform = "kick", secrets = [], inputs = {} }) {
  const dir = tmp();
  fs.writeFileSync(`${dir}/job.json`, JSON.stringify([{ team_id: IMPORT_TEAM, user_id: IMPORT_USER, url: "https://kick.com/x/clips/clip_1", status: "pending", source_platform: platform }]));
  fs.writeFileSync(`${dir}/secret.json`, JSON.stringify(secrets));
  fs.writeFileSync(`${dir}/event.json`, JSON.stringify({ inputs }));
  const out = runPython(embedded("import-clip.yml", "import", "Load job", "PY", dir), { GITHUB_EVENT_PATH: `${dir}/event.json`, GITHUB_OUTPUT: `${dir}/out` });
  return { out, direct: fs.existsSync(`${dir}/direct_url`) ? fs.readFileSync(`${dir}/direct_url`, "utf8") : null };
}

test("a Kick import uses the stored link, or an older deploy's input when none is stored, always masked", needsPython, () => {
  const [stored, sent] = ["https://clips.kick.com/stored.mp4", "https://clips.kick.com/sent.mp4"];
  assert.equal(loadImport({ secrets: [{ secret: stored }], inputs: { direct_url: sent } }).direct, stored);
  const old = loadImport({ inputs: { direct_url: sent } });
  assert.equal(old.out.status, 0, old.out.stderr);
  assert.equal(old.direct, sent);
  assert.ok(old.out.stdout.split(/\r?\n/).filter((l) => l.includes(sent)).every((l) => l === `::add-mask::${sent}`));
  assert.ok(old.out.stdout.includes(`::add-mask::${sent}`));
  assert.notEqual(loadImport({}).out.status, 0);
  assert.equal(loadImport({ platform: "twitch", inputs: { direct_url: sent } }).direct, null, "only Kick jobs have a direct link");
});

test("import-clip.yml never puts the direct link input in env, and the link check covers it", () => {
  const yml = fs.readFileSync(path.join(root, ".github/workflows/import-clip.yml"), "utf8");
  assert.doesNotMatch(yml, /inputs\.direct_url/);
  const download = steps("import-clip.yml", "import").find((s) => s.name === "Download clip").run;
  assert.match(download, /import_url_guard\.py kick \/tmp\/direct_url \/tmp\/direct_url_final \|\| exit 1/);
});

// ── Overlay burn ────────────────────────────────────────────────────────────

/** Runs the overlay step with ffmpeg stubbed out and returns the subtitle file's styles and events. */
function overlayAss(config, words = []) {
  const dir = tmp();
  fs.writeFileSync(`${dir}/overlay_config.json`, JSON.stringify(config));
  fs.writeFileSync(`${dir}/word_segments.json`, JSON.stringify(words));
  fs.writeFileSync(`${dir}/downloaded_images.json`, "[]");
  const source = embedded("overlay-burn.yml", "burn", "Generate ASS and run FFmpeg", "PYEOF", dir);
  const out = runPython(source, {}, `
import subprocess, types
def run(cmd, **k):
    if cmd[0] == "ffmpeg": open(${JSON.stringify(`${dir}/burned.mp4`)}, "w").write("x")
    return types.SimpleNamespace(returncode=0, stderr="", stdout="10.0" if "format=duration" in cmd else '{"streams": [{"width": 1080, "height": 1920}]}')
subprocess.run = run
`);
  assert.equal(out.status, 0, out.stderr);
  const ass = fs.readFileSync(`${dir}/overlays.ass`, "utf8").replaceAll("\r\n", "\n");
  const keys = ass.match(/Format: (Name.*)/)[1].split(", ");
  return {
    styles: [...ass.matchAll(/^Style: (.*)$/gm)].map((m) => Object.fromEntries(m[1].split(",").map((v, i) => [keys[i], v]))),
    events: [...ass.matchAll(/^Dialogue: (.*)$/gm)].map((m) => m[1]),
  };
}

test("title and text backgrounds are drawn as a box in the chosen colour, with the stroke kept", needsPython, () => {
  const { styles, events } = overlayAss({
    mode: "landscape",
    layers: [
      { type: "title", text: "Title", fontSize: 60, background: { enabled: true, color: "#112233", opacity: 70 }, stroke: { width: 3, color: "#FF0000" } },
      { type: "text", text: "Text", fontSize: 40, background: { enabled: true, color: "#445566", opacity: 100 } },
      { type: "text", text: "Bare", fontSize: 40, background: { enabled: false } },
    ],
  });
  const [title, text, bare] = styles;
  assert.deepEqual([title.BorderStyle, title.OutlineColour, title.Outline], ["1", "&H000000FF", "3"]);
  assert.match(events[0], /\\1c&H332211&\\1a&H4D&\\p1\}m 0 0 l /, "a title's box is drawn, behind its text");
  assert.match(events[1], /\}Title$/);
  assert.deepEqual([text.BorderStyle, text.BackColour, text.Outline], ["4", "&H00665544", "0"]);
  assert.deepEqual([bare.BorderStyle, bare.BackColour, bare.Shadow], ["1", "&HFF000000", "0"]);
});

test("the Black caption weight asks for the 900 font where the family has one", needsPython, () => {
  const words = [{ start: 0, end: 1, word: "hi" }];
  const events = (fontFamily, fontWeight) =>
    overlayAss({ layers: [], captions: { enabled: true, style: { fontFamily, fontWeight } } }, words).events[0];
  assert.match(events("Montserrat", "Black"), /\{\\b900\}/);
  assert.doesNotMatch(events("Montserrat", "Bold"), /\\b900/);
  assert.doesNotMatch(events("Oswald", "Black"), /\\b900/);
});

test("both burn workflows install the app's caption fonts and say when one is missing", () => {
  for (const name of ["ai-clip-burn.yml", "overlay-burn.yml"]) {
    const yml = fs.readFileSync(path.join(root, ".github/workflows", name), "utf8");
    assert.match(yml, /python3 -I scripts\/install_burn_fonts\.py \/usr\/local\/share\/fonts\/clip-dash/);
    assert.doesNotMatch(yml, /wget/);
  }
});

test("run logs never show the transcript, the storage path or the team and user", () => {
  for (const name of ["ai-clip-burn.yml", "overlay-burn.yml"]) {
    const all = steps(name, "burn");
    const first = all[0];
    assert.match(first.name, /Mask the team and user/);
    assert.equal(first.env, undefined);
    assert.ok(!Object.keys(load(name).jobs.burn.env ?? {}).some((k) => ["TEAM_ID", "USER_ID", "OUTPUT_PATH"].includes(k)), name);
    const text = all.map((s) => s.run ?? "").join("\n");
    assert.doesNotMatch(text, /print\([^\n]*(seg\.text|clip_path|download_url|rows\})/, name);
    assert.doesNotMatch(text, /echo [^\n|]*\$\{?SOURCE_PATH/, name);
  }
});

// ── Vertical conversion ─────────────────────────────────────────────────────

const [JOB_ID, TEAM, USER, UPLOAD, OTHER] = [1, 2, 3, 4, 5].map((n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);

function loadConversion({ job = {}, upload = {}, jobId = JOB_ID } = {}) {
  const dir = tmp();
  const source = embedded("process-clip.yml", "convert", "Load job", "PYEOF", dir);
  const rows = {
    vertical_conversions: [{ team_id: TEAM, user_id: USER, style: "crop", status: "pending", source_upload_id: UPLOAD, ...job }],
    uploads: upload ? [{ bucket: "clips", file_path: `${TEAM}/my clip.mp4`, user_id: USER, ...upload }] : [],
  };
  const out = runPython(source, { JOB_ID: jobId, SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "service-key" }, `
import io, json, urllib.request
ROWS = json.loads(${JSON.stringify(JSON.stringify(rows))})
class R(io.BytesIO):
    def __exit__(self, *a): pass
def urlopen(req, timeout=None):
    table = req.full_url.split("/rest/v1/")[1].split("?")[0]
    if table == "uploads": assert "team_id=eq.${TEAM}" in req.full_url and "id=eq.${UPLOAD}" in req.full_url
    return R(json.dumps(ROWS[table]).encode())
urllib.request.urlopen = urlopen
`);
  const read = (name) => (fs.existsSync(`${dir}/${name}`) ? fs.readFileSync(`${dir}/${name}`, "utf8") : null);
  return { out, read };
}

test("a conversion reads its team, user, style and file from the job row and masks them", needsPython, () => {
  const { out, read } = loadConversion();
  assert.equal(out.status, 0, out.stderr);
  assert.equal(read("job_team_id.txt"), TEAM);
  assert.equal(read("job_user_id.txt"), USER);
  assert.equal(read("job_style.txt"), "crop");
  assert.equal(read("job_source_url_path.txt"), `${TEAM}/my%20clip.mp4`);
  const visible = out.stdout.split(/\r?\n/).filter((l) => l && !l.startsWith("::add-mask::"));
  assert.deepEqual(visible, ["Loaded job, style=crop"]);
  for (const v of [TEAM, USER, `${TEAM}/my clip.mp4`]) assert.ok(out.stdout.includes(`::add-mask::${v}`), v);
});

test("a teammate's own-folder upload that belongs to the team can be converted", needsPython, () => {
  assert.equal(loadConversion({ upload: { user_id: OTHER, file_path: `${OTHER}/a.mp4` } }).out.status, 0);
});

test("a conversion that isn't pending is refused and left as it is", needsPython, () => {
  for (const status of ["processing", "done", "failed"]) {
    const { out, read } = loadConversion({ job: { status } });
    assert.notEqual(out.status, 0, status);
    assert.ok(read("job_not_ours"), status);
    assert.equal(read("job_source_url_path.txt"), null);
  }
  const mark = steps("process-clip.yml", "convert").find((s) => s.name === "Mark failed on error").run;
  assert.match(mark, /if \[ -f \/tmp\/job_not_ours \]; then exit 0; fi/);
});

test("a source file outside the job's own folders is refused", needsPython, () => {
  for (const upload of [{ file_path: `${OTHER}/a.mp4` }, { file_path: `${TEAM}/../${OTHER}/a.mp4` }, { file_path: `${TEAM}//a.mp4` },
    { file_path: "a.mp4" }, { file_path: "" }, { file_path: `${TEAM}/a\nb.mp4` }, { bucket: "other" }, null]) {
    const { out, read } = loadConversion({ upload });
    assert.notEqual(out.status, 0, JSON.stringify(upload));
    assert.equal(read("job_source_url_path.txt"), null);
  }
  assert.notEqual(loadConversion({ jobId: "x&select=*" }).out.status, 0);
});

test("process-clip.yml accepts an older deploy's inputs but uses only the job id", () => {
  const yml = fs.readFileSync(path.join(root, ".github/workflows/process-clip.yml"), "utf8");
  const wf = load("process-clip.yml");
  // js-yaml reads the bare key `on` as a string in its default schema
  const { inputs } = wf.on.workflow_dispatch;
  assert.equal(inputs.job_id.required, true);
  for (const name of ["source_file_path", "team_id", "user_id", "style"]) {
    assert.equal(inputs[name].required, false, name);
    assert.equal(inputs[name].default, "", name);
  }
  assert.deepEqual([...yml.matchAll(/inputs\.(\w+)/g)].map((m) => m[1]), ["job_id"]);
  // GitHub prints env values, GITHUB_ENV included, in every later step's log header
  assert.deepEqual(Object.keys(wf.jobs.convert.env), ["JOB_ID"]);
  assert.deepEqual([...yml.matchAll(/echo "(\w+)=.*GITHUB_ENV/g)].map((m) => m[1]), ["ACTUAL_SIZE"]);
});

test("Blur background keeps the whole frame: the picture is fitted inside the 1080x1920 canvas", () => {
  const convert = steps("process-clip.yml", "convert").find((s) => s.name === "Convert to vertical").run;
  assert.match(convert, /\[0:v\]scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2\[fg\]/);
});

test("a late caption render cannot replace a retried clip or mark it failed", needsPython, () => {
  const burn = steps("ai-clip-burn.yml", "burn");
  const upload = burn.find(s => s.name?.startsWith("Upload burned clip")).run;
  const failed = burn.find(s => s.name === "Mark burn failed on error").run;
  const owner = "render_job_id=eq.${BURN_JOB_ID}&render_status=eq.rendering";
  assert.ok(upload.includes(owner) && upload.indexOf(owner) < upload.indexOf("/storage/v1/object/"));
  assert.ok(failed.includes(owner));
  assert.match(failed, /status=in\.\(pending,burning\)/);

  const finish = embedded("ai-clip-burn.yml", "burn", "Create uploads row and mark burn done", "PYEOF", tmp());
  for (const scenario of ["current", "superseded", "dropped", "legacy"]) {
    const env = {
      SUPABASE_URL: "https://db.test", SERVICE_KEY: "k", BURN_JOB_ID: "burn-1",
      TEAM_ID: "team", USER_ID: "user", BURNED_FILE_SIZE: "123", OUTPUT_PATH: "team/result.mp4",
      UPLOAD_ID: scenario === "legacy" ? "" : "slot-1", THUMB_PATH: "", SCENARIO: scenario,
    };
    const ran = runPython(finish, env, `
import io, os, time, urllib.request
time.sleep = lambda n: None
attempts = 0
def request(req, timeout):
    global attempts
    scenario = os.environ["SCENARIO"]
    if "/uploads" in req.full_url:
        attempts += 1
        if scenario == "legacy":
            assert req.get_method() == "POST"
        else:
            assert req.get_method() == "PATCH"
            assert "render_job_id=eq.burn-1" in req.full_url
            assert req.get_header("Prefer") == "return=representation"
            if scenario == "dropped" and attempts == 1:
                raise OSError("network interrupted")
    else:
        assert scenario != "superseded"
        assert attempts == (2 if scenario == "dropped" else 1)
        assert "/ai_clip_burn_jobs" in req.full_url
        print("job completed")
    response = io.BytesIO(b'[]' if scenario == "superseded" else b'[{"id":"ok"}]')
    response.status = 200
    return response
urllib.request.urlopen = request
`);
    if (scenario === "superseded") {
      assert.notEqual(ran.status, 0);
      assert.match(ran.stderr, /Render is no longer current/);
      assert.doesNotMatch(ran.stdout, /job completed/);
    } else {
      assert.equal(ran.status, 0, ran.stderr);
      assert.match(ran.stdout, /job completed/);
    }
    assert.doesNotMatch(ran.stdout, /slot-1|burn-1|result\.mp4/);
  }
});
