// The capability leaf facts: one walk of each block's schema through `LEAF_GRANULARITY`, read by the fact record that
// writes them, by the wire that carries them and by every reader that asks where a value came from.
//
// Rulings this file holds:
// - A leaf is addressed by a key tuple typed against its block, never by a dotted path (type law 8). `LeafKeys` is
//   derived from the block and the granularity table, so a new leaf joins it with no list to edit.
// - The record and the wire read ONE walk (`FACT_SPECS`): the wire's `factsSchema` is generated from it, so a leaf the
//   record holds and a leaf the wire refuses cannot exist.
// - A fact holds every attempt in the order the resolver tried it. `won` marks only the record's own winner: the last
//   attempt that is not a catalog miss. A reader asks the winner, never a mark: `estimated` is a guess, a `derivation`
//   role is arithmetic, and the `declared` source is the user's override.
// - A closed set's fact is per member, and a member's attempts carry no value: its value is a position in the
//   statement that won it, which says nothing a reader can use.

import type { ValueAt } from "@orb/kit/objects";
import { z } from "zod";
import { EVIDENCE_TIERS } from "../evidence.ts";
import type { Capability } from "./capability.ts";
import { embeddingCapabilitySchema } from "./embedding.ts";
import { generationCapabilitySchema } from "./generation.ts";
import type { CapabilityBlockName, CapabilityBlocks, GranularityOf } from "./granularity.ts";
import { granularityOf, sameKeys } from "./granularity.ts";
import { rerankCapabilitySchema } from "./rerank.ts";

/** Every source that can decide a leaf, in the order the resolver applies them: the kind floor every model starts
 *  from, the evidence tiers in fold order (the ladder reversed), the post-fold stages and derivations, and the per-turn
 *  preset window. */
const FACT_SOURCES = [
  ...EVIDENCE_TIERS.toReversed(),
  "endpoint-posture",
  "server-tool-choice",
  "trained-window",
  "served-window",
  "route",
  "served-dtype",
  "input-limit",
  "rerank-min-window",
  "preset-window",
] as const;
export type FactSource = (typeof FACT_SOURCES)[number];

/** What a source is to a fact: `tier` evidence (and the floors), a post-fold or per-turn `stage`, or a `derivation`
 *  that computes the leaf from other leaves. */
const SOURCE_ROLE_KINDS = ["tier", "stage", "derivation"] as const;
export type SourceRole = (typeof SOURCE_ROLE_KINDS)[number];

export const SOURCE_ROLES = {
  "kind-floor": "tier",
  "sibling-route": "tier",
  curated: "tier",
  advertised: "tier",
  measured: "tier",
  declared: "tier",
  "endpoint-posture": "stage",
  "server-tool-choice": "stage",
  "trained-window": "stage",
  "served-window": "stage",
  route: "stage",
  "served-dtype": "stage",
  "input-limit": "derivation",
  "rerank-min-window": "derivation",
  "preset-window": "stage",
} as const satisfies Record<FactSource, SourceRole>;

/** The sources that compute a leaf from other leaves rather than read it from a source. */
export type DerivationSource = { readonly [Source in FactSource]: (typeof SOURCE_ROLES)[Source] extends "derivation" ? Source : never }[FactSource];

/** The derivation a curated row may ask for. The pair window − max output is a vendor's rule for its own models, so
 *  the row that states the pair names it; the reranker's pair floor applies to every reranker and needs no row. */
export const ROW_DERIVATIONS = ["input-limit"] as const satisfies readonly DerivationSource[];

/** `catalog-miss`: the model list was read and carries no row for the model. `absent`: the source stated the leaf
 *  absent. `estimated`: the source's value is a guess. */
export const ATTEMPT_OUTCOMES = ["stated", "estimated", "absent", "catalog-miss"] as const;
export type AttemptOutcome = (typeof ATTEMPT_OUTCOMES)[number];

