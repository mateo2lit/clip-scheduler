// Run: node --test scripts/test-sign-in-flow.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./harness.mjs";

const flow = loadTs("src/lib/signInFlow.ts");
const q = (s) => new URLSearchParams(s);

test("/login opens the sign-up form only when asked to", () => {
  assert.equal(flow.loginModeFromParams(q("mode=signup")), "signup");
  assert.equal(flow.loginModeFromParams(q("mode=signup&redirect=/uploads")), "signup");
  for (const s of ["", "mode=login", "mode=forgot", "mode=SIGNUP2"]) assert.equal(flow.loginModeFromParams(q(s)), "login", s);
});

test("/login keeps redirect and next, for this site only", () => {
  assert.equal(flow.loginRedirectFromParams(q("redirect=%2Fuploads%3Fdraft%3Dg1&mode=signup")), "/uploads?draft=g1");
  assert.equal(flow.loginRedirectFromParams(q("next=/settings")), "/settings");
  assert.equal(flow.loginRedirectFromParams(q("redirect=//evil.example")), null);
  assert.equal(flow.loginRedirectFromParams(q("next=https://evil.example")), null);
  assert.equal(flow.loginRedirectFromParams(q("invite=1&email=a@example.test")), "/invites");
  assert.equal(flow.loginRedirectFromParams(q("")), null);
});

test("the page asked for survives Google sign-in and the confirmation email", () => {
  assert.equal(flow.authCallbackUrl("https://clipdash.test", null), "https://clipdash.test/auth/callback");
  const url = new URL(flow.authCallbackUrl("https://clipdash.test", "/uploads?draft=g1&tab=2"));
  assert.equal(url.searchParams.get("next"), "/uploads?draft=g1&tab=2");
});

test("after signing in: new users onboard, invites are shown first, others go where they asked", () => {
  const to = (next, isNew, pendingInvites) => flow.afterSignInDestination({ next, isNew, pendingInvites });
  assert.equal(to(null, false, 0), "/dashboard");
  assert.equal(to(null, true, 0), "/onboarding");
  assert.equal(to("/uploads", true, 0), "/onboarding");
  assert.equal(to("/uploads", false, 2), "/uploads");
  assert.equal(to(null, false, 1), "/invites");
  assert.equal(to(null, true, 1), "/invites?new=1");
  assert.equal(to("/invites", true, 0), "/invites?new=1");
  assert.equal(to("/reset-password", false, 1), "/reset-password");
});

async function renderPage(file, search, browser = null) {
  const React = (await import("react")).default;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const link = ({ href, children }) => React.createElement("a", { href }, children);
  const page = loadTs(file, {
    mocks: {
      react: { ...React, useState: (...args) => React.useState(args.length ? args[0] : browser) },
      "@phosphor-icons/react/dist/ssr": { EnvelopeSimple: () => null },
      "react/jsx-runtime": await import("react/jsx-runtime"),
      "next/navigation": { useSearchParams: () => q(search), useRouter: () => ({}) },
      "next/link": { __esModule: true, default: link },
      "./supabaseClient": { supabase: {} },
      "@/components/LogoLink": { LogoLink: () => null },
    },
  });
  return renderToStaticMarkup(React.createElement(page.default));
}

test("the sign-up link shows the sign-up form with the terms, and plain /login still shows sign-in", async () => {
  const signup = await renderPage("src/app/login/LoginClient.tsx", "mode=signup");
  assert.match(signup, /<h1[^>]*>Create an account<\/h1>/);
  assert.match(signup, /Schedule your videos across 8 platforms\./);
  assert.match(signup, /<label[^>]*><span[^>]*>Email<\/span><input/);
  assert.match(signup, /<label[^>]*><span[^>]*>Password<\/span><input/);
  assert.match(signup, /Continue with Google/);
  assert.match(signup, />or</);
  assert.match(signup, /href="\/terms"/);
  assert.match(signup, /href="\/privacy"/);
  const login = await renderPage("src/app/login/LoginClient.tsx", "");
  assert.match(login, /<h1[^>]*>Welcome back<\/h1>/);
  assert.match(login, /Sign in with your email and password\./);
  assert.doesNotMatch(login, /Schedule your videos/);
  assert.doesNotMatch(login, /href="\/terms"/);
  assert.match(await renderPage("src/app/login/LoginClient.tsx", "redirect=/invites"), /To answer your team invite, sign in/);
});

test("inside an app the Google button and divider give way to the notice, with email still available", async () => {
  for (const search of ["mode=signup", ""]) {
    const html = await renderPage("src/app/login/LoginClient.tsx", search, { app: "Instagram", openIn: "Safari" });
    assert.match(html, /Want to use Google\?/);
    assert.doesNotMatch(html, /Continue with Google|>or</);
    assert.match(html, /type="email"/);
    assert.match(html, /type="password"/);
  }
});
