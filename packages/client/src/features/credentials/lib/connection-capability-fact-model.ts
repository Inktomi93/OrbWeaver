// "What this server accepts" — the capability half of the connection editor's fact-row grammar
// (`connection-fact-model.ts` owns the grammar and the quirk rows). The fold carries no per-field provenance, so a
// row states the folded value, "assumed" where the fold marks a floor guess, and the baseline the fold would use
// without the declaration — computed on CURRENT evidence, never a stored prior. A fact the resolver explains takes its
// source from that explanation, the one winner the explain block prints, so one page never names two sources for a fact.

import type { Capability, CapabilityExplanation, DeclaredCapability, ExplainedFact, StructuredShape } from "@orb/contracts/inference";
import { embeddingCapabilitySchema, REASONING_MODES, RERANK_MIN_WINDOW_TOKENS, rerankCapabilitySchema, STRUCTURED_SHAPES } from "@orb/contracts/inference";
import { numberEdit } from "#lib";
import type { ConnectionEditorFact } from "#state";
import { winningSource } from "./connection-explain-model.ts";
import type { FactChoice, FactLeaf, FactRow } from "./connection-fact-model.ts";
import { draftOf, formatLeaf, grouped, NOT_STATED, readPath, tokens, unsetRow, withDeclaredOverride } from "./connection-fact-model.ts";
import { FACT_NAMES, STRUCTURED_SHAPE_LABELS, structuredShapesInOrder, structuredShapesLabel, VECTOR_WIDTH_FACT_NAME } from "./credentials-names.ts";

/** The source line for a capability row with no fact in the resolver's explanation (a modality list, an input cap, an embedding
 *  or rerank figure). Deliberately NOT one of the mock's invented strings — see `connection-fact-model.ts`'s header. */
const CAPABILITY_SOURCE = "what this server and model report";
/** A floor guess, not a report — the history fit still runs against it, so the user is told to correct it. */
const OVERRIDE_HINT = "Override it with your server's real value.";
const ASSUMED_SOURCE = `assumed, because the server doesn't report it. ${OVERRIDE_HINT}`;
/** The vendor states the pair (total context and max output) and not a separate input figure, so this one is its
 *  arithmetic. Never called "stated": the two numbers it reads are. */
const DERIVED_SOURCE = "derived, because the vendor states only its context window and max output: window − max output.";
const UNSTATED_SOURCE = "nobody has stated it, so it counts as no. Override it if your server supports it.";
const ASSUMED_SUFFIX = " (assumed)";
/** The resolver raised a declared number to a floor (a reranker window below its minimum), so the folded value is not
 *  the one the user typed; the row says which one is in effect and why, and names the undeclared fold as CURRENT
 *  evidence rather than as a prior reading. */
const RAISED_OVERRIDE_SOURCE = (asked: string, floor: string, prior: string): string =>
  `Your override of ${asked} is under the ${floor}-token minimum, so ${floor} is used. Without it, the current connection facts fold to ${prior}.`;
/** A route whose request sends the window runs the preset's Max context, so that is the window's one home. */
const WINDOW_PATH = "generation.context.window";
/** The one leaf whose schema sibling is REQUIRED: `output.maxTokens` is a `rangeSchema`, so a write naming
 *  only `max` would not parse. The sibling rides from the RESOLVED value, which is what the user is
 *  declaring around. */
const MAX_TOKENS_PATH = "generation.output.maxTokens.max";

/** The fact row each door-named fact lands on. */
export const CONNECTION_EDITOR_FACT_PATHS: Readonly<Record<ConnectionEditorFact, string>> = {
  "context-window": WINDOW_PATH,
  "max-output": MAX_TOKENS_PATH,
};
const INPUT_PATH = "generation.input";
const PRESET_WINDOW_SOURCE = (max: string): string => `Set per preset: Max context tokens (up to ${max})`;

function toolsWith(parallel: boolean): (value: unknown) => boolean {
  return (value): boolean => readPath(value, "parallel") === parallel;
}

