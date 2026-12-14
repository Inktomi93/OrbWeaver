// The capability fact record: every leaf of a kind's block, per the one walk in `@orb/contracts/inference`
// (`FACT_SPECS`), holding its value and every attempt that touched it in the order the resolver tried them. The fold
// writes it and the stages after the fold append to it; `valuesOf` projects it to the `Capability` every consumer
// reads, and `factsOf` to the leaf facts the wire carries.
//
// Rulings this file holds:
// - A leaf is addressed by a key tuple typed against its block, never by a dotted path (type law 8).
// - Absence is an outcome. A required leaf is always stated, by type; an optional one is stated or absent. A per-cell
//   group is always opened, by type: the fold seeds the kind floor, which states `turns`, so no record is built without it.
// - A guess is an attempt's outcome, said by the source or stage that wrote it ({@link Stated}, {@link StageGuesses}):
//   one source can state a leaf as a fact or as a guess (the advertised `contextFloor` window, the OpenRouter `text`
//   fallback). The kind floor states every leaf as a guess. Whether an attempt derives its value is its source's role.
// - The projection walks the record generically and its output is parsed by the block's own schema, so the typed
//   value comes from a parse and never from a cast.

import { isDeepStrictEqual } from "node:util";
import type {
  AttemptCite,
  AttemptOutcome,
  BlockKeys,
  Capability,
  CapabilityBlockName,
  CapabilityBlocks,
  CellsSpec,
  DerivationSource,
  FactSource,
  FactSpec,
  GranularityOf,
  LeafKeys,
  LeafRef,
  MembersSpec,
  NodeSpec,
} from "@orb/contracts/inference";
import {
  ATTEMPT_OUTCOMES,
  embeddingCapabilitySchema,
  FACT_SPECS,
  generationCapabilitySchema,
  leavesUnder,
  rerankCapabilitySchema,
  sameKeys,
} from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import type { ValueAt } from "@orb/kit/objects";
import { ownText } from "#contract";
import type { LeafPick } from "../contract/capability.ts";
import { assertNever } from "../contract/errors.ts";
import { isLeafKeys, specAt } from "./facts.ts";

type ValueOutcome = Extract<AttemptOutcome, "stated" | "estimated">;

interface AttemptBase {
  readonly source: FactSource;
  // The resolver's application index: attempts that share a step were written by one patch or one stage.
  readonly step: number;
  readonly won: boolean;
  // The evidence row the attempt's patch came from; a floor, a list, a declaration or a stage has none.
  readonly cite?: AttemptCite;
}
interface ValueAttempt<Value> extends AttemptBase {
  readonly outcome: ValueOutcome;
  readonly value: Value;
}
interface SilentAttempt extends AttemptBase {
  readonly outcome: Exclude<AttemptOutcome, ValueOutcome>;
}
type Attempt<Value> = ValueAttempt<Value> | SilentAttempt;