/** What a fact came to once every attempt was folded: a value (or a listed member), or none. */
const FACT_OUTCOMES = ["stated", "absent"] as const;
export type FactOutcome = (typeof FACT_OUTCOMES)[number];

/** A DATED, CITED provenance line: when, and where the reader can look. The tier is the folder the row lives in. */
export const capabilityEvidenceSchema = z
  .object({
    dated: z.string().min(1),
    cite: z.string().min(1),
  })
  .strip();
type CapabilityEvidence = z.output<typeof capabilityEvidenceSchema>;

/** Where a statement can be checked: the evidence row's citation, and the date it states it was checked. A snapshot
 *  the sibling-route tier reads carries no date of its own. */
export type AttemptCite = Pick<CapabilityEvidence, "cite"> & Partial<Pick<CapabilityEvidence, "dated">>;

// ---------------------------------------------------------------------------------------------------------------------
// The leaf keys.

type LeafKeysAt<Name extends CapabilityBlockName, Prefix extends readonly string[], Level> = {
  readonly [Key in keyof Level & string]-?: GranularityOf<Name, readonly [...Prefix, Key]> extends "perCell"
    ? LeafKeysAt<Name, readonly [...Prefix, Key], NonNullable<Level[Key]>>
    : readonly [...Prefix, Key];
}[keyof Level & string];

/** The key tuple of every fact of a block: a fact's own keys, or a closed set's keys for its members. A key above a
 *  per-cell level is no fact, so it is no member of this union. */
export type LeafKeys<Name extends CapabilityBlockName> = LeafKeysAt<Name, readonly [], CapabilityBlocks[Name]>;

type LeafTableAt<Name extends CapabilityBlockName, Prefix extends readonly string[], Level, Value> = {
  readonly [Key in keyof Level & string]-?: GranularityOf<Name, readonly [...Prefix, Key]> extends "perCell"
    ? LeafTableAt<Name, readonly [...Prefix, Key], NonNullable<Level[Key]>, Value>
    : Value;
};

/** A catalogue total over a block's facts, nested by the facts' own keys: a fact the block gains is a missing key here
 *  and fails `tsc`, and no fact is ever named by a joined string. */
export type LeafTable<Name extends CapabilityBlockName, Value> = LeafTableAt<Name, readonly [], CapabilityBlocks[Name], Value>;

/** Two walked leaves are the same fact: the same keys, and the same member under a closed set. */
function sameLeaf(
  left: { readonly keys: readonly string[]; readonly member?: string | undefined },
  right: { readonly keys: readonly string[]; readonly member?: string | undefined },
): boolean {
  return sameKeys(left.keys, right.keys) && left.member === right.member;
}

/** The value a fact leaf holds. */
type LeafValue<Name extends CapabilityBlockName, Keys> = ValueAt<CapabilityBlocks[Name], Keys>;

/** One attempt on one leaf, as a reader sees it. */
export interface LeafAttempt<Value> {
  readonly source: FactSource;
  readonly role: SourceRole;
  /** The resolver's application index: attempts that share a step were written by one patch or one stage. */
  readonly step: number;
  readonly outcome: AttemptOutcome;
  readonly won: boolean;
  /** What the source left the leaf at; a silent attempt and a closed set's member carry none. */
  readonly value?: Value;
  readonly cite?: AttemptCite;
}

type MemberOf<Value> = Value extends readonly (infer Member)[] ? Member : never;

type LeafFactAt<Name extends CapabilityBlockName, Keys> =
  GranularityOf<Name, Keys & readonly string[]> extends "perMember"
    ? {
        readonly keys: Keys;
        readonly member: MemberOf<LeafValue<Name, Keys>>;
        readonly outcome: FactOutcome;
        readonly attempts: readonly LeafAttempt<never>[];
      }
    : {
        readonly keys: Keys;
        readonly outcome: FactOutcome;
        readonly value?: LeafValue<Name, Keys>;
        readonly attempts: readonly LeafAttempt<LeafValue<Name, Keys>>[];
      };