/** `tools` present means "accepts tools[]" and `parallel` is its one required field, so each yes writes the
 *  whole block. The no writes `null`, the declared absence that beats a server's reported yes (a llama.cpp
 *  server without `--jinja` reports tools it refuses). The first answer seeds an unstated row. */
const TOOL_CALL_CHOICES: readonly FactChoice[] = [
  { label: "yes, one at a time", writes: { parallel: false }, matches: toolsWith(false) },
  { label: "yes, several at once", writes: { parallel: true }, matches: toolsWith(true) },
  { label: "no", writes: null, matches: (value): boolean => value === null || value === undefined },
];

/** The leaf is a SET a route may state in full (`["schema", "json-object"]`): each carrier is its own member, listed in the
 *  order the reading uses. */
const STRUCTURED_MEMBERS: readonly { readonly value: StructuredShape; readonly label: string }[] = structuredShapesInOrder(STRUCTURED_SHAPES).map((shape) => ({
  value: shape,
  label: STRUCTURED_SHAPE_LABELS[shape],
}));

/** The fact each Advanced row shares with the explain block, keyed by the row's path. A row on one of these reads its source from
 *  the explanation, so the row and the block name the same winner. */
const EXPLAINED_FACT_BY_PATH: ReadonlyMap<string, ExplainedFact["fact"]> = new Map([
  [WINDOW_PATH, "window"],
  [MAX_TOKENS_PATH, "maxOutput"],
  ["generation.tools", "tools"],
  ["generation.output.structured", "structured"],
  ["generation.reasoning.enabled", "reasoning"],
  ["generation.reasoning.mode", "reasoning"],
]);

const GENERATION_LEAVES: readonly FactLeaf[] = [
  {
    path: WINDOW_PATH,
    name: FACT_NAMES.contextWindow,
    edit: { kind: "number", count: true },
    format: tokens,
    estimatedBy: "generation.context.windowEstimated",
  },
  // The window is the total a vendor states; the input cap is the most a request may carry. Where the vendor states
  // only the pair, the resolver derives it and marks the arithmetic, so the row says which of the two it is.
  {
    path: "generation.context.maxInputTokens",
    name: FACT_NAMES.maxInput,
    edit: { kind: "number", count: true },
    format: tokens,
    derivedBy: "generation.context.inputDerived",
  },
  {
    path: MAX_TOKENS_PATH,
    name: FACT_NAMES.maxOutput,
    edit: { kind: "number", count: true },
    format: tokens,
    estimatedBy: "generation.output.maxTokensEstimated",
  },
  // The endpoint posture widens an undescribed row to image + video and names the members it guessed; a server that
  // states its modalities (D292) clears the mark, so the row reads reported only when something reported it.
  { path: INPUT_PATH, name: "takes", edit: { kind: "list" }, estimatedBy: "generation.modalitiesEstimated" },
  { path: "generation.output.modalities", name: "gives back", edit: { kind: "list" } },
  { path: "generation.reasoning.enabled", name: FACT_NAMES.thinking, edit: { kind: "boolean" } },
  { path: "generation.reasoning.mode", name: FACT_NAMES.thinkingDial, edit: { kind: "enum", options: REASONING_MODES } },
  {
    path: "generation.output.structured",
    name: FACT_NAMES.structuredOutput,
    edit: { kind: "set", members: STRUCTURED_MEMBERS },
    format: (value): string => structuredShapesLabel(STRUCTURED_SHAPES.filter((shape) => Array.isArray(value) && value.includes(shape))),
    unset: NOT_STATED,
  },
  { path: "generation.tools", name: FACT_NAMES.toolCalls, edit: { kind: "choice", choices: TOOL_CALL_CHOICES }, unset: NOT_STATED },
];

/** The vector-width fact's path; the editor returns focus to its row after an embedder-change confirm. */
export const VECTOR_WIDTH_FACT_PATH = "embedding.dims";

