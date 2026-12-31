// The only Next.js config file. Next reads next.config.js before next.config.mjs, so never add a
// second one: it would be ignored without a warning.
//
// The posting worker loads ffmpeg-static at run time (src/lib/videoRemux.ts), so its files are listed
// in outputFileTracingIncludes below. scripts/patch-ffmpeg-trace.mjs checks them again after a build.

// Sent with every page and API answer. No Content-Security-Policy yet: the app loads scripts and
// media from several other sites, so one has to be tried in report-only mode first.
const securityHeaders = [
  // Nothing on the site shows our own pages in a frame.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // This host only: no includeSubDomains or preload, which are hard to take back.
  { key: "Strict-Transport-Security", value: "max-age=63072000" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

// The pages where someone connects an AI app: never in a frame, never kept, and their address (it holds
// the request's id) never passed on.
const connectAppHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "no-store" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // IMPORTANT:
  // Do NOT use `output: "export"` for this app.
  // We rely on API routes (OAuth callbacks, worker endpoints, etc.)
  // and those cannot be used with static export.
  reactStrictMode: true,
  poweredByHeader: false,
  // Otherwise `next dev` writes an AGENTS.md into the repo on every run.
  agentRules: false,
  // The same for the upgrade reminders it adds there.
  experimental: { agentUpgrade: false },
  outputFileTracingIncludes: {
    "/api/worker/run-scheduled": ["./node_modules/ffmpeg-static/{ffmpeg,ffmpeg.exe,index.js,package.json}"],
  },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      { source: "/oauth/:path*", headers: connectAppHeaders },
      // From Next 16 these replace a header the route sets itself, so its stricter value is repeated here.
      { source: "/api/support/tickets/:id/resolve", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
    ];
  },
  // Where AI apps look up how to sign in. Rewrites, not an app/.well-known folder: TypeScript's file
  // pattern skips folders that start with a dot. The routes answer 404 while OAUTH_SIGN_IN is off.
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/.well-known/oauth-protected-resource", destination: "/api/oauth/resource-metadata" },
        { source: "/.well-known/oauth-protected-resource/api/mcp", destination: "/api/oauth/resource-metadata" },
        { source: "/.well-known/oauth-authorization-server", destination: "/api/oauth/server-metadata" },
      ],
    };
  },
};

module.exports = nextConfig;