export interface StatedFact<Value> {
  readonly outcome: "stated";
  readonly value: Value;
  readonly attempts: readonly Attempt<Value>[];
}
interface AbsentFact<Value> {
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

type ElementOf<Value> = Value extends readonly (infer Element)[] ? Element : never;
type IsRequiredKey<Block, Key extends keyof Block> = undefined extends Block[Key] ? false : true;

type NodeOf<Name extends CapabilityBlockName, Keys extends readonly string[], Value, IsRequired extends boolean> =
  GranularityOf<Name, Keys> extends "perCell"
    ? Cells<LeavesOf<Name, Keys, NonNullable<Value>>>
    : GranularityOf<Name, Keys> extends "perMember"
      ? Members<ElementOf<NonNullable<Value>> & string>
      : IsRequired extends true
        ? StatedFact<Value>
        : Fact<Exclude<Value, undefined>>;

// The facts of one object level of a block: every key, each by its granularity.
type LeavesOf<Name extends CapabilityBlockName, Prefix extends readonly string[], Level> = {
  readonly [Key in keyof Level & string]-?: NodeOf<Name, readonly [...Prefix, Key], Level[Key], IsRequiredKey<Level, Key>>;
};

export type GenerationFacts = LeavesOf<"generation", readonly [], CapabilityBlocks["generation"]>;
type EmbeddingFacts = LeavesOf<"embedding", readonly [], CapabilityBlocks["embedding"]>;
type RerankFacts = LeavesOf<"rerank", readonly [], CapabilityBlocks["rerank"]>;
interface BlockFacts {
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

type ReasoningValues = LevelValues<
  CellsOf<GenerationFacts["reasoning"]>,
  | "effortLevels"
  | "executionModes"
  | "budgetRange"
  | "budgetEffortLevels"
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
  | "inlineTags"
  | "seedable"
>;
type OutputValues = LevelValues<CellsOf<GenerationFacts["output"]>, "structured" | "structuredLimitsFrom" | "structuredLimits">;
type ContextValues = LevelValues<CellsOf<GenerationFacts["context"]>, "maxInputTokens" | "sendsWindow" | "trained">;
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
  | "longCacheRetentionSeconds"
  | "cacheMinTokens"
  | "fixedCacheTtl"
  | "marksUnderCacheMinimum"
  | "promptCacheDefaultEnabled"
  | "cacheMarkersBillPayAsYouGo"
  | "clearAt"
  | "formatRefusedWithPrefill"
>;

/** The generation block a record projects to. */
export type GenerationValues = LevelValues<
  Omit<GenerationFacts, "reasoning" | "output" | "context" | "turns">,
  | "samplingDefaults"
  | "routeSamplingDefaults"
  | "samplerSpellings"
  | "maxStopSequences"
  | "maxToolDefinitions"
  | "verbosity"
  | "logprobs"
  | "fastMode"
  | "inferenceGeo"
  | "nativeApi"
  | "unsentSamplers"
  | "exclusiveSamplers"
  | "tools"
  | "image"
  | "contextCompression"
> & {
  reasoning: ReasoningValues;
  output: OutputValues;
  context: ContextValues;
  turns?: TurnsValues | undefined;
};

/** The embedding block a record projects to. */
export type EmbeddingValues = LevelValues<
  EmbeddingFacts,
  "maxBatchInputs" | "dtype" | "localTextEncoding" | "promptScaffold" | "retrievalTaskType" | "takesInputType" | "inputTypes" | "imageItem"
>;

/** The rerank block a record projects to. */
export type RerankValues = LevelValues<RerankFacts, "onnx">;

/** One kind's record. `steps` is the next free application index. */
export type CapabilityRecord = {
  readonly [Name in CapabilityBlockName]: { readonly kind: Name; readonly steps: number; readonly facts: BlockFacts[Name] };
}[CapabilityBlockName];

// ---------------------------------------------------------------------------------------------------------------------
// The generic view. Every block's facts are assignable to it, so the walkers below read any record without a cast.

export type AnyAttempt = Attempt<unknown>;
type TreeNode = Fact<unknown> | { readonly members: Readonly<Record<string, Fact<number>>> } | Cells<Tree>;
type Tree = Readonly<Record<string, TreeNode>>;

// Whether a statement's pick names a leaf: its keys, and its member where the pick names one.
function picks(pick: LeafPick, leaf: LeafRef): boolean {
  return sameKeys(pick.keys, leaf.spec.keys) && (pick.member === undefined || ("member" in leaf && leaf.member === pick.member));
}

function pickedIn(list: readonly LeafPick[] | undefined, leaf: LeafRef): boolean {
  return list?.some((pick) => picks(pick, leaf)) === true;
}

// ---------------------------------------------------------------------------------------------------------------------
// The builder: attempts collected per leaf while a record is written, then frozen into the record shape.

interface RawAttempt {
  readonly source: FactSource;
  readonly step: number;
  readonly outcome: AttemptOutcome;
  readonly value?: unknown;
  readonly cite?: AttemptCite;
}

function citeField(attempt: { readonly cite?: AttemptCite }): { readonly cite?: AttemptCite } {
  return attempt.cite === undefined ? {} : { cite: attempt.cite };
}

// An attempt as the record and the builder both read it: a value only where the outcome states one, the cite when the
// patch had one, and whatever else the reader adds (`won` on a frozen attempt, nothing on a raw one).
type Projected<Extra extends object> =
  | ({ readonly source: FactSource; readonly step: number; readonly outcome: ValueOutcome; readonly value: unknown; readonly cite?: AttemptCite } & Extra)
  | ({ readonly source: FactSource; readonly step: number; readonly outcome: Exclude<AttemptOutcome, ValueOutcome>; readonly cite?: AttemptCite } & Extra);

function projectAttempt<Extra extends object>(attempt: RawAttempt, extra: Extra): Projected<Extra> {
  return attempt.outcome === "stated" || attempt.outcome === "estimated"
    ? { source: attempt.source, step: attempt.step, outcome: attempt.outcome, value: attempt.value, ...citeField(attempt), ...extra }
    : { source: attempt.source, step: attempt.step, outcome: attempt.outcome, ...citeField(attempt), ...extra };
}

function winnerOf<Raw extends { readonly outcome: AttemptOutcome }>(attempts: readonly Raw[]): Raw | undefined {
  return attempts.findLast((attempt) => attempt.outcome !== "catalog-miss");
}

function hasValue<A extends { readonly outcome: AttemptOutcome }>(attempt: A | undefined): attempt is A & { readonly outcome: ValueOutcome } {
  return attempt?.outcome === "stated" || attempt?.outcome === "estimated";
}

// The attempt list a map holds under `key`, created empty on first use.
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
    const byMember = this.members.getOrInsertComputed(leaf.spec, () => new Map<string, RawAttempt[]>());
    return listIn(byMember, leaf.member);
  }

