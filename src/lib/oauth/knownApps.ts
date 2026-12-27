// The AI apps people can sign in from. This is the whole list: an app that is not here is refused, and
// the name people see always comes from here, never from what an app says about itself.
// Checked against each app's own published document on 27 December 2026.
//
// Adding an app is one entry. `metadata`: the addresses of its client metadata document (its client_id).
// `hosts`: the https hosts it may send people back to. `redirects` / `pattern`: the exact return
// addresses it may register itself with (dynamic registration). `loopback`: the paths it uses when it
// runs on the person's own computer. `ignored`: addresses it is known to list that we cannot use.
// Import-free apart from the address rules, so client code may import it too.
import { httpsAddress, loopbackAddress } from "./addresses";

export type KnownApp = {
  id: string;
  name: string;
  metadata: readonly string[];
  hosts: readonly string[];
  redirects: readonly string[];
  pattern?: RegExp;
  loopback: readonly string[];
  ignored?: RegExp;
  /** We have no proof that it sends `resource`, which every other app here does (see authorize.ts). */
  mayOmitResource?: true;
};

export const KNOWN_APPS: readonly KnownApp[] = [
  {
    id: "claude",
    name: "Claude",
    metadata: ["https://claude.ai/oauth/mcp-oauth-client-metadata"],
    hosts: ["claude.ai", "claude.com"],
    redirects: ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"],
    loopback: [],
  },
  {
    id: "claude_code",
    name: "Claude Code",
    metadata: ["https://claude.ai/oauth/claude-code-client-metadata"],
    hosts: [],
    redirects: [],
    loopback: ["/callback"],
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    metadata: ["https://chatgpt.com/oauth/client.json"],
    hosts: ["chatgpt.com"],
    redirects: ["https://chatgpt.com/connector_platform_oauth_redirect"],
    pattern: /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,200}$/, // one address per connection
    loopback: [],
  },
  {
    id: "codex",
    name: "Codex",
    metadata: ["https://chatgpt.com/oauth/codex/client.json"],
    hosts: [],
    redirects: [],
    loopback: ["/callback"],
  },
  {
    id: "cursor",
    name: "Cursor",
    metadata: ["https://cursor.com/oauth/mcp-client.json"],
    hosts: ["www.cursor.com", "cursor.com", "grok.com"], // its own document lists Grok's address too
    redirects: ["https://www.cursor.com/agents/mcp/oauth/callback", "https://www.cursor.com/bot/mcp/oauth/callback"],
    loopback: ["/callback"],
    ignored: /^cursor:\/\/anysphere\.[a-z0-9-]{1,60}\/[A-Za-z0-9_/-]{1,200}$/, // some builds list it next to the others
  },
  {
    id: "vscode",
    name: "Visual Studio Code",
    metadata: ["https://vscode.dev/oauth/client-metadata.json", "https://insiders.vscode.dev/oauth/client-metadata.json"],
    hosts: ["vscode.dev", "insiders.vscode.dev"],
    redirects: ["https://vscode.dev/redirect", "https://insiders.vscode.dev/redirect"],
    loopback: ["/"],
  },
  {
    id: "grok",
    name: "Grok",
    metadata: ["https://grok.com/oauth/mcp-client.json"],
    hosts: ["grok.com", "console.x.ai"],
    redirects: ["https://grok.com/connectors-oauth-exchange-code/", "https://console.x.ai/connectors-oauth-exchange-code/"],
    loopback: ["/callback"],
    mayOmitResource: true, // xAI's page on connectors does not say; take this out once a real sign-in shows it
  },
];

/** An app that registered itself with addresses on the person's own computer only: any program can do
 *  that, so it gets no app's name. */
export const LOCAL_APP: Pick<KnownApp, "id" | "name"> = { id: "local", name: "An app on your computer" };

/** The app whose metadata document this client_id is, or null. */
export const appByMetadata = (clientId: string): KnownApp | null => KNOWN_APPS.find((a) => a.metadata.includes(clientId)) ?? null;

/** Of the addresses in an app's own document, the ones it may use here. */
export function usableRedirects(app: KnownApp, uris: readonly string[]): string[] {
  return uris.filter((uri) => {
    if (loopbackAddress(uri)) return app.loopback.length > 0;
    const u = httpsAddress(uri);
    return u !== null && app.hosts.includes(u.host);
  });
}

const localPath = (app: KnownApp, uri: string) => {
  const local = loopbackAddress(uri);
  return local !== null && local.query === "" && app.loopback.includes(local.path);
};
const ownRedirect = (app: KnownApp, uri: string) => app.redirects.includes(uri) || (app.pattern?.test(uri) ?? false);

/**
 * The app a self-registration belongs to: every address must be one app's own (its https addresses,
 * its paths on this computer, or an address of it that we leave out). Null when any address is not, or
 * when none of them can be used. `perConnection`: it holds an address made for one connection, of which
 * there can be any number (all other registrations together are a few dozen different ones). Addresses on this computer alone could be anybody's: LOCAL_APP.
 */
export function matchRegistration(uris: readonly string[]): { app: Pick<KnownApp, "id" | "name">; redirectUris: string[]; perConnection: boolean } | null {
  if (uris.length === 0) return null;
  if (uris.every((uri) => loopbackAddress(uri) !== null)) {
    return uris.every((uri) => KNOWN_APPS.some((app) => localPath(app, uri))) ? { app: LOCAL_APP, redirectUris: [...uris], perConnection: false } : null;
  }
  for (const app of KNOWN_APPS) {
    if (!uris.every((uri) => ownRedirect(app, uri) || localPath(app, uri) || app.ignored?.test(uri))) continue;
    const redirectUris = uris.filter((uri) => !app.ignored?.test(uri));
    return redirectUris.length > 0 ? { app, redirectUris, perConnection: redirectUris.some((uri) => app.pattern?.test(uri)) } : null;
  }
  return null;
}

/** The hosts whose connections may approve posts in the chat: there the token never reaches the person's computer. */
export const CHAT_APPROVAL_HOSTS: readonly string[] = ["claude.ai", "claude.com", "chatgpt.com"];

/** True when every address the app registered, and the one it used, is on such a host. */
export function mayOfferChatApproval(usedHost: string, registered: readonly string[]): boolean {
  return CHAT_APPROVAL_HOSTS.includes(usedHost) && registered.length > 0
    && registered.every((uri) => { const u = httpsAddress(uri); return u !== null && CHAT_APPROVAL_HOSTS.includes(u.host); });
}
