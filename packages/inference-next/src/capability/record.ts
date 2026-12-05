// The capability fact record: every leaf of a kind's block, per `LEAF_GRANULARITY`, holding its value and every attempt
// that touched it in the order the resolver tried them. The fold writes it and the stages after the fold append to it;
// `valuesOf` projects it to the `Capability` every consumer reads, and the explainer reads its attempts.
//
// Rulings this file holds:
// - A leaf is addressed by a key tuple typed against its block, never by a dotted path (type law 8).
// - Absence is an outcome. A required leaf is always stated, by type; an optional one is stated or absent.
// - An attempt carries the guess, not a mark: one source can state a leaf as a fact or as a guess (the advertised
//   `contextFloor` window, the OpenRouter `text` fallback), so `estimated` is an attempt outcome. Whether an attempt
//   derives its value is a property of its source ({@link SOURCE_ROLES}).
// - The ten mark leaves are not facts. {@link MARK_ROWS} derives each from the attempts of the leaf it marks, and the
//   same table read backwards turns a marked value into attempts (`restate`).
// - The projection walks the record generically and its output is parsed by the block's own schema, so the typed
//   value comes from a parse and never from a cast.

import { isDeepStrictEqual } from "node:util";
import type { BlockKeys, Capability, CapabilityBlockName, CapabilityBlocks, CapabilityOverride, FactSource, GranularityOf } from "@orb/contracts/inference";
import { embeddingCapabilitySchema, generationCapabilitySchema, granularityOf, rerankCapabilitySchema } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { z } from "zod";
import { assertNever } from "../contract/errors.ts";

const ATTEMPT_OUTCOMES = ["stated", "estimated", "absent", "catalog-miss"] as const;
export type AttemptOutcome = (typeof ATTEMPT_OUTCOMES)[number];
type ValueOutcome = Extract<AttemptOutcome, "stated" | "estimated">;

/** The stages that compute a leaf from other leaves rather than read it from a source. */
const DERIVATION_STAGES = ["input-limit", "rerank-min-window"] as const;
export type DerivationStage = (typeof DERIVATION_STAGES)[number];
/** The post-fold stages the wire's source list has no word for: the local encoder's served dtype. */
const UNLISTED_STAGES = ["served-dtype"] as const;
type UnlistedStage = (typeof UNLISTED_STAGES)[number];

/** The evidence tiers this package adds to the shipped ladder. They join `EVIDENCE_TIERS` and the explain wire's sources
 *  at the swap: in contracts now they would widen the live package's fold (step 6 of the model-facts plan). */
const PACKAGE_TIERS = ["sibling-route"] as const;
export type PackageTier = (typeof PACKAGE_TIERS)[number];
export type RecordSource = FactSource | PackageTier | DerivationStage | UnlistedStage;

/** What a source is to the record: `tier` evidence (and the floors) always explains, a post-fold `stage` explains only
 *  where it changed a value, and a `derivation` computes a leaf and has no wire source. */
const SOURCE_ROLE_KINDS = ["tier", "stage", "derivation"] as const;
export type SourceRole = (typeof SOURCE_ROLE_KINDS)[number];

export const SOURCE_ROLES = {
  "kind-floor": "tier",
  curated: "tier",
  advertised: "tier",
  measured: "tier",
  declared: "tier",
  "family-floor": "tier",
  "endpoint-posture": "stage",
  "server-tool-choice": "stage",
  "trained-window": "stage",
  "served-window": "stage",
  route: "stage",
  "served-dtype": "stage",
  "sibling-route": "tier",
  "input-limit": "derivation",
  "rerank-min-window": "derivation",
} as const satisfies Record<RecordSource, SourceRole>;

/** The sources the explain wire has no word for: a derivation, a stage the wire's list lacks, and a tier this package
 *  adds before the swap. */
const UNWIRED_SOURCES: readonly (DerivationStage | UnlistedStage | PackageTier)[] = [...DERIVATION_STAGES, ...UNLISTED_STAGES, ...PACKAGE_TIERS];

function isWireSource(source: RecordSource): source is FactSource {
  return !UNWIRED_SOURCES.some((unwired) => unwired === source);
}

/** The source an attempt names on the wire, or `undefined` for a source the wire has no word for. */
export function wireSourceOf(source: RecordSource): FactSource | undefined {
  return isWireSource(source) ? source : undefined;
}

/** Where a statement can be checked: its citation, and the date an evidence row states it was checked. A snapshot the
 *  sibling-route tier reads carries no date of its own. */
export type AttemptCite = Pick<NonNullable<CapabilityOverride["evidence"]>, "cite"> & Partial<Pick<NonNullable<CapabilityOverride["evidence"]>, "dated">>;

interface AttemptBase {
  readonly source: RecordSource;
  /** The resolver's application index: attempts that share a step were written by one patch or one stage. */
  readonly step: number;
  readonly won: boolean;
  /** The evidence row the attempt's patch came from; a floor, a list, a declaration or a stage has none. */
  readonly cite?: AttemptCite;
}
export interface ValueAttempt<Value> extends AttemptBase {
  readonly outcome: ValueOutcome;
  readonly value: Value;
}
export interface SilentAttempt extends AttemptBase {
  readonly outcome: Exclude<AttemptOutcome, ValueOutcome>;
}
export type Attempt<Value> = ValueAttempt<Value> | SilentAttempt;

export interface StatedFact<Value> {
  readonly outcome: "stated";
  readonly value: Value;
  readonly attempts: readonly Attempt<Value>[];
}
export interface AbsentFact<Value> {
  readonly outcome: "absent";
  readonly attempts: readonly Attempt<Value>[];
}
export type Fact<Value> = StatedFact<Value> | AbsentFact<Value>;

/** A closed set, one fact per member; a present member's value is its position in the statement that won it. */
export interface Members<Member extends string> {
  readonly members: { readonly [Key in Member]: Fact<number> };
}
export interface Cells<Leaves> {
  readonly outcome: "stated";
  readonly cells: Leaves;
}
export interface AbsentCells {
  readonly outcome: "absent";
}