const EMBEDDING_LEAVES: readonly FactLeaf[] = [
  {
    path: VECTOR_WIDTH_FACT_PATH,
    name: VECTOR_WIDTH_FACT_NAME,
    edit: numberEdit(embeddingCapabilitySchema.shape.dims),
    format: (value): string => `${String(value)} numbers`,
    estimatedBy: "embedding.dimsEstimated",
  },
  { path: "embedding.mrl", name: "truncatable", edit: { kind: "boolean" } },
  {
    path: "embedding.maxInputTokens",
    name: "max input",
    edit: numberEdit(embeddingCapabilitySchema.shape.maxInputTokens),
    format: tokens,
    estimatedBy: "embedding.windowEstimated",
  },
  { path: "embedding.input", name: "takes", edit: { kind: "list" } },
];

const RERANK_LEAVES: readonly FactLeaf[] = [
  {
    path: "rerank.maxInputTokens",
    name: "max input",
    // The resolver raises a smaller window to its floor, so a value under it is refused where it is typed.
    edit: { ...numberEdit(rerankCapabilitySchema.shape.maxInputTokens), min: { value: RERANK_MIN_WINDOW_TOKENS, reads: tokens(RERANK_MIN_WINDOW_TOKENS) } },
    format: tokens,
    estimatedBy: "rerank.windowEstimated",
  },
  { path: "rerank.input", name: "takes", edit: { kind: "list" } },
];

// An if-chain with a BARE tail, the `capability/reads.ts::missingClauses` idiom: biome cannot narrow a
// cross-module discriminated union inside a switch. Exhaustiveness stays compile-time — a fourth kind widens
// the tail and `.rerank` stops existing on it.
function leavesOf(capability: Capability): readonly FactLeaf[] {
  if (capability.kind === "generation") {
    return GENERATION_LEAVES;
  }
  if (capability.kind === "embedding") {
    return EMBEDDING_LEAVES;
  }
  return RERANK_LEAVES;
}

/** An overridden row restates the undeclared baseline, "not stated" when it lacks the leaf. That baseline is the fold
 *  WITHOUT the declaration, re-synthesized on current evidence (`resolve-task.ts`), so the row must not say "it was":
 *  a model-id change in the same save moves it to a value the row never displayed. When the fold raised the declared
 *  number, the row names both the typed value and the one in effect. */
function overriddenCapabilitySource(leaf: FactLeaf, baseline: Capability, values: { readonly declared: unknown; readonly folded: unknown }): string {
  const prior = readPath(baseline, leaf.path);
  const priorText = prior === undefined ? NOT_STATED : formatLeaf(leaf, prior);
  if (typeof values.declared === "number" && typeof values.folded === "number" && values.folded > values.declared) {
    return RAISED_OVERRIDE_SOURCE(formatLeaf(leaf, values.declared), grouped(values.folded), priorText);
  }
  return `your override; without it, the current connection facts fold to ${priorText}`;
}

/** A floor guess either marks the value whole (`true`) or names the members it guessed (the input modality set). A whole
 *  guess the resolver explains names the source that decided it, the one the explain block prints. */
function assumedSource(estimate: unknown, decidedBy: string | undefined): string {
  if (Array.isArray(estimate) && estimate.length > 0) {
    return `assumed: ${estimate.map((member) => String(member)).join(", ")}. ${OVERRIDE_HINT}`;
  }
  return decidedBy === undefined ? ASSUMED_SOURCE : `assumed from ${decidedBy}. ${OVERRIDE_HINT}`;
}

/** The explain block's own words for the source that decided the leaf's fact, or `undefined` for a leaf the resolver does not explain. */
function explainedSource(leaf: FactLeaf, explanation: CapabilityExplanation | undefined): string | undefined {
  const fact = EXPLAINED_FACT_BY_PATH.get(leaf.path);
  return fact === undefined ? undefined : winningSource(explanation?.facts.find((candidate) => candidate.fact === fact));
}

/** Which of its states a row is in, read once from the fold and the declaration. A declared value is never a floor guess, so
 *  only a row nobody overrode can read assumed or derived. */