/** One fact of a block, as the wire carries it: its keys (and member), whether it stands stated or absent, its value,
 *  and every attempt that touched it. */
export type LeafFact<Name extends CapabilityBlockName> =
  LeafKeys<Name> extends infer Keys ? (Keys extends LeafKeys<Name> ? LeafFactAt<Name, Keys> : never) : never;

/** Every fact of one block, in schema order. An interface, so a declaration that carries it (the tRPC router's) names it
 *  rather than spelling out every leaf. */
interface BlockFacts<Name extends CapabilityBlockName> {
  readonly kind: Name;
  readonly leaves: readonly LeafFact<Name>[];
}

/** Every fact of one kind's capability. */
export type CapabilityFacts = { readonly [Name in CapabilityBlockName]: BlockFacts<Name> }[CapabilityBlockName];

/** The generation facts, the block every per-turn limit and turn-cell reader asks. */
export type GenerationLeaves = readonly LeafFact<"generation">[];

// ---------------------------------------------------------------------------------------------------------------------
// The one walk.

/** A leaf the walk found: one fact, its schema, whether the block requires it and whether its value merges by field. */
export interface FactSpec {
  readonly node: "fact";
  readonly keys: readonly string[];
  readonly schema: z.ZodType;
  readonly required: boolean;
  readonly merge: boolean;
}
/** A closed set: one fact per member. */
export interface MembersSpec {
  readonly node: "members";
  readonly keys: readonly string[];
  readonly options: readonly string[];
}
/** A per-cell level: each child is its own node. */
export interface CellsSpec {
  readonly node: "cells";
  readonly keys: readonly string[];
  readonly children: readonly (readonly [string, NodeSpec])[];
}
export type NodeSpec = FactSpec | MembersSpec | CellsSpec;

/** A field's own schema with an `.optional()` wrapper removed. */
function unwrapped(field: z.ZodType): z.ZodType {
  if (!(field instanceof z.ZodOptional)) {
    return field;
  }
  const inner: unknown = field.unwrap();
  return inner instanceof z.ZodType ? inner : field;
}

/** The members of an array-of-enum schema, or `undefined` when the schema is not a closed set. */
function closedSetOf(schema: z.ZodType): readonly string[] | undefined {
  if (!(schema instanceof z.ZodArray && schema.element instanceof z.ZodEnum)) {
    return;
  }
  const options: unknown = schema.element.options;
  return Array.isArray(options) ? options.filter((option: unknown): option is string => typeof option === "string") : undefined;
}

// zod types an object's shape loosely; every value of a built schema's shape is a schema.
function fieldsOf(schema: z.ZodObject): readonly (readonly [string, z.ZodType])[] {
  return Object.entries<unknown>(schema.shape).flatMap(([key, field]): (readonly [string, z.ZodType])[] => (field instanceof z.ZodType ? [[key, field]] : []));
}

function specOf(block: CapabilityBlockName, schema: z.ZodObject, prefix: readonly string[]): CellsSpec {
  const children = fieldsOf(schema).map(([key, field]): readonly [string, NodeSpec] => {
    const keys = [...prefix, key];
    const optional = field instanceof z.ZodOptional;
    const inner = unwrapped(field);
    const mode = granularityOf(block, keys);
    switch (mode) {
      case "perCell": {
        if (!(inner instanceof z.ZodObject)) {
          throw new Error(`LEAF_GRANULARITY declares ${keys.join(" > ")} per cell, and its schema is not an object`);
        }
        return [key, specOf(block, inner, keys)];
      }
      case "perMember": {
        const options = closedSetOf(inner);
        if (options === undefined) {
          throw new Error(`LEAF_GRANULARITY declares ${keys.join(" > ")} per member, and its schema is not a closed set`);
        }
        return [key, { node: "members", keys, options }];
      }
      case "atomic":
      case "fieldMerged":
        return [key, { node: "fact", keys, schema: inner, required: !optional, merge: mode === "fieldMerged" }];
      default:
        return mode satisfies never;
    }
  });
  return { node: "cells", keys: prefix, children };
}

