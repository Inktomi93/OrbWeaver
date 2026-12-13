// The state round as ONE schema-constrained reply, in two shapes: the UNION here (`changes[]` of `{tool, args}`, the
// round's own wire tools verbatim) and the PATCH LIST (`structured-patch.ts`, flat enough for a grammar that caps
// optional and union-typed properties). Either reply decodes to the SAME `RpgToolCall`s a tool round returns.

import type { JsonObject } from "@orb/kit/json";
import type { ObjectRootSchema } from "@orb/kit/json-schema";
import type { RpgRecordedToolCall, RpgToolCall } from "./extraction.ts";

/** The two structured shapes: the round's tools verbatim, and the flat field list for a grammar that caps optional
 *  and union-typed properties. A row takes the first one its grammar fits, in this order. */
export const RPG_STRUCTURED_ROUND_SHAPES = ["union", "patch"] as const;
export type RpgStructuredRoundShape = (typeof RPG_STRUCTURED_ROUND_SHAPES)[number];

/** A state round's wire tool as the round builds it, in the AI SDK's function-tool spelling (`@ai-sdk/provider`
 *  `LanguageModelV4FunctionTool`): this package cannot import the SDK, and the round hands the value to the inference
 *  package as the tool it sends, with no reshaping between. */
export interface RpgStateRoundTool {
  readonly type: "function";
  readonly name: string;
  readonly description: string;
  readonly inputSchema: ObjectRootSchema;
  /** Worked inputs the Anthropic wire shows beside the schema; every example must validate against `inputSchema`. */
  readonly inputExamples?: { readonly input: JsonObject }[];
}

/** What a structured state reply decoded to: the calls, how many entries were not a change at all, and (patch
 *  list) the entries that could not form an argument: their `plane.field` names for the warn, and the `dropped`
 *  record rows that stand for them beside the calls' own record. */
export interface RpgStructuredChanges {
  readonly calls: readonly RpgToolCall[];
  readonly unassembled: readonly RpgRecordedToolCall[];
  readonly unreadable: number;
  readonly dropped: readonly string[];
}
