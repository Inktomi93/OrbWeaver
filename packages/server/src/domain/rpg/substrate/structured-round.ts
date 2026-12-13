import type { RpgStateRoundTool, RpgStructuredChanges, RpgToolCall } from "@orb/contracts/rpg";

/** The reply's one root field: the ordered list of tool calls the model would otherwise have made. */
export const RPG_STATE_CHANGES_FIELD = "changes";
const CHANGE_TOOL_KEY = "tool";
const CHANGE_ARGS_KEY = "args";

/**
 * The response schema for a structured state round, generated from the round's own tool list so the two
 * vehicles can never offer different write surfaces. Each tool is one `anyOf` member pinning `tool` to its name
 * and `args` to that tool's parameters; `minItems: 1` makes a quiet beat say `no_changes` rather than return
 * nothing. The root is an object because an OpenAI-compatible `json_schema` must be one.
 *
 * Generic over `projected`'s brand, like the other constrainers: `projected` is the constrained extraction schema
 * the tools' parameters were lifted from, and every node added here is an object pinned
 * `additionalProperties: false`, so the result is as wire-ready as its source.
 */
export function stateRoundChangesSchema<S extends Record<string, unknown>>(_projected: S, tools: readonly RpgStateRoundTool[]): S {
  const members = tools.map((tool) => ({
    type: "object",
    description: tool.description,
    properties: {
      [CHANGE_TOOL_KEY]: { type: "string", enum: [tool.name] },
      [CHANGE_ARGS_KEY]: tool.inputSchema,
    },
    required: [CHANGE_TOOL_KEY, CHANGE_ARGS_KEY],
    additionalProperties: false,
  }));
  const changes: Record<string, unknown> = {
    type: "object",
    properties: { [RPG_STATE_CHANGES_FIELD]: { type: "array", minItems: 1, items: { anyOf: members } } },
    required: [RPG_STATE_CHANGES_FIELD],
    additionalProperties: false,
  };
  return changes as S;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Decode a structured state reply into tool calls, or `null` when the reply is not `{changes: [...]}` with at
 * least one entry (the round then fails loudly; constrained decoding makes this a wire that ignored the schema).
 * An entry that is not an object with a string `tool` is counted, never guessed at. `args` keeps the tool path's
 * string encoding so the existing salvage, drop and disclosure logic reads it unchanged. The reply arrives already
 * normalized: a null the reshape introduced for an omitted optional is gone before this runs.
 */
export function structuredChangesToToolCalls(value: unknown): RpgStructuredChanges | null {
  const changes = isRecord(value) ? value[RPG_STATE_CHANGES_FIELD] : undefined;
  if (!Array.isArray(changes) || changes.length === 0) {
    return null;
  }
  const calls: RpgToolCall[] = [];
  let unreadable = 0;
  for (const entry of changes) {
    const tool = isRecord(entry) ? entry[CHANGE_TOOL_KEY] : undefined;
    if (!isRecord(entry) || typeof tool !== "string") {
      unreadable += 1;
      continue;
    }
    calls.push({ name: tool, arguments: JSON.stringify(entry[CHANGE_ARGS_KEY] ?? {}) });
  }
  return { calls, unassembled: [], unreadable, dropped: [] };
}
