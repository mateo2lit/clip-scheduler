/** @jsxImportSource preact */
// The Clip Dash box that Claude, ChatGPT and other apps draw inside a chat (MCP Apps). Built into one
// file by scripts/build-mcp-box.mjs and served by src/lib/mcp/ui/resource.ts. To see it: npm run box:host.
//
// It prepares posts and never approves one. "In-chat approval" would add a button next to "Approve on
// Clip Dash" in Outcome (Box.tsx), shown only when box_submit's _meta carries a ticket.
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { Box, Frame } from "./Box";
import { Host, type Start } from "./host";

const WIDE = 900;

function Root() {
  const [context, setContext] = useState<McpUiHostContext>({});
  const [start, setStart] = useState<Start | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [wide, setWide] = useState(innerWidth >= WIDE);
  const [host] = useState(() => new Host({ start: setStart, failed: setFailed, context: (c) => setContext({ ...c }) }));
  useEffect(() => {
    host.connect().catch(() => setFailed("This app can't show the Clip Dash box. Ask your assistant to prepare the post instead."));
    const resized = () => setWide(innerWidth >= WIDE);
    addEventListener("resize", resized);
    return () => removeEventListener("resize", resized);
  }, [host]);
  return (
    <div class={`${context.displayMode === "fullscreen" ? "full" : ""}${wide ? " wide" : ""}`}>
      {failed ? <Frame><p class="note" role="alert">{failed}</p></Frame>
        : start ? <Box host={host} start={start} context={context} />
        : <Frame><p class="soft" role="status">Opening…</p></Frame>}
    </div>
  );
}

render(<Root />, document.getElementById("box")!);