/** How a mark leaf derives from the leaf it marks. `estimated`: the winning attempt is a guess (a list mark names the
 *  members or cells that are). `declared`: the user's `declared` block stated the winning value. `derived`: a derivation
 *  stage computed it. `fromPatch`: a source's own patch may state the guess beside the value. */
type MarkReading =
  | { readonly reads: "estimated"; readonly fromPatch: boolean }
  | { readonly reads: "declared" }
  | { readonly reads: "derived"; readonly stage: DerivationStage };

export type MarkRow = {
  readonly [Name in CapabilityBlockName]: {
    readonly block: Name;
    readonly mark: BlockKeys<CapabilityBlocks[Name]>;
    readonly leaf: BlockKeys<CapabilityBlocks[Name]>;
  } & MarkReading;
}[CapabilityBlockName];

/** The ten marks the swap deletes, each derived from its leaf's attempts. */
export const MARK_ROWS = [
  { block: "generation", mark: ["context", "windowEstimated"], leaf: ["context", "window"], reads: "estimated", fromPatch: true },
  { block: "generation", mark: ["context", "windowDeclared"], leaf: ["context", "window"], reads: "declared" },
  { block: "generation", mark: ["context", "inputDerived"], leaf: ["context", "maxInputTokens"], reads: "derived", stage: "input-limit" },
  { block: "generation", mark: ["output", "maxTokensEstimated"], leaf: ["output", "maxTokens"], reads: "estimated", fromPatch: false },
  { block: "generation", mark: ["output", "maxTokensDeclared"], leaf: ["output", "maxTokens"], reads: "declared" },
  { block: "generation", mark: ["modalitiesEstimated"], leaf: ["input"], reads: "estimated", fromPatch: true },
  { block: "generation", mark: ["turnsEstimated"], leaf: ["turns"], reads: "estimated", fromPatch: false },
  { block: "embedding", mark: ["windowEstimated"], leaf: ["maxInputTokens"], reads: "estimated", fromPatch: true },
  { block: "embedding", mark: ["dimsEstimated"], leaf: ["dims"], reads: "estimated", fromPatch: false },
  { block: "rerank", mark: ["windowEstimated"], leaf: ["maxInputTokens"], reads: "estimated", fromPatch: true },
] as const satisfies readonly MarkRow[];

type DeclaredMark = (typeof MARK_ROWS)[number];
type MarkKeysAt<Name extends CapabilityBlockName, Prefix extends readonly string[]> = Extract<DeclaredMark, { readonly block: Name }>["mark"] extends infer Path
  ? Path extends readonly [...Prefix, infer Last extends string]
    ? Last
    : never
  : never;

type ElementOf<Value> = Value extends readonly (infer Element)[] ? Element : never;
type IsRequiredKey<Block, Key extends keyof Block> = undefined extends Block[Key] ? false : true;

type NodeOf<Name extends CapabilityBlockName, Keys extends readonly string[], Value, IsRequired extends boolean> =
  GranularityOf<Name, Keys> extends "perCell"
    ? IsRequired extends true
      ? Cells<LeavesOf<Name, Keys, NonNullable<Value>>>
      : Cells<LeavesOf<Name, Keys, NonNullable<Value>>> | AbsentCells
    : GranularityOf<Name, Keys> extends "perMember"
      ? Members<ElementOf<NonNullable<Value>> & string>
      : IsRequired extends true
        ? StatedFact<Value>
        : Fact<Exclude<Value, undefined>>;

/** The facts of one object level of a block: every key but the marks, each by its granularity. */
export type LeavesOf<Name extends CapabilityBlockName, Prefix extends readonly string[], Level> = {
  readonly [Key in Exclude<keyof Level & string, MarkKeysAt<Name, Prefix>>]-?: NodeOf<Name, readonly [...Prefix, Key], Level[Key], IsRequiredKey<Level, Key>>;
};

export type GenerationFacts = LeavesOf<"generation", readonly [], CapabilityBlocks["generation"]>;
export type EmbeddingFacts = LeavesOf<"embedding", readonly [], CapabilityBlocks["embedding"]>;
export type RerankFacts = LeavesOf<"rerank", readonly [], CapabilityBlocks["rerank"]>;
export interface BlockFacts {
  readonly generation: GenerationFacts;
  readonly embedding: EmbeddingFacts;
  readonly rerank: RerankFacts;
}

// The projection types: one small mapped type per object level, naming the level's optional keys. A generic recursion
// over the facts loses the block's optionality in both directions under `exactOptionalPropertyTypes`, so each level
// names its own; `valuesOf` holds every block to its projection in both directions, and a new leaf fails `tsc` here
// until the level names it.

type ProjectedNode<Node> = Node extends { readonly members: Readonly<Record<infer Member extends string, unknown>> }
  ? Member[]
  : Node extends { readonly attempts: readonly Attempt<infer Value>[] }
    ? Value
    : never;

type LevelValues<Facts, Optional extends keyof Facts> = { -readonly [Key in Exclude<keyof Facts, Optional>]: ProjectedNode<Facts[Key]> } & {
  -readonly [Key in Optional]?: ProjectedNode<Facts[Key]> | undefined;
};

type CellsOf<Node> = Extract<Node, Cells<unknown>>["cells"];
type Generation = CapabilityBlocks["generation"];

type ReasoningValues = LevelValues<
  CellsOf<GenerationFacts["reasoning"]>,
  | "effortLevels"
  | "budgetRange"
  | "displayModes"
  | "mandatory"
  | "offMode"
  | "offOnlySamplers"
  | "defaultEnabled"
  | "defaultEffort"
  | "replay"
  | "prefixBound"
  | "prefixEditSafe"
  | "supportsMaxTokens"
  | "seedable"
