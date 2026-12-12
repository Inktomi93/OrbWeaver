// @orb/kit/json-schema — the ONE zod → JSON-Schema projection rule (D79), pure + isomorphic. Serves BOTH
// tool arg schemas (the tool-use registry) and `ResponseFormat.schema` on the structured-output axis — one
// projection rule, one golden. Uses zod v4's native z.toJSONSchema, then pins additionalProperties:false on
// every object node.
//
// WHAT THE PIN ACTUALLY BUYS (probed on zod 4.4.3 — an earlier header claimed the parse rejects extra
// keys, which is FALSE): the pin is a GRAMMAR-LEVEL PREVENTION only on a wire that COMPILES a grammar, and we
// drive exactly one — vLLM/xgrammar guided decoding (`vllm/surfaces/chat.ts`). It is ADVISORY everywhere else.
// The OpenRouter structured vehicle is a FORCED TOOL CALL, which compiles no grammar and therefore enforces
// nothing: its schema is a prompt-shaped hint, and the salvage parse is the backstop. On a NON-enforcing wire the pin is advisory — and our own parse is no backstop either, because
// v4 `z.object` is STRIP mode: `z.object({targetRef,hpDelta}).safeParse({targetRef:"You",hpDelta:2,junk:"…"})`
// returns `success:true` with `junk` silently removed. Only `z.strictObject`/`.strict()` fails there, and the
// model-facing parses deliberately do NOT use it (EXT-4a salvage: rejecting a whole call over a junk key drops
// more than it saves). The residual silence is closed by OBSERVABILITY, not by strictness — the RPG vehicles
// itemize every key that failed to survive validation (`strippedToolCallKeys` + `salvageExtraction`'s
// `stripped`, in contracts/rpg/extraction.ts; the `rpg.extraction.stripped` log) so an invented key can never
// vanish into a success record (D112 (3), banned-silent-fork).

import { z } from "zod";
import { isPlainObject } from "#guards";

/** A raw JSON-Schema blob that has NOT been through {@link projectJsonSchema}: the stored refinery schema,
 *  a lifted guest tool schema, an author's draft in the raw-JSON door. Plain by construction — structurally
 *  a `Record<string, unknown>` and nothing more, so it can never satisfy {@link WireReady}. The name is the
 *  documentation: a signature typed `Unprojected` is announcing "this is a stored/authored blob, not yet
 *  wire-projected". */
export type Unprojected = Record<string, unknown>;

// Phantom brand — {@link projectJsonSchema} is the mint of a projection (its single `as WireReady` below). Nothing
// else can name this symbol, so no other module can forge the brand in an object literal; the brand-transparent
// transforms (`scrubWireSchema`, the rpg constrainers) are GENERIC over the caller's brand and thread it through
// without minting it. The one other producer is the rpg structured round's wrapper (`stateRoundChangesSchema`), which
// wraps fragments of an already projected schema and is a homed mint in `orb/no-unsafe-cast`'s table. The `ChatModelId`/`credentials` phantom
// precedents (contracts) are the same shape.
declare const wireReadyBrand: unique symbol;

/** A JSON Schema that has provably been through {@link projectJsonSchema} — `additionalProperties:false`
 *  pinned on every object node, ready for a provider wire (D79). It is the ONLY value `ResponseFormat.schema`
 *  accepts, which turns "every structured-output send projects first" from a doc-note into a
 *  COMPILE-TIME invariant: a raw {@link Unprojected} at a send-site fails `tsc`. A `WireReady` is still a
 *  `Record<string, unknown>` (the brand is phantom), so every downstream consumer that reads `.schema` as a
 *  plain record — the per-wire subset scrubbers, the wire request builders — keeps working unchanged. */
export type WireReady = Record<string, unknown> & { readonly [wireReadyBrand]: true };

/** The combinators a function tool's input root may not carry: a tool's arguments are ONE object of named fields,
 *  and a root union leaves the wire no object to name them on. */
export const ROOT_COMBINATORS = ["oneOf", "anyOf", "allOf"] as const;

// Phantom brand of a checked tool input root: {@link toolInputOf} holds its one cast, behind the root check, so a
// literal or a spread of an unchecked record can never pass as one.
declare const objectRootBrand: unique symbol;

/** A JSON Schema whose root is one object of named fields: `type: "object"` and no root combinator. Every function
 *  tool's input schema has this shape; a union of argument shapes nests under a property, never at the root. Only
 *  {@link toolInputOf} and {@link projectToolInput} produce one, each after checking the root. */