/** Each block's leaf specification, built once from its schema and `LEAF_GRANULARITY`. */
export const FACT_SPECS: { readonly [Name in CapabilityBlockName]: CellsSpec } = {
  generation: specOf("generation", generationCapabilitySchema, []),
  embedding: specOf("embedding", embeddingCapabilitySchema, []),
  rerank: specOf("rerank", rerankCapabilitySchema, []),
};

/** The spec of the node a key tuple names, or `undefined` when the block has no such node. */
export function specAt(block: CapabilityBlockName, keys: readonly string[]): NodeSpec | undefined {
  let node: NodeSpec = FACT_SPECS[block];
  for (const key of keys) {
    if (node.node !== "cells") {
      return;
    }
    const child: readonly [string, NodeSpec] | undefined = node.children.find(([name]) => name === key);
    if (child === undefined) {
      return;
    }
    node = child[1];
  }
  return node;
}

/** One leaf of the walk: a fact spec, or a members spec with one of its members. */
export type LeafRef = { readonly spec: FactSpec } | { readonly spec: MembersSpec; readonly member: string };

/** Every leaf under a spec, in schema order. */
export function leavesUnder(spec: NodeSpec): readonly LeafRef[] {
  switch (spec.node) {
    case "fact":
      return [{ spec }];
    case "members":
      return spec.options.map((member) => ({ spec, member }));
    case "cells":
      return spec.children.flatMap(([, child]) => leavesUnder(child));
  }
}

/** Whether a walk's key tuple is a fact of the block: the type predicate the walk's runtime keys earn. */
export function isLeafKeys<Name extends CapabilityBlockName>(block: Name, keys: readonly string[]): keys is LeafKeys<Name> {
  const spec = specAt(block, keys);
  return spec !== undefined && spec.node !== "cells";
}

// ---------------------------------------------------------------------------------------------------------------------
// The wire, generated from the walk.

export const factSourceSchema = z.enum(FACT_SOURCES);
const attemptCiteSchema = z.strictObject({ dated: z.string().min(1).optional(), cite: z.string().min(1) });

function attemptSchemaOf(value: z.ZodType | undefined): z.ZodType {
  return z.strictObject({
    source: factSourceSchema,
    role: z.enum(SOURCE_ROLE_KINDS),
    step: z.int().nonnegative(),
    outcome: z.enum(ATTEMPT_OUTCOMES),
    won: z.boolean(),
    ...(value === undefined ? {} : { value: value.optional() }),
    cite: attemptCiteSchema.optional(),
  });
}

function keysSchemaOf(keys: readonly string[]): z.ZodType {
  const [first, ...rest] = keys.map((key) => z.literal(key));
  if (first === undefined) {
    throw new Error("a leaf has at least one key");
  }
  return z.tuple([first, ...rest]).readonly();
}

function leafSchemaOf(leaf: FactSpec | MembersSpec): z.ZodType {
  const keys = keysSchemaOf(leaf.keys);
  if (leaf.node === "members") {
    const [first, ...rest] = leaf.options;
    if (first === undefined) {
      throw new Error(`the closed set at ${leaf.keys.join(" > ")} has no member`);
    }
    return z.strictObject({ keys, member: z.enum([first, ...rest]), outcome: z.enum(FACT_OUTCOMES), attempts: z.array(attemptSchemaOf(undefined)).readonly() });
  }
  return z.strictObject({ keys, outcome: z.enum(FACT_OUTCOMES), value: leaf.schema.optional(), attempts: z.array(attemptSchemaOf(leaf.schema)).readonly() });
}

function specsOf(spec: NodeSpec): readonly (FactSpec | MembersSpec)[] {
  return spec.node === "cells" ? spec.children.flatMap(([, child]) => specsOf(child)) : [spec];
}