function provenanceOf(leaf: FactLeaf, capability: Capability, declared: DeclaredCapability | null): CapabilityProvenance {
  const overridden = readPath(declared, leaf.path) !== undefined;
  // An override already stored keeps its Reset, so the row can be cleared back to the preset's home.
  const settableMax = leaf.path === WINDOW_PATH && capability.kind === "generation" ? capability.generation.context.settable?.max : undefined;
  const setElsewhere = !overridden && settableMax !== undefined;
  const estimate = overridden || setElsewhere || leaf.estimatedBy === undefined ? undefined : readPath(capability, leaf.estimatedBy);
  const derived = !(overridden || setElsewhere) && leaf.derivedBy !== undefined && readPath(capability, leaf.derivedBy) === true;
  return { overridden, settableMax, setElsewhere, estimate, estimated: estimate === true || (Array.isArray(estimate) && estimate.length > 0), derived };
}

interface CapabilityProvenance {
  readonly overridden: boolean;
  readonly settableMax: number | undefined;
  readonly setElsewhere: boolean;
  readonly estimate: unknown;
  readonly estimated: boolean;
  readonly derived: boolean;
}

/** The source of a row nobody overrode: what is derived, set by the preset or guessed says so, and anything else reads the
 *  source the explain block names, or the line for a leaf the resolver does not explain. */
function unoverriddenSource(provenance: CapabilityProvenance, named: { readonly explained: string | undefined; readonly known: boolean }): string {
  if (provenance.derived) {
    return DERIVED_SOURCE;
  }
  if (provenance.settableMax !== undefined) {
    return PRESET_WINDOW_SOURCE(grouped(provenance.settableMax));
  }
  if (provenance.estimated) {
    return assumedSource(provenance.estimate, named.known ? named.explained : undefined);
  }
  return named.explained ?? CAPABILITY_SOURCE;
}

/** One stated leaf's row. */
function statedCapabilityRow(
  leaf: FactLeaf,
  value: unknown,
  {
    capability,
    declared,
    baseline,
    explanation,
  }: {
    readonly capability: Capability;
    readonly declared: DeclaredCapability | null;
    readonly baseline: Capability;
    readonly explanation: CapabilityExplanation | undefined;
  },
): FactRow {
  const provenance = provenanceOf(leaf, capability, declared);
  const { overridden, setElsewhere, estimated } = provenance;
  const source = overridden
    ? overriddenCapabilitySource(leaf, baseline, { declared: readPath(declared, leaf.path), folded: value })
    : unoverriddenSource(provenance, { explained: explainedSource(leaf, explanation), known: explanation !== undefined });
  return {
    path: leaf.path,
    name: leaf.name,
    value: estimated ? `${formatLeaf(leaf, value)}${ASSUMED_SUFFIX}` : formatLeaf(leaf, value),
    source,
    overridden,
    setElsewhere,
    estimated,
    edit: leaf.edit,
    draft: draftOf(leaf.edit, value),
    siblings: siblingsFor(leaf.path, capability),
  };
}

const MAX_TOKENS_MIN_PATH = "generation.output.maxTokens.min";

function siblingsFor(path: string, capability: Capability): Readonly<Record<string, unknown>> {
  if (path !== MAX_TOKENS_PATH) {
    return {};
  }
  const min = readPath(capability, MAX_TOKENS_MIN_PATH);
  return min === undefined ? {} : { [MAX_TOKENS_MIN_PATH]: min };
}

/**
 * "What this server accepts" — the same row grammar as the quirks, over the FOLDED capability.
 *
 * `baseline` is the same synthesis computed WITHOUT the row's `declared` (`connection.capabilities` always
 * returns it), so every overridden row restates the value it replaced, exactly as the quirks do. A declarable
 * leaf the fold leaves unstated renders as {@link NOT_STATED}.
 *
 * `explanation` is the resolver's own record for the task the page explains: a row it explains reads its source from the
 * winner there, never from a line of this model's own. A caller that reads a row's value and never its source passes `undefined`.
 */
