// How finely each capability leaf is a fact: the one declaration the fold, the fact record and the explainer read.
// Granularity is semantics, not shape, so it cannot be derived from the type. A leaf is named by a key tuple typed
// against its block, never by a dotted path (type law 8 in `docs/law/Spine-TypeScript-and-Patterns.md`).
//
// - `atomic`: one fact; a later statement replaces the whole value. Every key no row names is atomic, which is why
//   `sampling` is in no row: it is a stated set, and a stated set replaces whole.
// - `fieldMerged`: one fact whose value merges field by field across statements. `tools` is one because its presence
//   means "accepts tools[]", so it is stated or absent as a whole, yet a catalog that only knows the model takes tools
//   must not erase a curated sub-fact about them. `samplerSpellings` merges knob by knob, so a connection that spells one
//   knob keeps the curated spelling of every other.
// - `perMember`: one fact per member of a closed set, so a surface can say which member is a guess.
// - `perCell`: each field of the object is its own fact.

import type { EmbeddingCapability } from "./embedding.ts";
import type { GenerationCapability } from "./generation.ts";
import type { RerankCapability } from "./rerank.ts";

const GRANULARITY_MODES = ["atomic", "fieldMerged", "perMember", "perCell"] as const;
export type GranularityMode = (typeof GRANULARITY_MODES)[number];

/** The capability blocks, by the model kind that owns each. */
export interface CapabilityBlocks {
  readonly generation: GenerationCapability;
  readonly embedding: EmbeddingCapability;
  readonly rerank: RerankCapability;
}
export type CapabilityBlockName = keyof CapabilityBlocks;

type ObjectKeys<Value> = Value extends readonly unknown[] ? never : Value extends object ? keyof Value & string : never;
type KeyPair<Key extends string, Inner> = Inner extends string ? readonly [Key, Inner] : never;

/** A key tuple into a block: one of its keys, or one of its keys and a key of the object that key holds. */
export type BlockKeys<Block> = {
  readonly [Key in keyof Block & string]-?: readonly [Key] | KeyPair<Key, ObjectKeys<NonNullable<Block[Key]>>>;
}[keyof Block & string];

/** One granularity statement, its keys typed against the block it names. */
type GranularityRow = {
  readonly [Name in CapabilityBlockName]: { readonly block: Name; readonly keys: BlockKeys<CapabilityBlocks[Name]>; readonly mode: GranularityMode };
}[CapabilityBlockName];

/** Every leaf that is not one atomic fact. `reasoning`, `output` and `context` are required blocks whose fields are each a
 *  fact; `turns` is optional and per cell, so each cell keeps its own source. Embedding and rerank are flat: every key
 *  is atomic. */
const LEAF_GRANULARITY = [
  { block: "generation", keys: ["reasoning"], mode: "perCell" },
  { block: "generation", keys: ["output"], mode: "perCell" },
  { block: "generation", keys: ["context"], mode: "perCell" },
  { block: "generation", keys: ["tools"], mode: "fieldMerged" },
  { block: "generation", keys: ["image"], mode: "fieldMerged" },
  { block: "generation", keys: ["logprobs"], mode: "fieldMerged" },
  { block: "generation", keys: ["samplerSpellings"], mode: "fieldMerged" },
  { block: "generation", keys: ["output", "maxTokens"], mode: "atomic" },
  { block: "generation", keys: ["output", "structuredLimits"], mode: "fieldMerged" },
  { block: "generation", keys: ["input"], mode: "perMember" },
  { block: "generation", keys: ["output", "modalities"], mode: "perMember" },
  { block: "generation", keys: ["turns"], mode: "perCell" },
] as const satisfies readonly GranularityRow[];

type DeclaredRow = (typeof LEAF_GRANULARITY)[number];

/** The mode a key tuple of a block has: its row's, or `atomic` when no row names it. */
export type GranularityOf<Name extends CapabilityBlockName, Keys extends readonly string[]> = [
  Extract<DeclaredRow, { readonly block: Name; readonly keys: Keys }>,
] extends [never]
  ? "atomic"
  : Extract<DeclaredRow, { readonly block: Name; readonly keys: Keys }>["mode"];

/** Two key tuples name the same leaf. */
export function sameKeys(left: readonly (string | number)[], right: readonly (string | number)[]): boolean {
  return left.length === right.length && left.every((key, index) => key === right[index]);
}

/** The runtime half of {@link GranularityOf}. */
export function granularityOf(block: CapabilityBlockName, keys: readonly string[]): GranularityMode {
  const row = LEAF_GRANULARITY.find((candidate) => candidate.block === block && sameKeys(candidate.keys, keys));
  return row?.mode ?? "atomic";
}