  // Starts a new application step and returns its index.
  nextStep(): number {
    const step = this.steps;
    this.steps += 1;
    return step;
  }

  push(leaf: LeafRef, attempt: RawAttempt): void {
    this.attemptsOf(leaf).push(attempt);
  }

  winner(leaf: LeafRef): RawAttempt | undefined {
    return winnerOf(this.attemptsOf(leaf));
  }
}

function frozenFact(attempts: readonly RawAttempt[]): Fact<unknown> {
  const winner = winnerOf(attempts);
  const frozen = attempts.map((attempt): AnyAttempt => projectAttempt(attempt, { won: attempt === winner }));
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
      return { outcome: "stated", cells };
    }
  }
}

function frozenMemberFact(attempts: readonly RawAttempt[]): Fact<number> {
  const fact = frozenFact(attempts);
  const positioned = fact.attempts.map((attempt): Attempt<number> => (hasValue(attempt) ? { ...attempt, value: positionOf(attempt.value) } : attempt));
  return fact.outcome === "stated" ? { outcome: "stated", value: positionOf(fact.value), attempts: positioned } : { outcome: "absent", attempts: positioned };
}

function positionOf(value: unknown): number {
  if (typeof value !== "number") {
    throw new Error("a member fact holds its position in the statement that won it");
  }
  return value;
}