export function capabilityFactRows(
  capability: Capability,
  declared: DeclaredCapability | null,
  baseline: Capability,
  explanation: CapabilityExplanation | undefined,
): readonly FactRow[] {
  const rows: FactRow[] = [];
  for (const leaf of leavesOf(capability)) {
    // A declared `null` (tool calls: no) folds to an absent leaf; the row still states the override.
    const value = readPath(declared, leaf.path) === null ? null : readPath(capability, leaf.path);
    if (value === undefined) {
      if (leaf.unset !== undefined) {
        rows.push(unsetRow(leaf.path, leaf, leaf.unset, UNSTATED_SOURCE));
      }
      continue;
    }
    rows.push(statedCapabilityRow(leaf, value, { capability, declared, baseline, explanation }));
  }
  return rows;
}

/** Where an image answer comes from: the server or catalog stated it, the fold assumed it, or the user set it. */
const IMAGE_INPUT_PROVENANCES = ["stated", "assumed", "set"] as const;
type ImageInputProvenance = (typeof IMAGE_INPUT_PROVENANCES)[number];

/** "Takes images" as one switch over the `takes` fact: the image member of `generation.input`, nothing more. */
export interface ImageInputSwitch {
  readonly on: boolean;
  readonly provenance: ImageInputProvenance;
  /** The answer before the user's own setting, so a set switch can say what it replaced. */
  readonly was: boolean;
  readonly input: readonly string[];
  readonly row: FactRow;
}

/** The image switch for a generation model, read through the same row the Advanced `takes` list renders, so the two
 *  cannot disagree. Embedding and rerank rows have no image answer to give. */
export function imageInputSwitch(capability: Capability, declared: DeclaredCapability | null, baseline: Capability): ImageInputSwitch | undefined {
  if (capability.kind !== "generation") {
    return;
  }
  const row = capabilityFactRows(capability, declared, baseline, undefined).find((candidate) => candidate.path === INPUT_PATH);
  if (row === undefined) {
    return;
  }
  const input = capability.generation.input;
  let provenance: ImageInputProvenance = "stated";
  if (row.overridden) {
    provenance = "set";
  } else if (row.estimated === true) {
    provenance = "assumed";
  }
  return { on: input.includes("image"), provenance, was: baseline.kind === "generation" && baseline.generation.input.includes("image"), input, row };
}

/** The `declared` block with the image member of `takes` set, every other modality left as the fold reads it. */
export function withImageInput(declared: DeclaredCapability | null, answer: ImageInputSwitch, on: boolean): DeclaredCapability {
  const others = answer.input.filter((modality) => modality !== "image");
  return withDeclaredOverride(declared, answer.row, on ? [...others, "image"] : others);
}

/** The two limits the history fit and the reply cap run against, keyed by their fact path. */
const LIMIT_KINDS = ["window", "output"] as const;
type LimitKind = (typeof LIMIT_KINDS)[number];
const LIMIT_PATH: Readonly<Record<LimitKind, string>> = { window: WINDOW_PATH, output: MAX_TOKENS_PATH };

/** One limit whose value is a floor guess, with the fact row an override of it writes through. */
export interface GuessedLimit {
  readonly kind: LimitKind;
  readonly row: FactRow;
}

/** The limits the add dialog asks for, written through the same rows the Advanced tier overrides: none unless the
 *  context window is a floor guess, then the window and, when it is a guess too, the max output. Most servers state no
 *  output cap, so a guessed max output alone is left to the preset's own hint and door. A window the preset sets
 *  (`setElsewhere`) is never a guess. */
export function guessedLimits(capability: Capability, declared: DeclaredCapability | null, baseline: Capability): readonly GuessedLimit[] {
  const rows = capabilityFactRows(capability, declared, baseline, undefined);
  const guessed = LIMIT_KINDS.flatMap((kind) => {
    const row = rows.find((candidate) => candidate.path === LIMIT_PATH[kind]);
    return row?.estimated === true ? [{ kind, row }] : [];
  });
  return guessed.some((limit) => limit.kind === "window") ? guessed : [];
}
