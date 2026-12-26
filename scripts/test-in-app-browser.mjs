// Run: node --test scripts/test-in-app-browser.mjs
// Google refuses sign-in inside other apps' browsers, so the sign-in page asks people there, and only
// there, to open it in Safari or Chrome.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadTs } from "./harness.mjs";

const require = createRequire(import.meta.url);
const React = require("react");
const { inAppBrowser, linkToOpenElsewhere } = loadTs("src/lib/inAppBrowser.ts");

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const WEBVIEW = "Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.6723.58 Mobile Safari/537.36";

const IN_APP = [
  ["Instagram", "Safari", `${IPHONE} Mobile/15E148 Instagram 355.0.0.29.90 (iPhone15,2; iOS 18_1; en_US; en; scale=3.00; 1179x2556; 655179154)`],
  ["Instagram", "Chrome", `${WEBVIEW} Instagram 355.0.0.42.103 Android (34/14; 480dpi; 1080x2115; samsung; SM-S918B; dm3q; qcom; en_US; 658190088)`],
  ["TikTok", "Safari", `${IPHONE} Mobile/15E148 musical_ly_37.0.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/en Region/US isDarkMode/1 WKWebView/1 BytedanceWebview/d8a21c6 FalconTag/9A1E`],
  ["TikTok", "Chrome", `${WEBVIEW} trill_370104 BytedanceWebview/d8a21c6 AppName/musical_ly app_version/37.1.4 ByteLocale/en`],
  ["Facebook", "Safari", `${IPHONE} Mobile/22B83 [FBAN/FBIOS;FBAV/489.0.0.41.103;FBBV/657880092;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/18.1;FBSS/3;FBID/phone;FBLC/en_US;FBOP/5]`],
  ["Facebook", "Chrome", `${WEBVIEW} [FB_IAB/FB4A;FBAV/489.0.0.66.81;IABMV/1;]`],
  ["Messenger", "Safari", `${IPHONE} Mobile/22B83 [FBAN/MessengerForiOS;FBAV/483.0.0.42.109;FBBV/658;FBDV/iPhone15,2;FBSN/iOS]`],
  ["Threads", "Safari", `${IPHONE} Mobile/15E148 Barcelona 355.0.0.20.108 (iPhone15,2; iOS 18_1; en_US; en; scale=3.00; 1179x2556; 6)`],
  ["Snapchat", "Safari", `${IPHONE} Version/18.1 Mobile/15E148 Snapchat/13.17.0.35 (like Safari/8620.1.16.10.11, panda)`],
  ["X", "Safari", `${IPHONE} Mobile/15E148 Twitter for iPhone/10.67`],
  ["LinkedIn", "Safari", `${IPHONE} Mobile/22B83 [LinkedInApp]/9.30.1042`],
  ["Pinterest", "Safari", `${IPHONE} Mobile/22B83 [Pinterest/iOS]`],
  [null, "Chrome", WEBVIEW],
];

const NORMAL = {
  "Safari on iPhone": `${IPHONE} Version/18.1 Mobile/15E148 Safari/604.1`,
  "Safari on iPad (asks for the desktop site)": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  "Chrome on iPhone": `${IPHONE} CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1`,
  "Firefox on iPhone": `${IPHONE} FxiOS/133.0 Mobile/15E148 Safari/605.1.15`,
  "Google app on iPhone": `${IPHONE} GSA/343.0.695551749 Mobile/15E148 Safari/604.1`,
  "home screen app on iPhone": `${IPHONE} Mobile/15E148`,
  "Chrome on Android": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  "Samsung Internet": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36",
  "Firefox on Android": "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0",
  "Chrome on Windows": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Edge on Windows": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  "Firefox on Linux": "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  "Facebook's link preview robot": "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  "Pinterest's robot": "Mozilla/5.0 (compatible; Pinterestbot/1.0; +http://www.pinterest.com/bot.html)",
};

test("the browsers inside Instagram, TikTok, Facebook and others are recognised", () => {
  for (const [app, openIn, ua] of IN_APP) assert.deepEqual({ ...inAppBrowser(ua) }, { app, openIn }, ua);
});

test("ordinary browsers never are", () => {
  for (const [name, ua] of Object.entries(NORMAL)) assert.equal(inAppBrowser(ua), null, name);
  for (const none of ["", null, undefined]) assert.equal(inAppBrowser(none), null);
});

test("the link to copy opens the form that was showing, without messages or an email address", () => {
  assert.equal(linkToOpenElsewhere("https://clipdash.test/login?error=x&email=a%40b.test", "signup"), "https://clipdash.test/login?mode=signup");
  assert.equal(linkToOpenElsewhere("https://clipdash.test/login?mode=signup&redirect=%2Finvites", "login"), "https://clipdash.test/login?redirect=%2Finvites");
});

test("the message names the app and the browser, has a copy button, and leaves email sign-in alone", () => {
  const { InAppBrowserMessage } = loadTs("src/components/InAppBrowserNotice.tsx", { mocks: { react: React, "react/jsx-runtime": require("react/jsx-runtime") } });
  const render = (props) => require("react-dom/server").renderToStaticMarkup(React.createElement(InAppBrowserMessage, { link: null, onCopy() {}, ...props }));
  const html = render({ found: { app: "Instagram", openIn: "Safari" } });
  assert.match(html, /Open this page in Safari/);
  assert.match(html, /Instagram&#x27;s browser/);
  assert.match(html, /<button[^>]*>Copy link<\/button>/);
  assert.match(html, /Signing in with your email works here too/);
  assert.match(render({ found: { app: null, openIn: "Chrome" } }), /another app&#x27;s browser/);
  assert.match(render({ found: { app: "TikTok", openIn: "Chrome" }, link: { url: "https://clipdash.test/login", copied: true } }), /Copied\. Now open Chrome/);
  assert.match(render({ found: { app: "TikTok", openIn: "Chrome" }, link: { url: "https://clipdash.test/login", copied: false } }), /Couldn&#x27;t copy.*https:\/\/clipdash\.test\/login/);
});