>;
type OutputValues = LevelValues<CellsOf<GenerationFacts["output"]>, "structured" | "structuredLimitsFrom" | "structuredLimits"> & {
  maxTokensEstimated?: boolean | undefined;
  maxTokensDeclared?: boolean | undefined;
};
type ContextValues = LevelValues<CellsOf<GenerationFacts["context"]>, "maxInputTokens" | "settable" | "sendsWindow"> & {
  windowEstimated?: boolean | undefined;
  windowDeclared?: boolean | undefined;
  inputDerived?: boolean | undefined;
};
type TurnsValues = LevelValues<
  CellsOf<GenerationFacts["turns"]>,
  | "promptCacheFormat"
  | "providerImplicitPromptCache"
  | "promptCacheRetentions"
  | "promptCacheKey"
  | "requestAutomaticPromptCache"
  | "disablesImplicitPromptCache"
  | "cacheRetentionRefresh"
  | "cacheRetentionSeconds"
  | "cacheMinTokens"
  | "fixedCacheTtl"
  | "promptCacheDefaultEnabled"
  | "clearAt"
>;

/** The generation block a record projects to. */
export type GenerationValues = LevelValues<
  Omit<GenerationFacts, "reasoning" | "output" | "context" | "turns">,
  "samplingDefaults" | "routeSamplingDefaults" | "maxStopSequences" | "maxToolDefinitions" | "verbosity" | "tools" | "image" | "contextCompression"
> & {
  reasoning: ReasoningValues;
  output: OutputValues;
  context: ContextValues;
  turns?: TurnsValues | undefined;
  modalitiesEstimated?: NonNullable<Generation["modalitiesEstimated"]> | undefined;
  turnsEstimated?: NonNullable<Generation["turnsEstimated"]> | undefined;
};

/** The embedding block a record projects to. */
export type EmbeddingValues = LevelValues<EmbeddingFacts, "maxBatchInputs" | "dtype" | "localTextEncoding" | "promptScaffold" | "retrievalTaskType"> & {
  windowEstimated?: boolean | undefined;
  dimsEstimated?: boolean | undefined;
};

/** The rerank block a record projects to. */
export type RerankValues = LevelValues<RerankFacts, "onnx"> & { windowEstimated?: boolean | undefined };

/** One kind's record. `steps` is the next free application index. */
export type CapabilityRecord = {
  readonly [Name in CapabilityBlockName]: { readonly kind: Name; readonly steps: number; readonly facts: BlockFacts[Name] };
}[CapabilityBlockName];

// ---------------------------------------------------------------------------------------------------------------------
// The generic view. Every block's facts are assignable to it, so the walkers below read any record without a cast.

type AnyAttempt = Attempt<unknown>;
type TreeNode = Fact<unknown> | { readonly members: Readonly<Record<string, Fact<number>>> } | Cells<Tree> | AbsentCells;
type Tree = Readonly<Record<string, TreeNode>>;

/** The leaf specification a block's zod schema and `LEAF_GRANULARITY` produce together, built once per block. */
interface FactSpec {
  readonly node: "fact";
  readonly keys: readonly string[];
  readonly schema: z.ZodType;
  readonly required: boolean;
  readonly merge: boolean;
}
interface MembersSpec {
  readonly node: "members";
  readonly keys: readonly string[];
  readonly options: readonly string[];
}
interface CellsSpec {
  readonly node: "cells";
  readonly keys: readonly string[];
  readonly required: boolean;
  readonly children: readonly (readonly [string, NodeSpec])[];
}
type NodeSpec = FactSpec | MembersSpec | CellsSpec;

const BLOCK_SCHEMAS = {
  generation: generationCapabilitySchema,
  embedding: embeddingCapabilitySchema,
  rerank: rerankCapabilitySchema,
} satisfies { readonly [Name in CapabilityBlockName]: z.ZodType<CapabilityBlocks[Name]> };

function sameKeys(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((key, index) => key === right[index]);
}

function marksOf(block: CapabilityBlockName): readonly DeclaredMark[] {
  return MARK_ROWS.filter((row) => row.block === block);
}

function isMarkKey(block: CapabilityBlockName, keys: readonly string[]): boolean {
  return marksOf(block).some((row) => sameKeys(row.mark, keys));
}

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

function specOf(block: CapabilityBlockName, schema: z.ZodObject, prefix: readonly string[], required: boolean): CellsSpec {
  const children = fieldsOf(schema).flatMap(([key, field]): (readonly [string, NodeSpec])[] => {
    const keys = [...prefix, key];
    if (isMarkKey(block, keys)) {
      return [];
    }
    const optional = field instanceof z.ZodOptional;
    const inner = unwrapped(field);
    const mode = granularityOf(block, keys);
    if (mode === "perCell") {
      if (!(inner instanceof z.ZodObject)) {
        throw new Error(`LEAF_GRANULARITY declares ${keys.join(" > ")} per cell, and its schema is not an object`);
      }
      return [[key, specOf(block, inner, keys, !optional)]];
    }
    if (mode === "perMember") {
      const options = closedSetOf(inner);
      if (options === undefined) {
        throw new Error(`LEAF_GRANULARITY declares ${keys.join(" > ")} per member, and its schema is not a closed set`);
      }
      return [[key, { node: "members", keys, options }]];
    }
    return [[key, { node: "fact", keys, schema: inner, required: !optional, merge: mode === "fieldMerged" }]];
  });
  return { node: "cells", keys: prefix, required, children };
}

const SPECS: { readonly [Name in CapabilityBlockName]: CellsSpec } = {
  generation: specOf("generation", generationCapabilitySchema, [], true),
  embedding: specOf("embedding", embeddingCapabilitySchema, [], true),
  rerank: specOf("rerank", rerankCapabilitySchema, [], true),
};

