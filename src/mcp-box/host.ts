// The box's side of MCP Apps: what the chat app tells it, and the few things it asks the app to do.
import { App, applyDocumentTheme, applyHostFonts, applyHostStyleVariables, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/client";
import { OpenPostBoxInput, PostDraftSchema, normalizeDraft, EMPTY_DRAFT, type PostDraft } from "@/lib/postBox/draft";

export type ToolAnswer = { ok: true; data: Record<string, any>; meta: Record<string, any> } | { ok: false; code: string | null; message: string };
export type Start = { boxId: string | null; draft: PostDraft };

const BOX_META_KEY = "clipdash/box";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;
/** Some apps never pass on the assistant's result; the box then starts from its arguments. */
const RESULT_WAIT_MS = 8_000;

export class Host {
  readonly app = new App({ name: "Clip Dash", version: "1.0.0" }, { availableDisplayModes: ["inline", "fullscreen"] }, { autoResize: true });
  private args: unknown = null;
  private started = false;

  constructor(private readonly on: { start: (s: Start) => void; failed: (message: string) => void; context: (c: McpUiHostContext) => void }) {
    // Every handler is set before connect(): the app may send its messages right away.
    this.app.addEventListener("toolinput", (p) => {
      this.args = p.arguments ?? {};
      setTimeout(() => this.start(null), RESULT_WAIT_MS);
    });
    this.app.addEventListener("toolresult", (p) => this.start(p as CallToolResult));
    this.app.addEventListener("toolcancelled", () => { if (!this.started) this.on.failed("This was stopped before the box opened. Ask your assistant to open it again."); });
    this.app.addEventListener("hostcontextchanged", () => this.context());
    this.app.onteardown = async () => ({});
  }

  async connect(): Promise<void> {
    await this.app.connect();
    this.context();
  }

  private context(): void {
    const c = this.app.getHostContext() ?? {};
    if (c.theme) applyDocumentTheme(c.theme);
    if (c.styles?.variables) applyHostStyleVariables(c.styles.variables);
    if (c.styles?.css?.fonts) applyHostFonts(c.styles.css.fonts);
    for (const side of ["top", "right", "bottom", "left"] as const) {
      document.documentElement.style.setProperty(`--safe-${side}`, `${Number(c.safeAreaInsets?.[side]) || 0}px`);
    }
    this.on.context(c);
  }

  private start(result: CallToolResult | null): void {
    if (this.started) return;
    const text = result?.content?.find((c) => c.type === "text")?.text ?? "";
    if (result?.isError) {
      this.started = true;
      this.on.failed(errorOf(result).message);
      return;
    }
    const data = result?.structuredContent as { box_id?: unknown; draft?: unknown } | undefined;
    const draft = PostDraftSchema.safeParse(data?.draft);
    const args = OpenPostBoxInput.safeParse(this.args ?? {});
    this.started = true;
    this.on.start({
      // The id is what stops this chat from ever making the posts twice, so it is also looked for in the text.
      boxId: typeof data?.box_id === "string" ? data.box_id : (UUID.exec(text)?.[0] ?? null),
      draft: draft.success ? draft.data : args.success ? normalizeDraft(args.data).draft : EMPTY_DRAFT,
    });
  }

  /** One of the box's own tools. Never throws. */
  async call(name: string, args: Record<string, unknown>): Promise<ToolAnswer> {
    try {
      const r = await this.app.callServerTool({ name, arguments: args });
      if (r.isError) return errorOf(r);
      const meta = (r._meta as Record<string, any> | undefined)?.[BOX_META_KEY];
      return { ok: true, data: (r.structuredContent ?? {}) as Record<string, any>, meta: meta && typeof meta === "object" ? meta : {} };
    } catch {
      return { ok: false, code: null, message: "Couldn't reach Clip Dash. Check your connection, then try again." };
    }
  }

  /** Opens a page outside the chat. False when the app would not: the box then shows the address. */
  async open(url: string): Promise<boolean> {
    try {
      return !(await this.app.openLink({ url })).isError;
    } catch {
      return false;
    }
  }

  /** Tells the assistant what happened: quietly where the app can, else as a message the person sends. */
  async tell(text: string): Promise<void> {
    const can = this.app.getHostCapabilities();
    const content = [{ type: "text" as const, text }];
    try {
      if (can?.updateModelContext) await this.app.updateModelContext({ content });
      else if (can?.message) await this.app.sendMessage({ role: "user", content });
    } catch {
      // The assistant can still ask get_post.
    }
  }

  canGoFull(): boolean {
    return this.app.getHostContext()?.availableDisplayModes?.includes("fullscreen") ?? false;
  }
  async mode(mode: "inline" | "fullscreen"): Promise<boolean> {
    try {
      return (await this.app.requestDisplayMode({ mode })).mode === mode;
    } catch {
      return false;
    }
  }

  /** What the person has filled in so far, for when the chat is opened again. Only where the app keeps it. */
  save(state: Record<string, unknown>): void {
    const room = this.app.getHostCapabilities()?.viewState;
    if (!room || room.readOnly || new TextEncoder().encode(JSON.stringify(state)).length > room.maxBytes) return;
    this.app.setViewState(state).catch(() => {});
  }
  saved(): Record<string, unknown> | null {
    return this.app.getHostContext()?.viewState ?? null;
  }
}

function errorOf(r: CallToolResult): { ok: false; code: string | null; message: string } {
  const e = (r.structuredContent as { error?: { code?: unknown; message?: unknown } } | undefined)?.error;
  const text = r.content?.find((c) => c.type === "text")?.text;
  return { ok: false, code: typeof e?.code === "string" ? e.code : null, message: String(e?.message ?? text ?? "Something went wrong. Try again in a moment.").slice(0, 600) };
}
