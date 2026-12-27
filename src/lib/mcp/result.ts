// Success results for MCP tools: structuredContent plus one short text block, kept within budget,
// and the JSON Schemas that tools/list shows.
import { z } from "zod";
import type { ToolCallResult } from "./types";

export const MCP_MAX_RESULT_BYTES = 65_536;
export const MCP_MAX_TEXT_CHARS = 2_000;
export const SHORTENED_TEXT_CHARS = 1_000;

const SHORTENED_KEYS = new Set(["caption", "title", "description"]);
// When cutting to SHORTENED_TEXT_CHARS is not enough (multi-byte text: a CJK character is 3 bytes),
// the same fields are cut shorter, step by step, before giving up.
const FALLBACK_SHORTENED_CHARS = [500, 250, 100];

/** Size of a value as the client receives it: UTF-8 bytes of its JSON. */
export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

/**
 * The most the text block can add to a result: MCP_MAX_TEXT_CHARS code units at 6 bytes each (the
 * worst case in JSON, a control character escaped as \u00XX), plus the content wrapper around it.
 */
export const MCP_TEXT_RESERVE_BYTES =
  MCP_MAX_TEXT_CHARS * 6 + jsonBytes({ content: [{ type: "text", text: "" }], structuredContent: null }) - jsonBytes(null);
/** structuredContent's share of MCP_MAX_RESULT_BYTES: what is left after the text's reserve, so both always fit together. */
export const MCP_MAX_DATA_BYTES = MCP_MAX_RESULT_BYTES - MCP_TEXT_RESERVE_BYTES;

/** The first `n` UTF-16 code units of `text`, one fewer when the cut would split a surrogate pair. */
export function headOf(text: string, n: number): string {
  const code = text.charCodeAt(n - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? n - 1 : n);
}

/** Text longer than `max` characters becomes its first max - 1 characters plus "…". */
export function capText(text: string, max: number = MCP_MAX_TEXT_CHARS): string {
  return text.length > max ? `${headOf(text, max - 1)}…` : text;
}

export function toolSuccess(data: Record<string, unknown>, text: string, meta?: Record<string, unknown>): ToolCallResult {
  return { content: [{ type: "text", text: capText(text) }], structuredContent: data, ...(meta ? { _meta: meta } : {}) };
}

function shortenTexts(value: unknown, max: number): unknown {
  if (Array.isArray(value)) return value.map((v) => shortenTexts(v, max));
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    out[key] = typeof v === "string" && SHORTENED_KEYS.has(key) && v.length > max ? `${headOf(v, max)}…` : shortenTexts(v, max);
  }
  return out;
}

/**
 * The result unchanged while it fits MCP_MAX_DATA_BYTES (UTF-8 bytes; the rest of the 64 KiB is the
 * text block's); otherwise a copy whose captions, titles and descriptions longer than
 * SHORTENED_TEXT_CHARS are cut (shorter still if needed), with text_shortened: true. Still over
 * budget throws (the dispatcher answers internal_error).
 */
export function fitResult<T extends Record<string, unknown>>(data: T): T {
  if (jsonBytes(data) <= MCP_MAX_DATA_BYTES) return data;
  for (const max of [SHORTENED_TEXT_CHARS, ...FALLBACK_SHORTENED_CHARS]) {
    const fitted = { ...(shortenTexts(data, max) as T), text_shortened: true };
    if (jsonBytes(fitted) <= MCP_MAX_DATA_BYTES) return fitted;
  }
  throw new Error("mcp result over budget");
}

type JsonNode = Record<string, unknown>;

/**
 * JSON Schema (draft 2020-12, no $schema key) of a zod schema, with `docs` set as descriptions by
 * dot path through `properties` (array items and the one non-null branch of a nullable are stepped
 * into). A path that does not exist throws.
 */
export function jsonSchemaOf(schema: z.ZodType, io: "input" | "output", docs: Record<string, string> = {}): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { target: "draft-2020-12", io, unrepresentable: "any" }) as JsonNode;
  delete out.$schema;
  const inner = (node: JsonNode): JsonNode | null => {
    if (node.type === "array" && typeof node.items === "object" && node.items !== null) return node.items as JsonNode;
    if (!Array.isArray(node.anyOf)) return null;
    const branches = (node.anyOf as JsonNode[]).filter((b) => b.type !== "null");
    return branches.length === 1 && branches.length < node.anyOf.length ? branches[0] : null;
  };
  for (const [path, text] of Object.entries(docs)) {
    let node = out;
    for (const seg of path.split(".")) {
      for (let next = inner(node); next; next = inner(node)) node = next;
      const next = (node.properties as Record<string, JsonNode> | undefined)?.[seg];
      if (!next) throw new Error(`field docs: no property "${seg}" in ${path}`);
      node = next;
    }
    node.description = text;
  }
  return out;
}
