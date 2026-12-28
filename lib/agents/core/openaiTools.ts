import { zodToJsonSchema } from "zod-to-json-schema";
import type { Tool } from "./types";
import type { NimToolSpec, NimToolChoice } from "@/lib/llm/toolCallTypes";

/**
 * Tool-schema normalization for OpenAI-compatible providers (NVIDIA NIM /
 * vLLM). Converts a `Tool`'s Zod contract into a strict JSON Schema parameters
 * object that vLLM/NIM accept without parser-hint / strict-mode mismatches.
 *
 * Use `zod-to-json-schema` (not the hand-rolled `zodToGeminiParameters`) because
 * it correctly handles nested arrays, unions, enums, and optional fields — the
 * exact strict-format requirements NIM enforces.
 */

/** Convert one Tool into an OpenAI `tools[]` entry. */
export function zodToOpenAIToolSpec(tool: Tool): NimToolSpec {
  // A named conversion emits a root $ref plus definitions. Removing those
  // would erase all parameters. Emit the schema inline, including nested rules.
  const parameters = zodToJsonSchema(tool.schema, {
    target: "openApi3",
    $refStrategy: "none",
  }) as Record<string, unknown>;

  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters,
    },
  };
}

/** Convert the full registry into an OpenAI `tools[]` array. */
export function zodToOpenAITools(tools: Tool[]): NimToolSpec[] {
  return tools.map(zodToOpenAIToolSpec);
}

/**
 * Build a `tool_choice` value. NIM/vLLM accept `"auto"`, `"none"`, or a named
 * `{ type:"function", function:{ name } }`. Default is `"auto"`.
 */
export function buildToolChoice(
  toolName?: string,
): NimToolChoice {
  if (!toolName) return "auto";
  if (toolName === "none") return "none";
  return { type: "function", function: { name: toolName } };
}