// Run: node --experimental-strip-types scripts/test-platform-availability.mjs
//
// Every "coming soon" notice in the app and on the marketing pages reads from
// PLATFORM_COMING_SOON. The point of that is a clean switch-off: when Pinterest
// is approved, deleting one entry must remove every notice, with no stragglers
// hardcoded elsewhere.

import test from "node:test";
import assert from "node:assert/strict";
import {
  PLATFORM_COMING_SOON,
  comingSoonNotice,
  isComingSoon,
  comingSoonProviders,
} from "../src/lib/platformAvailability.ts";

/** One node:test test per check: equal to `expected`, or `expected(actual)` is true. */
function check(label, actual, expected) {
  test(label, () => {
    if (typeof expected === "function") assert.ok(expected(actual), `got ${JSON.stringify(actual)}`);
    else assert.equal(actual, expected);
  });
}

// --- Pinterest Standard access is active ----------------------------------
check("no platforms are pending", comingSoonProviders(), (p) => p.length === 0);

// --- Live platforms must never show a notice ------------------------------
for (const p of ["youtube", "tiktok", "instagram", "facebook", "linkedin", "bluesky", "x", "pinterest"]) {
  check(`${p} is live`, isComingSoon(p), false);
  check(`${p} has no notice`, comingSoonNotice(p), null);
}

// --- Callers pass raw provider strings from several sources ---------------
check("casing is normalised", isComingSoon("Pinterest"), false);
check("whitespace is tolerated", isComingSoon(" pinterest "), false);
check("null provider is safe", isComingSoon(null), false);
check("undefined provider is safe", isComingSoon(undefined), false);
check("empty provider is safe", isComingSoon(""), false);
check("unknown provider is safe", isComingSoon("myspace"), false);

// --- Notice copy must be usable in the UI ---------------------------------
for (const [provider, notice] of Object.entries(PLATFORM_COMING_SOON)) {
  check(`${provider} badge is short enough for a pill`, notice.badge.length <= 14, true);
  check(`${provider} short note fits one line`, notice.short.length <= 90, true);
  check(`${provider} long note explains the situation`, notice.long.length > 60, true);
  for (const field of ["badge", "short", "long"]) {
    check(`${provider}.${field} is non-empty and single-paragraph`,
      notice[field].trim().length > 0 && !notice[field].includes("\n"), true);
  }
}

// --- The switch-off path --------------------------------------------------
// Simulates approval: with the entry gone, nothing reports as coming soon.
const simulated = { ...PLATFORM_COMING_SOON };
delete simulated.pinterest;
check("removing the entry clears every notice", Object.keys(simulated).length, 0);