/** The spec of the node a key tuple names, or `undefined` when the block has no such node. */
function specAt(block: CapabilityBlockName, keys: readonly string[]): NodeSpec | undefined {
  let node: NodeSpec = SPECS[block];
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

// ---------------------------------------------------------------------------------------------------------------------
// The builder: attempts collected per leaf while a record is written, then frozen into the record shape.

interface RawAttempt {
  readonly source: RecordSource;
  readonly step: number;
  readonly outcome: AttemptOutcome;
  readonly value?: unknown;
  readonly cite?: AttemptCite;
}

function citeField(attempt: { readonly cite?: AttemptCite }): { readonly cite?: AttemptCite } {
  return attempt.cite === undefined ? {} : { cite: attempt.cite };
}

/** A leaf's identity inside a builder: a fact spec, or a members spec with one of its members. */
type LeafRef = { readonly spec: FactSpec } | { readonly spec: MembersSpec; readonly member: string };

/** Every leaf under a spec, in schema order. */
function leavesUnder(spec: NodeSpec): readonly LeafRef[] {
  switch (spec.node) {
    case "fact":
      return [{ spec }];
    case "members":
      return spec.options.map((member) => ({ spec, member }));
    case "cells":
      return spec.children.flatMap(([, child]) => leavesUnder(child));
  }
}

function winnerOf<Raw extends { readonly outcome: AttemptOutcome; readonly step: number }>(
  attempts: readonly Raw[],
  through = Number.POSITIVE_INFINITY,
): Raw | undefined {
  return attempts.findLast((attempt) => attempt.step <= through && attempt.outcome !== "catalog-miss");
}

function hasValue(attempt: { readonly outcome: AttemptOutcome } | undefined): boolean {
  return attempt?.outcome === "stated" || attempt?.outcome === "estimated";
}

function isValueAttempt<Value>(attempt: Attempt<Value>): attempt is ValueAttempt<Value> {
  return hasValue(attempt);
}

/** The attempt list a map holds under `key`, created empty on first use. */
function listIn<Key>(map: Map<Key, RawAttempt[]>, key: Key): RawAttempt[] {
  const existing = map.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const created: RawAttempt[] = [];
  map.set(key, created);
  return created;
}

class RecordBuilder {
  private readonly facts = new Map<FactSpec, RawAttempt[]>();
  private readonly members = new Map<MembersSpec, Map<string, RawAttempt[]>>();

  readonly block: CapabilityBlockName;
  steps: number;

  constructor(block: CapabilityBlockName, steps: number) {
    this.block = block;
    this.steps = steps;
  }

  attemptsOf(leaf: LeafRef): RawAttempt[] {
    if (!("member" in leaf)) {
      return listIn(this.facts, leaf.spec);
    }
    const byMember = this.members.get(leaf.spec) ?? new Map<string, RawAttempt[]>();
    this.members.set(leaf.spec, byMember);
    return listIn(byMember, leaf.member);
  }

  /** Starts a new application step and returns its index. */
  nextStep(): number {
    const step = this.steps;
    this.steps += 1;
    return step;
  }

  push(leaf: LeafRef, attempt: RawAttempt): void {
    this.attemptsOf(leaf).push(attempt);
  }

  winner(leaf: LeafRef, through?: number): RawAttempt | undefined {
    return winnerOf(this.attemptsOf(leaf), through);
  }
}

function frozenFact(attempts: readonly RawAttempt[]): Fact<unknown> {
  const winner = winnerOf(attempts);
  const frozen = attempts.map((attempt): AnyAttempt => {
    const won = attempt === winner;
    return attempt.outcome === "stated" || attempt.outcome === "estimated"
      ? { source: attempt.source, step: attempt.step, outcome: attempt.outcome, value: attempt.value, won, ...citeField(attempt) }
      : { source: attempt.source, step: attempt.step, outcome: attempt.outcome, won, ...citeField(attempt) };
  });
  return winner !== undefined && hasValue(winner) ? { outcome: "stated", value: winner.value, attempts: frozen } : { outcome: "absent", attempts: frozen };
}

function frozenNode(builder: RecordBuilder, spec: NodeSpec): TreeNode {
  switch (spec.node) {
    case "fact":
      return frozenFact(builder.attemptsOf({ spec }));
    case "members":
      return { members: Object.fromEntries(spec.options.map((member) => [member, frozenMemberFact(builder.attemptsOf({ spec, member }))])) };
    case "cells": {
      const cells: Tree = Object.fromEntries(spec.children.map(([key, child]) => [key, frozenNode(builder, child)]));
      const opened = spec.required || leavesUnder(spec).some((leaf) => builder.attemptsOf(leaf).length > 0);
      return opened ? { outcome: "stated", cells } : { outcome: "absent" };
    }
  }
}

function frozenMemberFact(attempts: readonly RawAttempt[]): Fact<number> {
  const fact = frozenFact(attempts);
  const positioned = fact.attempts.map((attempt): Attempt<number> => (isValueAttempt(attempt) ? { ...attempt, value: positionOf(attempt.value) } : attempt));
  return fact.outcome === "stated" ? { outcome: "stated", value: positionOf(fact.value), attempts: positioned } : { outcome: "absent", attempts: positioned };
}

function positionOf(value: unknown): number {
  if (typeof value !== "number") {
    throw new Error("a member fact holds its position in the statement that won it");
  }
  return value;
}

/** Whether a frozen tree is the block's record: every leaf the spec names, each with the shape its granularity gives,
 *  every value the leaf's own schema accepts. */
function isFactsOf<Name extends CapabilityBlockName>(block: Name, tree: unknown): tree is BlockFacts[Name] {
  return isPlainObject(tree) && cellsMatch(SPECS[block], tree);
}

function cellsMatch(spec: CellsSpec, cells: Record<string, unknown>): boolean {
  return Object.keys(cells).length === spec.children.length && spec.children.every(([key, child]) => nodeMatches(child, cells[key]));
}

function nodeMatches(spec: NodeSpec, node: unknown): boolean {
  if (!isPlainObject(node)) {
    return false;
  }
  switch (spec.node) {
    case "fact":
      return factMatches(node, (value) => spec.schema.safeParse(value).success, spec.required);
    case "members": {
      const members = node["members"];
      return (
        isPlainObject(members) &&
        Object.keys(members).length === spec.options.length &&
        spec.options.every((member) => isPlainObject(members[member]) && factMatches(members[member], (value) => typeof value === "number", false))
      );
    }
    case "cells": {
      if (node["outcome"] === "absent") {
        return !spec.required;
      }
      const cells = node["cells"];
      return node["outcome"] === "stated" && isPlainObject(cells) && cellsMatch(spec, cells);
    }
  }
}

function factMatches(fact: Record<string, unknown>, valid: (value: unknown) => boolean, required: boolean): boolean {
  const attempts = fact["attempts"];
  if (
    !(
      Array.isArray(attempts) &&
      attempts.every((attempt) => isPlainObject(attempt) && (!hasValue({ outcome: attemptOutcomeOf(attempt) }) || valid(attempt["value"])))
    )
  ) {
    return false;
  }
  return fact["outcome"] === "stated" ? valid(fact["value"]) : fact["outcome"] === "absent" && !required;
}

function attemptOutcomeOf(attempt: Record<string, unknown>): AttemptOutcome {
  const outcome = ATTEMPT_OUTCOMES.find((candidate) => candidate === attempt["outcome"]);
  if (outcome === undefined) {
    throw new Error("an attempt carries an outcome outside ATTEMPT_OUTCOMES");
  }
  return outcome;
}

function freeze(builder: RecordBuilder): CapabilityRecord {
  const facts = frozenNode(builder, SPECS[builder.block]);
  const tree = "cells" in facts ? facts.cells : undefined;
  switch (builder.block) {
    case "generation":
      if (isFactsOf("generation", tree)) {
        return { kind: "generation", steps: builder.steps, facts: tree };
      }
      break;
    case "embedding":
      if (isFactsOf("embedding", tree)) {
        return { kind: "embedding", steps: builder.steps, facts: tree };
      }
      break;
    case "rerank":
      if (isFactsOf("rerank", tree)) {
        return { kind: "rerank", steps: builder.steps, facts: tree };
      }
      break;
  }
  throw new Error(`the ${builder.block} record is missing a leaf its schema names, or holds a value the leaf refuses`);
}

/** Reads a frozen record's attempts back into a builder, so a stage can append to it. */
function builderOf(record: CapabilityRecord): RecordBuilder {
  const builder = new RecordBuilder(record.kind, record.steps);
  const tree: Tree = record.facts;
  readInto(builder, SPECS[record.kind], { outcome: "stated", cells: tree });
  return builder;
}

function readInto(builder: RecordBuilder, spec: NodeSpec, node: TreeNode | undefined): void {
  if (node === undefined) {
    return;
  }
  switch (spec.node) {
    case "fact":
      if ("attempts" in node) {
        builder.attemptsOf({ spec }).push(...node.attempts.map(rawOf));
      }
      return;
    case "members":
      if ("members" in node) {
        for (const member of spec.options) {
          builder.attemptsOf({ spec, member }).push(...(node.members[member]?.attempts ?? []).map(rawOf));
        }
      }
      return;
    case "cells":
      if ("cells" in node) {
        for (const [key, child] of spec.children) {
          readInto(builder, child, node.cells[key]);
        }
      }
      return;
  }
}

function rawOf(attempt: AnyAttempt): RawAttempt {
  return attempt.outcome === "stated" || attempt.outcome === "estimated"
    ? { source: attempt.source, step: attempt.step, outcome: attempt.outcome, value: attempt.value, ...citeField(attempt) }
    : { source: attempt.source, step: attempt.step, outcome: attempt.outcome, ...citeField(attempt) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Writing: the kind floor, a source's patch, a catalog miss, a stage's restatement, a derivation.

type Plain = Readonly<Record<string, unknown>>;

function childOf(value: Plain | undefined, key: string): unknown {
  return value === undefined ? undefined : value[key];
}

function plainAt(value: Plain, keys: readonly string[]): unknown {
  let current: unknown = value;
  for (const key of keys) {
    current = isPlainObject(current) ? current[key] : undefined;
  }
  return current;
}

/** The members or cells a list mark names in `value`, or whether a boolean mark is set. */
function markStates(value: Plain, row: DeclaredMark, member?: string): boolean {
  const mark = plainAt(value, row.mark);
  return member === undefined ? mark === true : Array.isArray(mark) && mark.includes(member);
}

function markRowsFor(block: CapabilityBlockName, keys: readonly string[]): readonly DeclaredMark[] {
  return marksOf(block).filter((row) => sameKeys(row.leaf, keys) || (row.leaf.length < keys.length && sameKeys(row.leaf, keys.slice(0, row.leaf.length))));
}

/** The member or cell name a list mark would carry for a leaf: a members spec's member, or a cell's key under the
 *  marked leaf. */
function markMemberOf(row: DeclaredMark, leaf: LeafRef): string | undefined {
  if ("member" in leaf) {
    return leaf.member;
  }
  return row.leaf.length < leaf.spec.keys.length ? leaf.spec.keys[row.leaf.length] : undefined;
}

/** Whether a list mark may name this member or cell: its schema's own option list. */
function markCanName(row: DeclaredMark, name: string): boolean {
  const field = row.mark.reduce<z.ZodType | undefined>((schema, key) => {
    const object = schema === undefined ? undefined : unwrapped(schema);
    const next: unknown = object instanceof z.ZodObject ? object.shape[key] : undefined;
    return next instanceof z.ZodType ? next : undefined;
  }, BLOCK_SCHEMAS[row.block]);
  return field !== undefined && (closedSetOf(unwrapped(field))?.includes(name) ?? false);
}

function estimatedIn(block: CapabilityBlockName, value: Plain, leaf: LeafRef, patchOnly: boolean): boolean {
  return markRowsFor(block, leaf.spec.keys).some((row) => {
    if (row.reads !== "estimated" || (patchOnly && !row.fromPatch)) {
      return false;
    }
    const member = markMemberOf(row, leaf);
    return member === undefined ? markStates(value, row) : markStates(value, row, member);
  });
}

/** Seeds a builder with the kind floor: every leaf the floor states, each a guess. */
function seeded(block: CapabilityBlockName, floor: Plain): RecordBuilder {
  const builder = new RecordBuilder(block, 0);
  const step = builder.nextStep();
  for (const leaf of leavesUnder(SPECS[block])) {
    const value = leafValueOf(floor, leaf);
    builder.push(leaf, value === undefined ? { source: "kind-floor", step, outcome: "absent" } : { source: "kind-floor", step, outcome: "estimated", value });
  }
  return builder;
}

/** A leaf's value in a whole block value: a fact's value, or a member's position (undefined when not a member). */
function leafValueOf(value: Plain, leaf: LeafRef): unknown {
  const stated = plainAt(value, leaf.spec.keys);
  if (!("member" in leaf)) {
    return stated;
  }
  const position = Array.isArray(stated) ? stated.indexOf(leaf.member) : -1;
  return position < 0 ? undefined : position;
}

/** A tier's patch: an attempt on every leaf it states, in one step, each carrying the patch's cite. A field-merged leaf's
 *  attempt holds the merged value, which is what the source left the leaf at; `null` states an absence. A set states
 *  every member. */
function writePatch(builder: RecordBuilder, source: RecordSource, patch: Plain, cite: AttemptCite | undefined): void {
  const statement: Statement = { block: builder.block, value: patch, source, step: builder.nextStep(), ...(cite === undefined ? {} : { cite }) };
  patchCells(builder, statement, SPECS[builder.block], patch);
}

function patchCells(builder: RecordBuilder, statement: Statement, spec: CellsSpec, level: Plain): void {
  for (const [key, child] of spec.children) {
    const stated = childOf(level, key);
    if (stated === undefined) {
      continue;
    }
    switch (child.node) {
      case "cells":
        if (isPlainObject(stated)) {
          patchCells(builder, statement, child, stated);
        }
        break;
      case "members":
        patchMembers(builder, statement, child, stated);
        break;
      case "fact":
        patchFact(builder, statement, child, stated);
        break;
      default:
        assertNever(child, "patchCells");
    }
  }
}

/** A stated set states every member: a listed one at its position, every other one absent. */
function patchMembers(builder: RecordBuilder, statement: Statement, spec: MembersSpec, stated: unknown): void {
  const { block, value, source, step } = statement;
  for (const member of spec.options) {
    const leaf = { spec, member };
    const position = Array.isArray(stated) ? stated.indexOf(member) : -1;
    if (position < 0) {
      builder.push(leaf, { source, step, outcome: "absent", ...citeField(statement) });
    } else {
      builder.push(leaf, { source, step, outcome: estimatedIn(block, value, leaf, true) ? "estimated" : "stated", value: position, ...citeField(statement) });
    }
  }
}

function patchFact(builder: RecordBuilder, statement: Statement, spec: FactSpec, stated: unknown): void {
  const { block, value, source, step } = statement;
  const leaf = { spec };
  if (stated === null) {
    builder.push(leaf, { source, step, outcome: "absent", ...citeField(statement) });
    return;
  }
  const prior = builder.winner(leaf);
  const merged = spec.merge && isPlainObject(stated) && hasValue(prior) && isPlainObject(prior?.value) ? { ...prior.value, ...stated } : stated;
  builder.push(leaf, { source, step, outcome: estimatedIn(block, value, leaf, true) ? "estimated" : "stated", value: merged, ...citeField(statement) });
}

/** One source's statement of a whole or partial block value, written in one step. */
interface Statement {
  readonly block: CapabilityBlockName;
  readonly value: Plain;
  readonly source: RecordSource;
  readonly step: number;
  readonly cite?: AttemptCite;
}

/** A model list that was read and carries no row: a miss on every leaf the list could have stated. */
function writeCatalogMiss(builder: RecordBuilder, silent: readonly (readonly string[])[]): void {
  const step = builder.nextStep();
  for (const leaf of leavesUnder(SPECS[builder.block])) {
    if (!silent.some((keys) => sameKeys(keys, leaf.spec.keys.slice(0, keys.length)))) {
      builder.push(leaf, { source: "advertised", step, outcome: "catalog-miss" });
    }
  }
}

/** The attempt a whole value implies for one leaf: its value, a guess where a mark says so, and the `declared` tier or
 *  a derivation stage where a mark names one instead of `source`. */
function impliedAttempt(statement: Statement, leaf: LeafRef): RawAttempt {
  const { block, value, source, step } = statement;
  const leafValue = leafValueOf(value, leaf);
  if (leafValue === undefined) {
    return { source, step, outcome: "absent" };
  }
  return { source: impliedSource(statement, leaf), step, outcome: estimatedIn(block, value, leaf, false) ? "estimated" : "stated", value: leafValue };
}

/** The source a marked value names for a leaf: `declared` or a derivation stage where its mark says so. */
function impliedSource({ block, value, source }: Statement, leaf: LeafRef): RecordSource {
  const rows = markRowsFor(block, leaf.spec.keys);
  if (rows.some((row) => row.reads === "declared" && markStates(value, row))) {
    return "declared";
  }
  const derivation = rows.find((row) => row.reads === "derived" && markStates(value, row));
  return derivation?.reads === "derived" ? derivation.stage : source;
}

/** Whether two attempts on a leaf say different things, as far as the block's value and marks can tell them apart. */
function differs(block: CapabilityBlockName, leaf: LeafRef, current: RawAttempt | undefined, implied: RawAttempt): boolean {
  if (hasValue(current) !== hasValue(implied) || (hasValue(implied) && !isDeepStrictEqual(current?.value, implied.value))) {
    return true;
  }
  if (!hasValue(implied)) {
    return false;
  }
  return markRowsFor(block, leaf.spec.keys).some((row) => {
    if (row.reads === "estimated") {
      const member = markMemberOf(row, leaf);
      return (member === undefined || markCanName(row, member)) && markHolds(row, current) !== markHolds(row, implied);
    }
    return markHolds(row, current) !== markHolds(row, implied);
  });
}

function isDeclared(attempt: RawAttempt | undefined): boolean {
  return attempt?.source === "declared" && attempt.outcome === "stated";
}

function blockValueOf(capability: Capability): { readonly block: CapabilityBlockName; readonly value: Plain } {
  switch (capability.kind) {
    case "generation":
      return { block: "generation", value: capability.generation };
    case "embedding":
      return { block: "embedding", value: capability.embedding };
    case "rerank":
      return { block: "rerank", value: capability.rerank };
  }
}

/** A stage's restatement: `after` is the capability the stage produced from {@link valuesOf} of `record`. Every leaf it
 *  left at a different value, guess, declaration or derivation gains one attempt from `source`. */
export function restate(record: CapabilityRecord, source: RecordSource, after: Capability): CapabilityRecord {
  const { block, value } = blockValueOf(after);
  if (block !== record.kind) {
    throw new Error(`a ${source} stage turned a ${record.kind} capability into a ${block} one`);
  }
  const builder = builderOf(record);
  restateInto(builder, source, value);
  return freeze(builder);
}

function restateInto(builder: RecordBuilder, source: RecordSource, value: Plain): void {
  const statement: Statement = { block: builder.block, value, source, step: builder.nextStep() };
  for (const leaf of leavesUnder(SPECS[builder.block])) {
    const implied = impliedAttempt(statement, leaf);
    if (differs(builder.block, leaf, builder.winner(leaf), implied)) {
      builder.push(leaf, implied);
    }
  }
}

/** The leaf value type a key tuple names in a block. */
export type ValueAt<Block, Keys> = Keys extends readonly [infer Key extends keyof Block]
  ? NonNullable<Block[Key]>
  : Keys extends readonly [infer Key extends keyof Block, infer Inner]
    ? Inner extends keyof NonNullable<Block[Key]>
      ? NonNullable<NonNullable<Block[Key]>[Inner]>
      : never
    : never;

/** One derivation's attempt on one fact leaf, in a step of its own. */
export function derive<Name extends CapabilityBlockName, const Keys extends BlockKeys<CapabilityBlocks[Name]>>(
  record: Extract<CapabilityRecord, { readonly kind: Name }>,
  stage: DerivationStage,
  keys: Keys,
  derived: { readonly value: ValueAt<CapabilityBlocks[Name], Keys>; readonly outcome: ValueOutcome },
): CapabilityRecord {
  const spec = specAt(record.kind, keys);
  if (spec?.node !== "fact") {
    throw new Error(`a derivation writes one fact, and ${keys.join(" > ")} is not one`);
  }
  const builder = builderOf(record);
  builder.push({ spec }, { source: stage, step: builder.nextStep(), outcome: derived.outcome, value: derived.value });
  return freeze(builder);
}

/** The attempt that won a fact leaf, a stated absence included; `undefined` when no attempt touched it. */
export function winnerAt<Name extends CapabilityBlockName>(
  record: Extract<CapabilityRecord, { readonly kind: Name }>,
  keys: BlockKeys<CapabilityBlocks[Name]>,
): AnyAttempt | undefined {
  return attemptsAt(record, keys).find((attempt) => attempt.won);
}

/** Every attempt on the leaves under a key tuple, in application order (a step's attempts stay together). */
export function attemptsAt<Name extends CapabilityBlockName>(
  record: Extract<CapabilityRecord, { readonly kind: Name }>,
  keys: BlockKeys<CapabilityBlocks[Name]>,
): readonly AnyAttempt[] {
  const spec = specAt(record.kind, keys);
  if (spec === undefined) {
    return [];
  }
  const builder = builderOf(record);
  return leavesUnder(spec)
    .flatMap((leaf) => builder.attemptsOf(leaf).map((attempt) => ({ attempt, won: attempt === builder.winner(leaf) })))
    .toSorted((left, right) => left.attempt.step - right.attempt.step)
    .map(
      ({ attempt, won }): AnyAttempt =>
        hasValue(attempt)
          ? {
              source: attempt.source,
              step: attempt.step,
              outcome: attempt.outcome === "estimated" ? "estimated" : "stated",
              value: attempt.value,
              won,
              ...citeField(attempt),
            }
          : { source: attempt.source, step: attempt.step, outcome: attempt.outcome === "absent" ? "absent" : "catalog-miss", won, ...citeField(attempt) },
    );
}

type FactKeysOf<Facts, Prefix extends readonly string[]> = {
  readonly [Key in keyof Facts & string]-?: Facts[Key] extends Cells<infer Inner> | AbsentCells
    ? FactKeysOf<Inner, readonly [...Prefix, Key]>
    : readonly [...Prefix, Key];
}[keyof Facts & string];

/** The key tuple of every fact a block's record holds: a fact's own keys, or a closed set's keys for its members. A
 *  key above a per-cell level or a mark is no leaf, so it is no member of this union. */
export type LeafKeys<Name extends CapabilityBlockName> = FactKeysOf<BlockFacts[Name], readonly []>;

/** One fact of a record by its key tuple; a closed set's fact also names its member. */
export interface RecordLeaf<Name extends CapabilityBlockName> {
  readonly keys: LeafKeys<Name>;
  readonly member?: string;
  readonly fact: Fact<unknown>;
}

function isLeafKeys<Name extends CapabilityBlockName>(block: Name, keys: readonly string[]): keys is LeafKeys<Name> {
  const spec = specAt(block, keys);
  return spec !== undefined && spec.node !== "cells";
}

/** Every fact of a record, in schema order: the one walk the explainer reads. */
export function leavesOf<Name extends CapabilityBlockName>(record: Extract<CapabilityRecord, { readonly kind: Name }>): readonly RecordLeaf<Name>[] {
  const builder = builderOf(record);
  const block: Name = record.kind;
  return leavesUnder(SPECS[block]).map((leaf): RecordLeaf<Name> => {
    const keys = leaf.spec.keys;
    if (!isLeafKeys(block, keys)) {
      throw new Error(`the ${block} record holds a fact at ${keys.join(" > ")}, deeper than a key tuple names`);
    }
    const attempts = builder.attemptsOf(leaf);
    return "member" in leaf ? { keys, member: leaf.member, fact: frozenMemberFact(attempts) } : { keys, fact: frozenFact(attempts) };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The fold's writer, for `synthesize.ts`.

/** The writer the fold drives: the floor first, then each patch and the catalog miss in fold order. */
export class FoldWriter {
  private readonly builder: RecordBuilder;

  constructor(block: CapabilityBlockName, floor: Plain) {
    this.builder = seeded(block, floor);
  }

  patch(source: RecordSource, patch: Plain, cite?: AttemptCite): void {
    writePatch(this.builder, source, patch, cite);
  }

  catalogMiss(silent: readonly (readonly string[])[]): void {
    writeCatalogMiss(this.builder, silent);
  }

  record(): CapabilityRecord {
    return freeze(this.builder);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The projection.

/** The value a node projects to, through `through` (inclusive): the winning value of each fact, each set's present
 *  members by their position, each opened cell group. `undefined` for an absent leaf. Position alone orders a set: a
 *  patch restates every member in one step, and a restatement rewrites each member whose position moved, so the
 *  positions standing after any step are the indexes of one list. */
function projectNode(spec: NodeSpec, builder: RecordBuilder, through: number): unknown {
  switch (spec.node) {
    case "fact": {
      const winner = builder.winner({ spec }, through);
      return hasValue(winner) ? winner?.value : undefined;
    }
    case "members":
      return spec.options
        .flatMap((member) => {
          const winner = builder.winner({ spec, member }, through);
          return hasValue(winner) && winner !== undefined ? [{ member, position: positionOf(winner.value) }] : [];
        })
        .toSorted((left, right) => left.position - right.position)
        .map(({ member }) => member);
    case "cells": {
      const opened = spec.required || leavesUnder(spec).some((leaf) => hasValue(builder.winner(leaf, through)));
      if (!opened) {
        return;
      }
      return Object.fromEntries(
        spec.children.flatMap(([key, child]) => {
          const projected = projectNode(child, builder, through);
          return projected === undefined ? [] : [[key, projected]];
        }),
      );
    }
  }
}

/** The marks a block's record derives, written into its projected value. */
function withMarks(block: CapabilityBlockName, builder: RecordBuilder, value: Record<string, unknown>, through: number): void {
  for (const row of marksOf(block)) {
    const spec = specAt(block, row.leaf);
    if (spec === undefined) {
      continue;
    }
    const mark = markValue(row, spec, builder, through);
    if (mark === undefined) {
      continue;
    }
    const parent = row.mark.slice(0, -1).reduce<unknown>((level, step) => (isPlainObject(level) ? level[step] : undefined), value);
    const markKey = row.mark.at(-1);
    if (isPlainObject(parent) && markKey !== undefined) {
      parent[markKey] = mark;
    }
  }
}

function markValue(row: DeclaredMark, spec: NodeSpec, builder: RecordBuilder, through: number): true | string[] | undefined {
  if (spec.node === "fact") {
    return markHolds(row, builder.winner({ spec }, through)) ? true : undefined;
  }
  return row.reads === "estimated" ? listMarkValue(row, spec, builder, through) : undefined;
}

/** Whether a boolean mark holds for the attempt that won its leaf. */
function markHolds(row: DeclaredMark, winner: RawAttempt | undefined): boolean {
  if (!hasValue(winner)) {
    return false;
  }
  switch (row.reads) {
    case "estimated":
      return winner?.outcome === "estimated";
    case "declared":
      return isDeclared(winner);
    case "derived":
      return winner?.source === row.stage;
    default:
      return assertNever(row, "markHolds");
  }
}

/** The members or cells a list mark names: those whose winning attempt is a guess, members by position and cells in
 *  schema order. */
function listMarkValue(row: DeclaredMark, spec: MembersSpec | CellsSpec, builder: RecordBuilder, through: number): string[] | undefined {
  const named = leavesUnder(spec).flatMap((leaf) => {
    const winner = builder.winner(leaf, through);
    const name = markMemberOf(row, leaf);
    return name !== undefined && winner?.outcome === "estimated" && markCanName(row, name)
      ? [{ name, position: "member" in leaf ? positionOf(winner.value) : 0 }]
      : [];
  });
  const ordered = named.toSorted((left, right) => left.position - right.position);
  return ordered.length === 0 ? undefined : ordered.map(({ name }) => name);
}

function projectedBlock(builder: RecordBuilder, through: number): Record<string, unknown> {
  const projected = projectNode(SPECS[builder.block], builder, through);
  const value: Record<string, unknown> = isPlainObject(projected) ? { ...projected } : {};
  withMarks(builder.block, builder, value, through);
  return value;
}

/** The capability a record projects to, marks included, as it stood after step `through` (every step when omitted). */
export function valuesOf(record: CapabilityRecord, through = Number.POSITIVE_INFINITY): Capability {
  const value = projectedBlock(builderOf(record), through);
  // Each projection type is assigned from the parse and back into the capability, so both directions hold in `tsc`.
  switch (record.kind) {
    case "generation": {
      const generation: GenerationValues = generationCapabilitySchema.parse(value);
      return { kind: "generation", generation };
    }
    case "embedding": {
      const embedding: EmbeddingValues = embeddingCapabilitySchema.parse(value);
      return { kind: "embedding", embedding };
    }
    case "rerank": {
      const rerank: RerankValues = rerankCapabilitySchema.parse(value);
      return { kind: "rerank", rerank };
    }
  }
}
