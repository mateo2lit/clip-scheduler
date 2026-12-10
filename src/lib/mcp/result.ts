// Success results for MCP tools: structuredContent plus one short text block, kept within budget,
// and the JSON Schemas that tools/list shows.
import { z } from "zod";
import type { ToolCallResult } from "./types";

export const MCP_MAX_RESULT_BYTES = 65_536;
export const MCP_MAX_TEXT_CHARS = 2_000;
export const SHORTENED_TEXT_CHARS = 1_000;

const SHORTENED_KEYS = new Set(["caption", "title", "description"]);

/** Text longer than `max` characters becomes its first max - 1 characters plus "…". */
export function capText(text: string, max: number = MCP_MAX_TEXT_CHARS): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function toolSuccess(data: Record<string, unknown>, text: string): ToolCallResult {
  return { content: [{ type: "text", text: capText(text) }], structuredContent: data };
}

function shortenTexts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shortenTexts);
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    out[key] = typeof v === "string" && SHORTENED_KEYS.has(key) && v.length > SHORTENED_TEXT_CHARS
      ? `${v.slice(0, SHORTENED_TEXT_CHARS)}…`
      : shortenTexts(v);
  }
  return out;
}

/**
 * The result unchanged while it fits MCP_MAX_RESULT_BYTES; otherwise a copy whose captions, titles
 * and descriptions longer than SHORTENED_TEXT_CHARS are cut, with text_shortened: true. Still over
 * budget throws (the dispatcher answers internal_error).
 */
export function fitResult<T extends Record<string, unknown>>(data: T): T {
  if (JSON.stringify(data).length <= MCP_MAX_RESULT_BYTES) return data;
  const fitted = { ...(shortenTexts(data) as T), text_shortened: true };
  if (JSON.stringify(fitted).length > MCP_MAX_RESULT_BYTES) throw new Error("mcp result over budget");
  return fitted;
}

type JsonNode = Record<string, unknown>;

/**
 * JSON Schema (draft 2020-12, no $schema key) of a zod schema, with `docs` set as descriptions by
 * dot path through `properties` (array items are stepped into). A path that does not exist throws.
 */
export function jsonSchemaOf(schema: z.ZodType, io: "input" | "output", docs: Record<string, string> = {}): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { target: "draft-2020-12", io, unrepresentable: "any" }) as JsonNode;
  delete out.$schema;
  for (const [path, text] of Object.entries(docs)) {
    let node = out;
    for (const seg of path.split(".")) {
      while (node.type === "array" && typeof node.items === "object" && node.items !== null) node = node.items as JsonNode;
      const next = (node.properties as Record<string, JsonNode> | undefined)?.[seg];
      if (!next) throw new Error(`field docs: no property "${seg}" in ${path}`);
      node = next;
    }
    node.description = text;
  }
  return out;
}
