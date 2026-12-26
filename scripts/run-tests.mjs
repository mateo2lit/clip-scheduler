// Runs every scripts/test-*.mjs and scripts/test_*.py file, a few at a time.
//   npm test                              all tests
//   npm test -- youtube stripe            only files with "youtube" or "stripe" in the name
//   npm test -- --concurrency=1           files at once (default: CPUs - 1, at most 4)
//   npm test -- --timeout=60              seconds allowed per file (default: 240)
// Exits 1 when a file fails or runs out of time, and when no file matches the filter.
// The Python tests are skipped, with a note, when Python 3 is not installed.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readArgs() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        concurrency: { type: "string", default: String(Math.max(1, Math.min(4, os.cpus().length - 1))) },
        timeout: { type: "string", default: "240" },
      },
    });
  } catch (error) {
    return fail(error.message);
  }
}

const { values, positionals: filters } = readArgs();
const concurrency = Number(values.concurrency);
const timeoutSeconds = Number(values.timeout);
if (!Number.isInteger(concurrency) || concurrency < 1) fail("--concurrency must be a whole number, 1 or more");
if (!(timeoutSeconds > 0)) fail("--timeout must be a number of seconds above 0");

/** The command that starts Python 3, or null. Windows can have a `python3` that only opens the Store. */
function findPython() {
  const check = ["-c", "import sys; print(sys.version_info[0])"];
  return ["python3", "python"].find((command) => spawnSync(command, check, { encoding: "utf8" }).stdout?.trim() === "3") ?? null;
}

const files = fs.readdirSync(path.join(root, "scripts"))
  .filter((name) => /^test-.*\.mjs$|^test_.*\.py$/.test(name))
  .filter((name) => !filters.length || filters.some((filter) => name.includes(path.basename(filter))))
  .sort();
if (!files.length) fail(`No test file matches: ${filters.join(", ")}`);

const python = files.some((name) => name.endsWith(".py")) ? findPython() : null;
const skipped = python ? [] : files.filter((name) => name.endsWith(".py"));
const queue = files.filter((name) => !skipped.includes(name));

// Set by `node --test` for its own children: a nested run that sees it reports to that parent instead.
const { NODE_TEST_CONTEXT: _parentRun, ...env } = process.env;
const running = new Set();

/** Stops a test and everything it started: `node --test` runs the file in a process of its own. */
function stop(child) {
  if (isWindows) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  process.on(signal, () => {
    for (const child of running) stop(child);
    process.exit(code);
  });
}

function runFile(name) {
  const file = `scripts/${name}`;
  const [command, args] = name.endsWith(".py")
    ? [python, ["-B", "-m", "unittest", file]]
    : [process.execPath, ["--test", "--test-reporter=spec", file]];
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: root, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
      detached: !isWindows, // its own process group, so stop() reaches the whole tree
    });
    running.add(child);
    const chunks = [];
    let timedOut = false;
    let settled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      stop(child);
    }, timeoutSeconds * 1000);
    const finish = (code, note) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      running.delete(child);
      const output = Buffer.concat(chunks).toString("utf8").trimEnd();
      resolve({
        name, timedOut, passed: code === 0 && !timedOut, seconds: (Date.now() - started) / 1000,
        output: [output, note].filter(Boolean).join("\n"),
      });
    };
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => chunks.push(chunk));
    child.on("error", (error) => finish(1, `Could not start: ${error.message}`));
    child.on("close", (code, signal) => {
      finish(code, timedOut ? `Stopped after ${timeoutSeconds} s.` : signal ? `Ended by ${signal}.` : "");
    });
  });
}

const started = Date.now();
console.log(`Running ${queue.length} test files, ${Math.min(concurrency, queue.length)} at a time.`);

const results = [];
await Promise.all(Array.from({ length: concurrency }, async () => {
  while (queue.length) results.push(await runFile(queue.shift()));
}));

const failed = results.filter((result) => !result.passed).sort((a, b) => a.name.localeCompare(b.name));
const slowest = results.reduce((a, b) => (b.seconds > a.seconds ? b : a), { name: "", seconds: 0 });
console.log(`${results.length - failed.length} passed, ${failed.length} failed in ${Math.round((Date.now() - started) / 1000)} s.`);
if (slowest.name) console.log(`Slowest: ${slowest.name}, ${Math.round(slowest.seconds)} s.`);
if (skipped.length) console.log(`Skipped, Python 3 not found: ${skipped.join(", ")}`);
for (const { name, timedOut } of failed) console.log(`  ${timedOut ? "TIMED OUT" : "FAILED"}  ${name}`);

for (const { name, output } of failed) console.log(`\n===== ${name} =====\n${output}`);

process.exitCode = failed.length ? 1 : 0;