// The part of a leaf fact the walk checks read: which leaf it is, and which of its attempts won.
const leafIdentitiesSchema = z.array(
  z.object({ keys: z.array(z.string()), member: z.string().optional(), attempts: z.array(z.object({ won: z.boolean() }).strip()) }).strip(),
);

function leavesSchemaOf<Name extends CapabilityBlockName>(block: Name): z.ZodType<readonly LeafFact<Name>[]> {
  const generated = z.array(z.union(specsOf(FACT_SPECS[block]).map(leafSchemaOf))).readonly();
  const walked = leavesUnder(FACT_SPECS[block]).length;
  // The generated union names every leaf by its literal keys, so a value it accepts is one of the block's facts. The
  // record holds every leaf of the walk once, each with the kind floor's attempt at least and one winner at most, so
  // the wire carries the same: no leaf missing or repeated, none empty, none won twice.
  const isFactsOf = (value: unknown): value is readonly LeafFact<Name>[] => {
    const parsed = generated.safeParse(value);
    const identities = leafIdentitiesSchema.safeParse(value);
    if (!(parsed.success && identities.success)) {
      return false;
    }
    const leaves = identities.data;
    return (
      leaves.length === walked &&
      leaves.every((leaf, index) => leaves.findIndex((other) => sameLeaf(other, leaf)) === index) &&
      leaves.every((leaf) => leaf.attempts.length > 0 && leaf.attempts.filter((attempt) => attempt.won).length <= 1)
    );
  };
  return z.custom<readonly LeafFact<Name>[]>(isFactsOf, { error: `not the ${block} block's leaf facts` });
}

/** The leaf facts of each block, as the wire carries them. */
export const factsSchema = {
  generation: leavesSchemaOf("generation"),
  embedding: leavesSchemaOf("embedding"),
  rerank: leavesSchemaOf("rerank"),
} satisfies { readonly [Name in CapabilityBlockName]: z.ZodType<readonly LeafFact<Name>[]> };

// Annotated rather than inferred, so a schema that nests it outputs {@link CapabilityFacts} by name.
export const capabilityFactsSchema: z.ZodType<CapabilityFacts> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("generation"), leaves: factsSchema.generation }),
  z.strictObject({ kind: z.literal("embedding"), leaves: factsSchema.embedding }),
  z.strictObject({ kind: z.literal("rerank"), leaves: factsSchema.rerank }),
]);

// ---------------------------------------------------------------------------------------------------------------------
// Reading a fact.

/** The attempt that decided a fact: the record's own winner, or `undefined` when nothing touched it. */
export function winnerOf<Value>(fact: { readonly attempts: readonly LeafAttempt<Value>[] } | undefined): LeafAttempt<Value> | undefined {
  return fact?.attempts.find((attempt) => attempt.won);
}

/** The fact a key tuple names among a block's leaves (a closed set's fact names its member too). */
export function leafAt<Fact extends { readonly keys: readonly string[] }, const Keys extends Fact["keys"]>(
  leaves: readonly Fact[],
  keys: Keys,
  member?: string,
): Extract<Fact, { readonly keys: Keys }> | undefined {
  const isAt = (leaf: Fact): leaf is Extract<Fact, { readonly keys: Keys }> =>
    sameKeys(leaf.keys, keys) && (member === undefined || ("member" in leaf && leaf.member === member));
  return leaves.find(isAt);
}

/** Whether the value standing at a fact is a guess: its winning attempt is `estimated`. */
export function isGuessed(fact: { readonly attempts: readonly LeafAttempt<unknown>[] } | undefined): boolean {
  return winnerOf(fact)?.outcome === "estimated";
}

/** The generation facts, or a throw: a generation read over another kind's facts is a program error. */
export function generationLeavesOf(facts: CapabilityFacts): GenerationLeaves {
  if (facts.kind !== "generation") {
    throw new Error(`expected generation facts, got ${facts.kind}`);
  }
  return facts.leaves;
}

/** A capability beside the facts it was projected from. */
export interface CapabilityWithFacts {
  readonly capability: Capability;
  readonly facts: CapabilityFacts;
}
