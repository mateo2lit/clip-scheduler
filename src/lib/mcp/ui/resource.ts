// The Clip Dash box as an MCP Apps resource (extension io.modelcontextprotocol/ui, spec 2026-01-26): one
// self-contained HTML file that Claude, ChatGPT and others draw inside the chat. Built from
// src/mcp-box by scripts/build-mcp-box.mjs. It holds no secret and no customer data; those come from
// the tools it calls.
import { BOX_HTML } from "./box.generated";

export const UI_EXTENSION = "io.modelcontextprotocol/ui";
export const UI_MIME_TYPE = "text/html;profile=mcp-app";

/**
 * Hosts cache a box by its address, and old chats keep asking for the one they were opened with. So a
 * change that old results or tools could not work with gets a new number, and the old address stays here.
 */
export const POST_BOX_URI = "ui://clipdash/post-box-v1.html";
export const BOX_RESOURCES = [{ uri: POST_BOX_URI, name: "Clip Dash post box", title: "Clip Dash post box" }] as const;

const CLIENT_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";

/**
 * Whether the app that sent this request says it can draw boxes. Only the 2026 protocol says so on
 * every request; null = it says nothing. It decides wording, never permissions: any client can claim it.
 */
export function drawsBoxes(envelope: unknown): boolean | null {
  const capabilities = (envelope as Record<string, { extensions?: Record<string, { mimeTypes?: unknown } | undefined> } | undefined> | undefined)?.[CLIENT_CAPABILITIES];
  if (!capabilities) return null;
  const types = capabilities.extensions?.[UI_EXTENSION]?.mimeTypes;
  return Array.isArray(types) && types.includes(UI_MIME_TYPE);
}

/** Where the person's own videos are stored: the only place outside itself the box may load from. */
function storageOrigin(): string[] {
  try {
    return [new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").origin];
  } catch {
    return [];
  }
}

export function boxResource(uri: string) {
  return {
    uri,
    mimeType: UI_MIME_TYPE,
    text: BOX_HTML,
    // No connectDomains, frames or permissions: the box talks to Clip Dash only through the app's own tool calls.
    _meta: { ui: { prefersBorder: true, csp: { resourceDomains: storageOrigin() } } },
  };
}