// Whether a frozen tree is the block's record: every leaf the spec names, each with the shape its granularity gives,
// every value the leaf's own schema accepts.
function isFactsOf<Name extends CapabilityBlockName>(block: Name, tree: unknown): tree is BlockFacts[Name] {
  return isPlainObject(tree) && cellsMatch(FACT_SPECS[block], tree);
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
  const facts = frozenNode(builder, FACT_SPECS[builder.block]);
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

// Reads a frozen record's attempts back into a builder, so a stage can append to it.
function builderOf(record: CapabilityRecord): RecordBuilder {
  const builder = new RecordBuilder(record.kind, record.steps);
  const tree: Tree = record.facts;
  readInto(builder, FACT_SPECS[record.kind], { outcome: "stated", cells: tree });
  return builder;
}

function readInto(builder: RecordBuilder, spec: NodeSpec, node: TreeNode | undefined): void {
  if (node === undefined) {
    return;
  }
  switch (spec.node) {
    case "fact":
      if ("attempts" in node) {
        builder.attemptsOf({ spec }).push(...node.attempts.map((attempt) => projectAttempt(attempt, {})));
      }
      return;
    case "members":
      if ("members" in node) {
        for (const member of spec.options) {
          builder.attemptsOf({ spec, member }).push(...(node.members[member]?.attempts ?? []).map((attempt) => projectAttempt(attempt, {})));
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

/** The key tuple of every fact of `block` a patch states a value at; a closed set's fact counts once, whichever members
 *  it states. */
export function statedLeafKeys<Name extends CapabilityBlockName>(block: Name, patch: object): readonly LeafKeys<Name>[] {
  if (!isPlainObject(patch)) {
    return [];
  }
  const facts = leavesUnder(FACT_SPECS[block]).filter((leaf) => !("member" in leaf) || leaf.member === leaf.spec.options[0]);
  return facts
    .map((leaf) => leaf.spec.keys)
    .filter((keys) => plainAt(patch, keys) !== undefined)
    .filter((keys): keys is LeafKeys<Name> => isLeafKeys(block, keys));
}

// Seeds a builder with the kind floor: every leaf the floor states, each a guess.
function seeded(block: CapabilityBlockName, floor: Plain): RecordBuilder {
  const builder = new RecordBuilder(block, 0);
  const step = builder.nextStep();
  for (const leaf of leavesUnder(FACT_SPECS[block])) {
    const value = leafValueOf(floor, leaf);
    builder.push(leaf, value === undefined ? { source: "kind-floor", step, outcome: "absent" } : { source: "kind-floor", step, outcome: "estimated", value });
  }
  return builder;
}

// A leaf's value in a whole block value: a fact's value, or a member's position (undefined when not a member).
function leafValueOf(value: Plain, leaf: LeafRef): unknown {
  const stated = plainAt(value, leaf.spec.keys);
  if (!("member" in leaf)) {
    return stated;
  }
  const position = Array.isArray(stated) ? stated.indexOf(leaf.member) : -1;
  return position < 0 ? undefined : position;
}

/** How a tier's patch is filed: its row's cite, and the leaves it states only as a guess. */
export interface PatchStatement {
  readonly cite?: AttemptCite | undefined;
  readonly guesses?: readonly LeafPick[] | undefined;
}

// One source's statement of a whole or partial block value, written in one step.
interface Statement {
  readonly source: FactSource;
  readonly step: number;
  readonly cite?: AttemptCite;
  readonly guesses: readonly LeafPick[];
}

function outcomeIn(statement: Statement, leaf: LeafRef): ValueOutcome {
  return pickedIn(statement.guesses, leaf) ? "estimated" : "stated";
}

// A tier's patch: an attempt on every leaf it states, in one step, each carrying the patch's cite. A field-merged leaf's
// attempt holds the merged value, which is what the source left the leaf at; `null` states an absence. A set states
// every member.
function writePatch(builder: RecordBuilder, source: FactSource, patch: Plain, filed: PatchStatement): void {
  const statement: Statement = { source, step: builder.nextStep(), guesses: filed.guesses ?? [], ...(filed.cite === undefined ? {} : { cite: filed.cite }) };
  patchCells(builder, statement, FACT_SPECS[builder.block], patch);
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
        assertNever(child, ownText`patchCells`);
    }
  }
}

// A stated set states every member: a listed one at its position, every other one absent.
function patchMembers(builder: RecordBuilder, statement: Statement, spec: MembersSpec, stated: unknown): void {
  const { source, step } = statement;
  for (const member of spec.options) {
    const leaf = { spec, member };
    const position = Array.isArray(stated) ? stated.indexOf(member) : -1;
    if (position < 0) {
      builder.push(leaf, { source, step, outcome: "absent", ...citeField(statement) });
    } else {
      builder.push(leaf, { source, step, outcome: outcomeIn(statement, leaf), value: position, ...citeField(statement) });
    }
  }
}

function patchFact(builder: RecordBuilder, statement: Statement, spec: FactSpec, stated: unknown): void {
  const { source, step } = statement;
  const leaf = { spec };
  if (stated === null) {
    builder.push(leaf, { source, step, outcome: "absent", ...citeField(statement) });
    return;
  }
  const prior = builder.winner(leaf);
  const merged = spec.merge && isPlainObject(stated) && hasValue(prior) && isPlainObject(prior.value) ? { ...prior.value, ...stated } : stated;
  builder.push(leaf, { source, step, outcome: outcomeIn(statement, leaf), value: merged, ...citeField(statement) });
}

/** A key tuple into any block, naming the leaves under it a model list never states. */
export type SilentKeys = { readonly [Name in CapabilityBlockName]: BlockKeys<CapabilityBlocks[Name]> }[CapabilityBlockName];

// A model list that was read and carries no row: a miss on every leaf the list could have stated.
function writeCatalogMiss(builder: RecordBuilder, silent: readonly SilentKeys[]): void {
  const step = builder.nextStep();
  for (const leaf of leavesUnder(FACT_SPECS[builder.block])) {
    if (!silent.some((keys) => sameKeys(keys, leaf.spec.keys.slice(0, keys.length)))) {
      builder.push(leaf, { source: "advertised", step, outcome: "catalog-miss" });
    }
  }
}

/** What a stage says beyond the value it leaves: the leaves it leaves as a guess, and the guessed leaves it states as
 *  fact. A leaf it changes and names in neither list is stated. */
export interface StageGuesses {
  readonly estimated?: readonly LeafPick[];
  readonly stated?: readonly LeafPick[];
}

/** A stage's answer: the capability it produced from {@link valuesOf} of the record, and what it says of its guesses. */
export interface Restatement {
  readonly capability: Capability;
  readonly guesses?: StageGuesses;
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

// The attempt a stage's answer implies for one leaf: its value, a guess where the stage names it one.
function impliedAttempt(
  { source, step, value, guesses }: { readonly source: FactSource; readonly step: number; readonly value: Plain; readonly guesses: StageGuesses },
  leaf: LeafRef,
): RawAttempt {
  const leafValue = leafValueOf(value, leaf);
  if (leafValue === undefined) {
    return { source, step, outcome: "absent" };
  }
  return { source, step, outcome: pickedIn(guesses.estimated, leaf) ? "estimated" : "stated", value: leafValue };
}

// Whether a stage's answer moves a leaf: a different value, or a guess the stage names as a guess or as fact.
function differs(current: RawAttempt | undefined, implied: RawAttempt, named: boolean): boolean {
  if (hasValue(current) !== hasValue(implied) || (hasValue(implied) && !isDeepStrictEqual(current?.value, implied.value))) {
    return true;
  }
  return named && hasValue(implied) && current?.outcome !== implied.outcome;
}

/** A stage's restatement: every leaf its answer left at a different value, or whose guess it names, gains one attempt
 *  from `source`. */
export function restate(record: CapabilityRecord, source: FactSource, { capability, guesses = {} }: Restatement): CapabilityRecord {
  const { block, value } = blockValueOf(capability);
  if (block !== record.kind) {
    throw new Error(`a ${source} stage turned a ${record.kind} capability into a ${block} one`);
  }
  const builder = builderOf(record);
  const step = builder.nextStep();
  for (const leaf of leavesUnder(FACT_SPECS[builder.block])) {
    const implied = impliedAttempt({ source, step, value, guesses }, leaf);
    const named = pickedIn(guesses.estimated, leaf) || pickedIn(guesses.stated, leaf);
    if (differs(builder.winner(leaf), implied, named)) {
      builder.push(leaf, implied);
    }
  }
  return freeze(builder);
}

/** One derivation's attempt on one fact leaf, in a step of its own. */
export function derive<Name extends CapabilityBlockName, const Keys extends BlockKeys<CapabilityBlocks[Name]>>(
  record: Extract<CapabilityRecord, { readonly kind: Name }>,
  stage: DerivationSource,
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
    .map(({ attempt, won }): AnyAttempt => projectAttempt(attempt, { won }));
}

/** One fact of a record by its key tuple; a closed set's fact also names its member. */
export interface RecordLeaf<Name extends CapabilityBlockName> {
  readonly keys: LeafKeys<Name>;
  readonly member?: string;
  readonly fact: Fact<unknown>;
}

/** Every fact of a record, in schema order: the one walk the wire facts read. */
export function leavesOf<Name extends CapabilityBlockName>(record: Extract<CapabilityRecord, { readonly kind: Name }>): readonly RecordLeaf<Name>[] {
  const builder = builderOf(record);
  const block: Name = record.kind;
  return leavesUnder(FACT_SPECS[block]).map((leaf): RecordLeaf<Name> => {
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

  patch(source: FactSource, patch: Plain, filed: PatchStatement = {}): void {
    writePatch(this.builder, source, patch, filed);
  }

  catalogMiss(silent: readonly SilentKeys[]): void {
    writeCatalogMiss(this.builder, silent);
  }

  record(): CapabilityRecord {
    return freeze(this.builder);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The projections.

// The value a node projects to: the winning value of each fact, each set's present members by their position, each
// cell group. `undefined` for an absent leaf. Position alone orders a set: a patch restates every member in one step,
// and a restatement rewrites each member whose position moved, so the positions standing after any step are the
// indexes of one list.
function projectNode(spec: NodeSpec, builder: RecordBuilder): unknown {
  switch (spec.node) {
    case "fact": {
      const winner = builder.winner({ spec });
      return hasValue(winner) ? winner.value : undefined;
    }
    case "members":
      return spec.options
        .flatMap((member) => {
          const winner = builder.winner({ spec, member });
          return hasValue(winner) ? [{ member, position: positionOf(winner.value) }] : [];
        })
        .toSorted((left, right) => left.position - right.position)
        .map(({ member }) => member);
    case "cells":
      return Object.fromEntries(
        spec.children.flatMap(([key, child]) => {
          const projected = projectNode(child, builder);
          return projected === undefined ? [] : [[key, projected]];
        }),
      );
  }
}

/** The capability a record projects to after its last step. */
export function valuesOf(record: CapabilityRecord): Capability {
  const value = projectNode(FACT_SPECS[record.kind], builderOf(record));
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