export type ObjectRootSchema = Record<string, unknown> & {
  readonly type: "object";
  readonly oneOf?: never;
  readonly anyOf?: never;
  readonly allOf?: never;
  readonly [objectRootBrand]: true;
};

export { JsonSchemaLiftError, liftJsonSchema, RENDER_HINT_KEY } from "./lift.ts";

const OBJECT_TYPE = "object";
const DIALECT_KEY = "$schema";

/** Whether `schema`'s root is one object of named fields: `type: "object"` and no root combinator. */
export function isObjectRootSchema(schema: Record<string, unknown>): boolean {
  return schema["type"] === OBJECT_TYPE && ROOT_COMBINATORS.every((combinator) => schema[combinator] === undefined);
}

/** `schema` as a tool's input, or `null` when its root is not one object of named fields ({@link isObjectRootSchema}).
 *  The door for a schema already in hand: a structured payload the plan would offer as a tool. A zod object goes
 *  through {@link projectToolInput}. */
export function toolInputOf(schema: Record<string, unknown>): ObjectRootSchema | null {
  return isObjectRootSchema(schema) ? (schema as ObjectRootSchema) : null;
}
const SCHEMA_MAP_KEYS = new Set(["properties", "patternProperties", "dependentSchemas", "$defs", "definitions"]);
const SCHEMA_CHILD_KEYS = new Set([
  "items",
  "additionalProperties",
  "propertyNames",
  "contains",
  "not",
  "if",
  "then",
  "else",
  "unevaluatedProperties",
  "unevaluatedItems",
  "allOf",
  "anyOf",
  "oneOf",
  "prefixItems",
]);

function normalizeSchemaChild(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(normalizeSchemaChild);
  }
  return isPlainObject(node) ? normalizeSchemaNode(node) : node;
}

function normalizeSchemaNode(node: Record<string, unknown>): Record<string, unknown> {
  const { type, ...fields } = node;
  // Keep the union form the inverse lift and tool-schema consumers share, independent of Zod's compaction.
  const normalized: Record<string, unknown> = Array.isArray(type) ? { ...fields, anyOf: type.map((member) => ({ type: member })) } : { ...node };
  if (normalized["type"] === OBJECT_TYPE && normalized["additionalProperties"] === undefined) {
    normalized["additionalProperties"] = false;
  }
  for (const [key, value] of Object.entries(normalized)) {
    if (SCHEMA_MAP_KEYS.has(key) && isPlainObject(value)) {
      normalized[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, normalizeSchemaChild(child)]));
    } else if (SCHEMA_CHILD_KEYS.has(key)) {
      normalized[key] = normalizeSchemaChild(value);
    }
  }
  return normalized;
}

/** Project a zod schema (a tool's args OR a structured-output payload) to the wire JSON Schema. The ONE
 *  producer of {@link WireReady} — the single `as WireReady` in the tree, so "was this projected?" has one
 *  provable answer and a send-site cannot skip it. */
export function projectJsonSchema(schema: z.ZodType): WireReady {
  const projected: Record<string, unknown> = { ...z.toJSONSchema(schema) };
  return normalizeSchemaNode(projected) as WireReady;
}

/** Project a function tool's arguments to its {@link ObjectRootSchema}.
 *  @remarks A `z.object` projects to an object root, but its `.meta()` can still set a root combinator, which is a
 *  legitimate response-format payload and never a tool input, so the projection is checked like any other.
 *  @throws Error when the projection carries a root combinator. */
export function projectToolInput(schema: z.ZodObject): ObjectRootSchema {
  const projected = projectJsonSchema(schema);
  const input = toolInputOf(projected);
  if (input === null) {
    const combinators = ROOT_COMBINATORS.filter((combinator) => projected[combinator] !== undefined);
    throw new Error(`a tool's input root must be one object of named fields; this one carries ${combinators.join(", ")}`);
  }
  return input;
}

/** {@link projectToolInput} as the object reads nested inside a parent schema: the root's `$schema` dialect key, which
 *  only a document root carries, is left off. A tool lifted from a plane of a larger projected schema and the same
 *  tool projected alone are then byte-identical. */
export function projectObjectNode(schema: z.ZodObject): ObjectRootSchema {
  const projected = projectToolInput(schema);
  Reflect.deleteProperty(projected, DIALECT_KEY);
  return projected;
}
