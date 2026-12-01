// A live capture's provider body adapted to the one wire view. The body is an open record in the wire's own
// vocabulary (OpenAI-compatible and Anthropic differ), so every field is narrowed here rather than cast; a row this
// app's own sends cannot produce — no role, no tool name — is skipped rather than given a made-up one.

import type { WireCapture } from "@orb/contracts/debug";
import type { WireMessage, WireTool, WireView } from "./wire-view.tsx";
import {
  WIRE_CAPTURE_MESSAGES_HEADING,
  WIRE_CAPTURE_MESSAGES_WHAT,
  WIRE_CAPTURE_PARAMS_EMPTY,
  WIRE_CAPTURE_SYSTEM_GLOSS,
  WIRE_CAPTURE_SYSTEM_HEADING,
} from "./wire-view-names.ts";

const CAPTURE_STRUCTURE_KEYS: ReadonlySet<string> = new Set(["messages", "system", "tools"]);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

// A string content as it was; content blocks or parts as the literal JSON the wire carried, never a paraphrase of
// blocks this app did not send.
function contentText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  return content === undefined ? "" : JSON.stringify(content);
}

function capturedMessage(raw: unknown): WireMessage | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const role = raw["role"];
  if (typeof role !== "string") {
    return undefined;
  }
  return { role, content: contentText(raw["content"]) };
}

function capturedTool(raw: unknown): WireTool | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  // Anthropic nests the schema beside the name; OpenAI-compatible bodies nest name and schema under `function`.
  const nested = raw["function"];
  const definition = isRecord(nested) ? nested : raw;
  const name = definition["name"];
  if (typeof name !== "string") {
    return undefined;
  }
  return { name, schema: definition["parameters"] ?? definition["input_schema"] };
}

/** Read a live capture's provider body as {@link WireView} reads it: the top-level system field as a slab, the
 *  messages as role-labelled rows, the tool definitions, and every other body key as a send setting. */
export function wireViewOfCapture(capture: WireCapture): WireView {
  const { body } = capture;
  const rows = listOf(body["messages"]).flatMap((raw) => {
    const message = capturedMessage(raw);
    return message === undefined ? [] : [message];
  });
  const tools = listOf(body["tools"]).flatMap((raw) => {
    const tool = capturedTool(raw);
    return tool === undefined ? [] : [tool];
  });
  const values = Object.fromEntries(Object.entries(body).filter(([key]) => !CAPTURE_STRUCTURE_KEYS.has(key)));
  const system = body["system"];
  return {
    slabs: typeof system === "string" ? [{ heading: WIRE_CAPTURE_SYSTEM_HEADING, gloss: WIRE_CAPTURE_SYSTEM_GLOSS, text: system }] : [],
    messages: rows.length === 0 ? null : { heading: `${WIRE_CAPTURE_MESSAGES_HEADING} (${String(rows.length)})`, what: WIRE_CAPTURE_MESSAGES_WHAT, rows },
    tools,
    params: { values, empty: WIRE_CAPTURE_PARAMS_EMPTY },
  };
}
