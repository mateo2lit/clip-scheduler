// Shapes shared by the MCP tools, the dispatcher and the library adapter. Types only, plus defineTool.
import type { z } from "zod";
import type { Actor } from "@/lib/auth/actor";
import type { ApiErrorCode } from "@/lib/apiV1/errors";

export type ToolAnnotations = { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };

export type ToolOutcome<O> = { data: O; text: string };

export type McpTool<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> = {
  name: string;
  title: string;
  description: string;
  annotations: ToolAnnotations;
  write: boolean; // counts against the write rate-limit bucket
  input: I;
  output: O;
  fieldDocs?: Record<string, string>; // dot paths through properties; array items are implicit
  errors: ApiErrorCode[]; // tool-specific codes (documentation + contract test)
  run: (actor: Actor, args: z.output<I>) => Promise<ToolOutcome<z.input<O>>>;
};

export type AnyMcpTool = McpTool<any, any>;

/** Identity function that lets TypeScript infer a tool's input and output types. */
export function defineTool<I extends z.ZodType, O extends z.ZodType>(t: McpTool<I, O>): McpTool<I, O> {
  return t;
}

export type ToolCallResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: true;
};
