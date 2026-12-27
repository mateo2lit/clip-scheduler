// "Add this address and sign in", per AI app, for Settings → AI & API. Import-free: a client component uses it.
export type SignInSteps = { id: string; label: string; steps: string[]; code?: { label: string; text: string }; note?: string };

const ALLOW = "A Clip Dash page opens in your browser. Sign in, choose the accounts and what the app may do, and press Allow.";

export function signInSteps(siteUrl: string): SignInSteps[] {
  const url = `${siteUrl.replace(/\/+$/, "")}/api/mcp`;
  return [
    {
      id: "claude",
      label: "Claude",
      steps: ["In Claude, open Settings → Connectors → Add custom connector.", `Name: Clip Dash. URL: ${url}`, "Press Add, then Connect.", ALLOW],
      note: "If it doesn't finish in the Claude desktop app, connect it once on claude.ai. It then works in the desktop and phone apps too.",
    },
    {
      id: "chatgpt",
      label: "ChatGPT",
      steps: [
        "On chatgpt.com, open Settings → Connectors. To add your own connector, ChatGPT may ask you to turn on developer mode first.",
        `Create a connector. Name: Clip Dash. MCP server URL: ${url}. Authentication: OAuth.`,
        "Press Connect.",
        ALLOW,
      ],
      note: "Whether you can add your own connector depends on your ChatGPT plan and workspace.",
    },
    {
      id: "claude_code",
      label: "Claude Code",
      steps: ["Run this in a terminal.", "Start Claude Code, type /mcp, choose clipdash and then Authenticate.", ALLOW],
      code: { label: "Terminal", text: `claude mcp add --transport http clipdash ${url}` },
    },
    {
      id: "codex",
      label: "Codex",
      steps: ["Run these two lines in a terminal, one after the other.", ALLOW],
      code: { label: "Terminal", text: `codex mcp add clipdash --url ${url}\ncodex mcp login clipdash` },
    },
    {
      id: "cursor",
      label: "Cursor",
      steps: ["Add this to ~/.cursor/mcp.json.", "Open Cursor Settings → MCP and press Connect next to clipdash.", ALLOW],
      code: { label: "~/.cursor/mcp.json", text: JSON.stringify({ mcpServers: { clipdash: { url } } }, null, 2) },
    },
    {
      id: "vscode",
      label: "VS Code",
      steps: ["Open the Command Palette and run “MCP: Add Server”.", `Choose HTTP and enter the URL: ${url}. Name it clipdash.`, "When VS Code asks to sign in to Clip Dash, press Allow.", ALLOW],
    },
    {
      id: "grok",
      label: "Grok",
      steps: ["In Grok, open Settings → Connectors → Add custom connector.", `Name: Clip Dash. URL: ${url}`, "Press Connect.", ALLOW],
    },
  ];
}
