#!/usr/bin/env node
/**
 * Post-build patch: add ffmpeg-static's binary and metadata to the worker
 * route's NFT (Next File Trace) so Vercel ships them inside the lambda.
 *
 * next.config.js already lists these files in outputFileTracingIncludes, so this normally finds
 * nothing to add. It stays as a second check: without the binary the worker cannot remux
 * QuickTime videos for Bluesky, and the build would not say so. (ffmpeg-static's package.json
 * doesn't list its binary in `files`, so tracing alone skips it.)
 *
 * Hosts that use a Next.js build adapter read the trace inside `next build`, before this runs;
 * there only the setting in next.config.js counts.
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROUTES = [
  "src/app/api/worker/run-scheduled/route", // adjust here if more routes need ffmpeg
];

const FFMPEG_FILES = [
  "node_modules/ffmpeg-static/ffmpeg",
  "node_modules/ffmpeg-static/ffmpeg.exe",
  "node_modules/ffmpeg-static/index.js",
  "node_modules/ffmpeg-static/package.json",
];

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function patchTrace(routeKey) {
  // .next/server/app/api/worker/run-scheduled/route.js.nft.json
  const traceFile = path.join(
    ".next",
    "server",
    routeKey.replace(/^src\//, "") + ".js.nft.json"
  );
  if (!(await fileExists(traceFile))) {
    console.warn(`[patch-ffmpeg-trace] trace file not found: ${traceFile}`);
    return;
  }

  const raw = await fs.readFile(traceFile, "utf8");
  const trace = JSON.parse(raw);
  const before = trace.files.length;

  const traceDir = path.dirname(traceFile);
  const projectRoot = process.cwd();

  for (const f of FFMPEG_FILES) {
    const abs = path.join(projectRoot, f);
    if (!(await fileExists(abs))) continue; // skip platform-specific files that don't exist
    const rel = path.relative(traceDir, abs).split(path.sep).join("/");
    if (!trace.files.includes(rel)) trace.files.push(rel);
  }

  await fs.writeFile(traceFile, JSON.stringify(trace, null, 0));
  console.log(
    `[patch-ffmpeg-trace] ${routeKey}: ${before} → ${trace.files.length} files`
  );
}

(async () => {
  for (const r of ROUTES) await patchTrace(r);
  if (process.env.VERCEL_ENV === "preview") {
    // Exercise the installed video binary with a generated MOV. The test intercepts
    // every provider and database call and never uses an account or a real upload.
    const tracePath = ".next/server/app/api/worker/run-scheduled/route.js.nft.json";
    const trace = JSON.parse(await fs.readFile(tracePath, "utf8"));
    const binary = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
    if (!trace.files.some(file => file.endsWith("/ffmpeg-static/" + binary))) {
      throw new Error("Missing video tool in the posting worker");
    }
    execFileSync(process.execPath, ["--test", "--test-name-pattern=QuickTime", "scripts/test-bluesky-video.mjs"], {
      stdio: "inherit",
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP },
    });
  }
})();
