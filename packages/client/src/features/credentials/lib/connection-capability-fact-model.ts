// "What this server accepts" — the capability half of the connection editor's fact-row grammar
// (`connection-fact-model.ts` owns the grammar and the quirk rows). A row states the folded value and reads its source
// from the winning attempt of the facts it sits on: an estimated winner is assumed, a derivation's winner is derived, and
// the declaration is the user's override, which restates the baseline the fold would use without it — computed on
// CURRENT evidence, never a stored prior. With the resolver's explanation of the task the explain block shows, a row reads
// that explanation's facts, so one page never names two sources for a fact.

import type {
  Capability,
  CapabilityBlockName,
  CapabilityExplanation,
  CapabilityFacts,
  CapabilityWithFacts,
  DeclaredRoute,
  DerivationSource,
  EndpointFeatures,
  FactSource,
  LeafAttempt,
  LeafTable,
  ResolvedWarning,
  StructuredShape,
} from "@orb/contracts/inference";
import {
  EMBEDDING_IMAGE_ITEMS,
  ESTIMABLE_TURNS,
  embeddingCapabilitySchema,
  isGuessed,
  isTurnSuggestion,
  leafAt,
  REASONING_MODES,
  RERANK_MIN_WINDOW_TOKENS,
  ROLE_HANDLING,
  rerankCapabilitySchema,
  STRUCTURED_SHAPES,
  sameKeys,
  settableWindowMax,
  turnSuggestionOf,
  WARNING_CODE,
  winnerOf,
} from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { valueAt } from "@orb/kit/objects";
import type { DeclaredKeys, FactChoice, FactGroup, FactLeaf, FactRow, RouteDeclared } from "#lib";
import { ENDPOINT_FEATURE_LEAVES_BY_FIELD, factRowId, grouped, MAX_CONTEXT_NAME, numberEdit, tokens } from "#lib";
import type { ConnectionEditorFact } from "#state";
import type { PurposeNote } from "./connection-editor-model.ts";
import { draftOf, formatLeaf, NOT_STATED, unsetRow, withDeclaredOverride } from "./connection-fact-model.ts";
import {
  CONNECTION_EXPLAIN_CATALOG_MISS,
  CONNECTION_EXPLAIN_NO_SOURCE,
  CONNECTION_EXPLAIN_SOURCES,
  CONNECTION_TOOLS_SILENCE_NOTES,
  connectionExplainGuessedOutput,
  declaredOverridesMeasuredNote,
  FACT_INPUT_LIMIT_SOURCE,
  FACT_NAMES,
  factAssumedSource,
  factRaisedToMinimumSource,
  ROUTE_BODY_SHAPING_FACT_NAME,
  ROUTE_EXTRAS_FACT_NAME,
  STRUCTURED_SHAPE_LABELS,
  structuredShapesInOrder,
  structuredShapesLabel,
  VECTOR_WIDTH_FACT_NAME,
} from "./credentials-names.ts";

const ASSUMED_SUFFIX = " (assumed)";
const UNSTATED_SOURCE = "nobody has stated it, so it counts as no. Override it if your server supports it.";
/** What each derivation computes, so a derived row names its arithmetic instead of reading as a reported figure. Never
 *  called "stated": the numbers it reads are. */
const DERIVED_SOURCES: Readonly<Record<DerivationSource, string>> = {
  "input-limit": FACT_INPUT_LIMIT_SOURCE,
  "rerank-min-window": factRaisedToMinimumSource(grouped(RERANK_MIN_WINDOW_TOKENS)),
};
/** The resolver raised a declared number to a floor (a reranker window below its minimum), so the folded value is not
 *  the one the user typed; the row says which one is in effect and why, and names the undeclared fold as CURRENT
 *  evidence rather than as a prior reading. */
const RAISED_OVERRIDE_SOURCE = (asked: string, floor: string, prior: string): string =>
  `Your override of ${asked} is under the ${floor}-token minimum, so ${floor} is used. Without it, the current connection facts fold to ${prior}.`;
/** A turn rule only a shipped row stated: it describes the model on its vendor's own API, which a server the user declares
 *  may not match, so it is offered and never applied. */
export const turnSuggestedSource = (value: string): string =>
  `A shipped row for this model says ${value}, for its vendor's own API, so it is not in effect here. Override opens with it, and saving states it for this server.`;
const PRESET_WINDOW_SOURCE = (max: string): string => `Set per preset: ${MAX_CONTEXT_NAME} (up to ${max})`;
/** A sent window nobody stated: a chat preset still sets it, and everything that runs without one runs the guess. */
const PRESET_GUESSED_WINDOW_SOURCE = (max: string): string =>
  `${PRESET_WINDOW_SOURCE(max)}. Where no preset sets it, such as for the familiar, it runs a guess. Override it to state the window.`;
/** An override of a sent window: it states the window wherever no preset sets one, and a chat preset still replaces it. */
const PRESET_REPLACES_OVERRIDE = ` A chat preset's ${MAX_CONTEXT_NAME} still replaces it per chat.`;

/** A route whose request sends the window runs the preset's Max context, so that is the window's home for a chat. A
 *  window nobody stated keeps its Override: what runs with no preset (the familiar) reads the stated one. */
const WINDOW_KEYS = ["generation", "context", "window"] as const satisfies DeclaredKeys;
/** The one leaf whose schema sibling is REQUIRED: `output.maxTokens` is a `rangeSchema`, so a write naming only `max`
 *  would not parse. The sibling rides from the RESOLVED value, which is what the user is declaring around. */
const MAX_TOKENS_KEYS = ["generation", "output", "maxTokens", "max"] as const satisfies DeclaredKeys;
const MAX_TOKENS_MIN_KEYS = ["generation", "output", "maxTokens", "min"] as const satisfies DeclaredKeys;
const INPUT_KEYS = ["generation", "input"] as const satisfies DeclaredKeys;

/** The fact row each door-named fact lands on; a door that names a group lands on the group. */
export const CONNECTION_EDITOR_FACT_KEYS: Readonly<Record<Exclude<ConnectionEditorFact, FactGroup>, DeclaredKeys>> = {
  "context-window": WINDOW_KEYS,
  "max-output": MAX_TOKENS_KEYS,
};

/** The vector-width fact's keys; the editor returns focus to its row after an embedder-change confirm. */
export const VECTOR_WIDTH_FACT_KEYS = ["embedding", "dims"] as const satisfies DeclaredKeys;

const TOOLS_KEYS = ["generation", "tools"] as const satisfies DeclaredKeys;

/** The `turns` rows' shared prefix: they render in their own section, so the list of model facts leaves them out. */
const TURNS_KEYS = ["generation", "turns"] as const satisfies DeclaredKeys;

function toolsWith(parallel: boolean): (value: unknown) => boolean {
  return (value): boolean => typeof value === "object" && value !== null && "parallel" in value && value.parallel === parallel;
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

/** One capability row: a leaf of the `declared` block, written under the block it overrides. */
type CapabilityLeaf = FactLeaf<RouteDeclared>;

/** A block's rows by the fact each reads. Total over the block's facts, so a fact the wire gains is a `tsc` error here
 *  until it has a row decision; a fact the editor does not offer has none. A row's keys sit under its fact's keys. */
export type CapabilityRowTable<Name extends CapabilityBlockName> = LeafTable<Name, readonly CapabilityLeaf[]>;

/** A row table or one of its nested levels, walked for its rows in table order. */
type RowTree = readonly CapabilityLeaf[] | { readonly [key: string]: RowTree };

const NONE: readonly CapabilityLeaf[] = [];

/** The generation rows, in the pane's render order: a nested level renders together, in its own order. */
export const GENERATION_ROWS: CapabilityRowTable<"generation"> = {
  context: {
    window: [{ keys: WINDOW_KEYS, name: FACT_NAMES.contextWindow, edit: { kind: "number", count: true }, format: tokens }],
    // The window is the total a vendor states; the input cap is the most a request may carry. Where the vendor states only
    // the pair, the resolver derives it, so the row says which of the two it is.
    maxInputTokens: [{ keys: ["generation", "context", "maxInputTokens"], name: FACT_NAMES.maxInput, edit: { kind: "number", count: true }, format: tokens }],
    sendsWindow: NONE,
    // The server list's fact, never a declaration: the limits step shows it beside a guessed window.
    trained: NONE,
  },
  // The endpoint posture widens an undescribed row to image + video and guesses each member it adds; a server that states
  // its modalities (D292) states them, so the row reads reported only when something reported it.
  input: [{ keys: INPUT_KEYS, name: "takes", edit: { kind: "list" } }],
  output: {
    maxTokens: [{ keys: MAX_TOKENS_KEYS, name: FACT_NAMES.maxOutput, edit: { kind: "number", count: true }, format: tokens }],
    modalities: [{ keys: ["generation", "output", "modalities"], name: "gives back", edit: { kind: "list" } }],
    structured: [
      {
        keys: ["generation", "output", "structured"],
        name: FACT_NAMES.structuredOutput,
        edit: { kind: "set", members: STRUCTURED_MEMBERS },
        format: (value): string => structuredShapesLabel(STRUCTURED_SHAPES.filter((shape) => Array.isArray(value) && value.includes(shape))),
        unset: NOT_STATED,
      },
    ],
    structuredLimitsFrom: NONE,
    structuredLimits: NONE,
  },
  reasoning: {
    enabled: [{ keys: ["generation", "reasoning", "enabled"], name: FACT_NAMES.thinking, edit: { kind: "boolean" } }],
    mode: [{ keys: ["generation", "reasoning", "mode"], name: FACT_NAMES.thinkingDial, edit: { kind: "enum", options: REASONING_MODES } }],
    // The preset owns every sampling, reasoning-detail and turn fact: its own panels read and explain them.
    effortLevels: NONE,
    budgetRange: NONE,
    budgetEffortLevels: NONE,
    displayModes: NONE,
    mandatory: NONE,
    offMode: NONE,
    offOnlySamplers: NONE,
    defaultEnabled: NONE,
    defaultEffort: NONE,
    replay: NONE,
    prefixBound: NONE,
    prefixEditSafe: NONE,
    supportsMaxTokens: NONE,
    inlineTags: NONE,
    seedable: NONE,
  },
  tools: [{ keys: TOOLS_KEYS, name: FACT_NAMES.toolCalls, edit: { kind: "choice", choices: TOOL_CALL_CHOICES }, unset: NOT_STATED }],
  sampling: NONE,
  samplingDefaults: NONE,
  routeSamplingDefaults: NONE,
  samplerSpellings: NONE,
  maxStopSequences: NONE,
  maxToolDefinitions: NONE,
  verbosity: NONE,
  logprobs: NONE,
  fastMode: NONE,
  inferenceGeo: NONE,
  nativeApi: NONE,
  unsentSamplers: NONE,
  image: NONE,
  contextCompression: NONE,
  // The four cells a turn's message handling reads are the connection's to state: a server the user declares may take what
  // a vendor's own API refuses. The cache cells stay the model row's and the cache panel's.
  turns: {
    assistantPrefill: [
      {
        keys: ["generation", "turns", "assistantPrefill"],
        name: "assistant prefill",
        edit: { kind: "boolean" },
        needs: "The server continues a reply you start. A wrong yes sends a row it would take as a finished turn.",
      },
    ],
    midConversationSystem: [
      {
        keys: ["generation", "turns", "midConversationSystem"],
        name: "system note after the last message",
        edit: { kind: "boolean" },
        needs: "The server takes a system message that comes after your latest message. A wrong yes is refused or read as a user turn.",
      },
    ],
    historySystemRows: [
      {
        keys: ["generation", "turns", "historySystemRows"],
        name: "system notes inside the history",
        edit: { kind: "boolean" },
        needs: "The server takes a system message between earlier turns. A wrong yes is refused or read as a user turn.",
      },
    ],
    roleHandlingFloor: [
      {
        keys: ["generation", "turns", "roleHandlingFloor"],
        name: "message handling",
        edit: { kind: "enum", options: ROLE_HANDLING },
        needs: "The loosest way this server takes your messages. A preset can ask for a stricter one, never a looser one.",
      },
    ],
    explicitPromptCache: NONE,
    promptCacheFormat: NONE,
    providerImplicitPromptCache: NONE,
    promptCacheRetentions: NONE,
    promptCacheKey: NONE,
    requestAutomaticPromptCache: NONE,
    disablesImplicitPromptCache: NONE,
    cacheRetentionRefresh: NONE,
    cacheRetentionSeconds: NONE,
    longCacheRetentionSeconds: NONE,
    cacheMinTokens: NONE,
    fixedCacheTtl: NONE,
    marksUnderCacheMinimum: NONE,
    promptCacheDefaultEnabled: NONE,
    cacheMarkersBillPayAsYouGo: NONE,
    clearAt: NONE,
  },
};

const EMBEDDING_ROWS: CapabilityRowTable<"embedding"> = {
  dims: [
    {
      keys: VECTOR_WIDTH_FACT_KEYS,
      name: VECTOR_WIDTH_FACT_NAME,
      edit: numberEdit(embeddingCapabilitySchema.shape.dims),
      format: (value): string => `${String(value)} numbers`,
    },
  ],
  mrl: [{ keys: ["embedding", "mrl"], name: "truncatable", edit: { kind: "boolean" } }],
  maxInputTokens: [
    { keys: ["embedding", "maxInputTokens"], name: "max input", edit: numberEdit(embeddingCapabilitySchema.shape.maxInputTokens), format: tokens },
  ],
  input: [{ keys: ["embedding", "input"], name: "takes", edit: { kind: "list" } }],
  // The form one image item takes is the one embedding fact a custom server states for itself: on the `embedding-items` route a
  // model whose item form nobody states has every image embed refused.
  imageItem: [
    {
      keys: ["embedding", "imageItem"],
      name: "image item form",
      edit: { kind: "enum", options: EMBEDDING_IMAGE_ITEMS },
      unset: "not stated: image embeds are refused on this route",
    },
  ],
  // How the server is called and how a query is framed are the provider row's and the model's, never a connection's.
  maxBatchInputs: NONE,
  output: NONE,
  instructionAware: NONE,
  dtype: NONE,
  localTextEncoding: NONE,
  promptScaffold: NONE,
  retrievalTaskType: NONE,
  takesInputType: NONE,
  inputTypes: NONE,
};

const RERANK_ROWS: CapabilityRowTable<"rerank"> = {
  maxInputTokens: [
    {
      keys: ["rerank", "maxInputTokens"],
      name: "max input",
      // The resolver raises a smaller window to its floor, so a value under it is refused where it is typed.
      edit: { ...numberEdit(rerankCapabilitySchema.shape.maxInputTokens), min: { value: RERANK_MIN_WINDOW_TOKENS, reads: tokens(RERANK_MIN_WINDOW_TOKENS) } },
      format: tokens,
    },
  ],
  input: [{ keys: ["rerank", "input"], name: "takes", edit: { kind: "list" } }],
  instructionAware: NONE,
  onnx: NONE,
};

/** Every block's rows, by block. */
export const CAPABILITY_ROWS: { readonly [Name in CapabilityBlockName]: CapabilityRowTable<Name> } = {
  generation: GENERATION_ROWS,
  embedding: EMBEDDING_ROWS,
  rerank: RERANK_ROWS,
};

function rowsUnder(tree: RowTree): readonly CapabilityLeaf[] {
  return isRowList(tree) ? tree : Object.values(tree).flatMap(rowsUnder);
}

function isRowList(tree: RowTree): tree is readonly CapabilityLeaf[] {
  return Array.isArray(tree);
}

/** The one name a fact of `block` goes by on the connection page: the name of the editor's row whose keys open it, or, where
 *  the editor draws no row for it (the preset owns it), its keys as the explain walk spells them. */
export function capabilityFactName(block: CapabilityBlockName, leaf: readonly string[]): string {
  const keys = [block, ...leaf];
  const row = rowsUnder(CAPABILITY_ROWS[block]).find(
    (candidate) => candidate.keys.length <= keys.length && candidate.keys.every((key, index) => key === keys[index]),
  );
  return row?.name ?? factRowId(leaf);
}

function isCapabilityBlock(name: string): name is CapabilityBlockName {
  return Object.hasOwn(CAPABILITY_ROWS, name);
}

// Each leaf path under a stored value: an object opens, anything else (a list included) is one leaf.
function leafPaths(value: unknown, at: readonly string[] = []): readonly (readonly string[])[] {
  return isPlainObject(value) ? Object.entries(value).flatMap(([key, child]) => leafPaths(child, [...at, key])) : [at];
}

/** What one stored route entry states, each part named as the editor's rows name it: its model facts, its quirks and
 *  price, its extra request fields and its body fields. */
export function routeEntryFactNames(entry: DeclaredRoute): readonly string[] {
  const facts = Object.entries(entry.capability ?? {}).flatMap(([block, value]) =>
    isCapabilityBlock(block) ? leafPaths(value).map((leaf) => capabilityFactName(block, leaf)) : [],
  );
  const features: EndpointFeatures | undefined = entry.features;
  const quirks = Object.values(ENDPOINT_FEATURE_LEAVES_BY_FIELD)
    .flat()
    .filter((leaf) => valueAt(features, leaf.keys) !== undefined)
    .map((leaf) => leaf.name);
  const body = [...(entry.extras === undefined ? [] : [ROUTE_EXTRAS_FACT_NAME]), ...(entry.transport === undefined ? [] : [ROUTE_BODY_SHAPING_FACT_NAME])];
  return [...new Set([...facts, ...quirks, ...body])];
}

/** A resolve warning as a Purpose line. A stated fact that a dated measurement also states is named as every surface of
 *  the editor names it ({@link capabilityFactName}) and carries its handle; every other warning reads as sent. */
export function purposeWarningNote(block: CapabilityBlockName, warning: ResolvedWarning): PurposeNote {
  if (warning.code !== WARNING_CODE.declaredOverridesMeasured || warning.leaf === undefined) {
    return { text: warning.message };
  }
  return { text: declaredOverridesMeasuredNote(capabilityFactName(block, warning.leaf)), fact: factRowId([block, ...warning.leaf]) };
}

function rowsOf(capability: Capability): readonly CapabilityLeaf[] {
  return rowsUnder(CAPABILITY_ROWS[capability.kind]);
}

/** The capability in the `declared` block's shape, so one key chain reads the fold, the baseline and the override. */
function declaredShapeOf(capability: Capability): RouteDeclared {
  if (capability.kind === "generation") {
    return { generation: capability.generation };
  }
  if (capability.kind === "embedding") {
    return { embedding: capability.embedding };
  }
  return { rerank: capability.rerank };
}

/** One fact a row sits on, reduced to what its provenance reads. */
interface RowFact {
  readonly member: string | undefined;
  readonly winner: LeafAttempt<unknown> | undefined;
  readonly guessed: boolean;
}

/** The facts a row's keys sit on: the fact whose keys open the row's, or every member of a closed set. */
function factsUnder(facts: CapabilityFacts, keys: DeclaredKeys): readonly RowFact[] {
  const [, ...inner] = keys;
  const leaves: readonly { readonly keys: readonly string[]; readonly attempts: readonly LeafAttempt<unknown>[]; readonly member?: string }[] = facts.leaves;
  return leaves
    .filter((leaf) => leaf.keys.length <= inner.length && sameKeys(leaf.keys, inner.slice(0, leaf.keys.length)))
    .map((leaf) => ({ member: leaf.member, winner: winnerOf(leaf), guessed: isGuessed(leaf) }));
}

interface CapabilityProvenance {
  readonly overridden: boolean;
  readonly settableMax: number | undefined;
  /** The preset sets the window and the server states it, so the row offers no Override. */
  readonly setElsewhere: boolean;
  /** The facts under the row whose winner is a guess; empty for an overridden row or one set elsewhere. */
  readonly guessed: readonly RowFact[];
  /** Every fact under the row is a guess, so the row names the guessing source and no member. */
  readonly guessedWhole: boolean;
  /** The derivation that won the row's fact, when one did. */
  readonly derivation: DerivationSource | undefined;
  /** The winning source of the row's fact, in the explain block's words. */
  readonly decidedBy: string;
}

function isDerivation(source: LeafAttempt<unknown>["source"]): source is DerivationSource {
  return Object.hasOwn(DERIVED_SOURCES, source);
}

/** The sources that won the facts under a row, in the explain block's words: one fact's winner, or every distinct
 *  winner across a closed set's members. */
function decidedByOf(facts: readonly RowFact[]): string {
  const sources = [...new Set(facts.flatMap((fact) => (fact.winner === undefined ? [] : [CONNECTION_EXPLAIN_SOURCES[fact.winner.source]])))];
  return sources.length === 0 ? CONNECTION_EXPLAIN_NO_SOURCE : sources.join("; ");
}

/** Which of its states a row is in, read once from the facts and the declaration. A declared value is never a floor
 *  guess, so only a row nobody overrode can read assumed or derived. */
function provenanceOf(leaf: CapabilityLeaf, view: CapabilityWithFacts, declared: RouteDeclared | null): CapabilityProvenance {
  const overridden = valueAt(declared, leaf.keys) !== undefined;
  // An override already stored keeps its Reset, so the row can be cleared back to the preset's home.
  const settableMax =
    sameKeys(leaf.keys, WINDOW_KEYS) && view.capability.kind === "generation" ? settableWindowMax(view.capability.generation.context) : undefined;
  const presetHome = !overridden && settableMax !== undefined;
  const facts = factsUnder(view.facts, leaf.keys);
  const setElsewhere = presetHome && !facts.some((fact) => fact.guessed);
  const stands = !(overridden || presetHome);
  const winner = facts.length === 1 ? facts[0]?.winner : undefined;
  return {
    overridden,
    settableMax,
    setElsewhere,
    guessed: stands ? facts.filter((fact) => fact.guessed) : [],
    guessedWhole: stands && facts.length > 0 && facts.every((fact) => fact.guessed),
    derivation: stands && winner !== undefined && isDerivation(winner.source) ? winner.source : undefined,
    decidedBy: decidedByOf(facts),
  };
}

/** An overridden row restates the undeclared baseline, "not stated" when it lacks the leaf. That baseline is the fold
 *  WITHOUT the declaration, re-synthesized on current evidence (`resolve-task.ts`), so the row must not say "it was":
 *  a model-id change in the same save moves it to a value the row never displayed. When the fold raised the declared
 *  number, the row names both the typed value and the one in effect. */
function overriddenCapabilitySource(leaf: CapabilityLeaf, baseline: Capability, values: { readonly declared: unknown; readonly folded: unknown }): string {
  const prior = valueAt(declaredShapeOf(baseline), leaf.keys);
  const priorText = prior === undefined ? NOT_STATED : formatLeaf(leaf, prior);
  if (typeof values.declared === "number" && typeof values.folded === "number" && values.folded > values.declared) {
    return RAISED_OVERRIDE_SOURCE(formatLeaf(leaf, values.declared), grouped(values.folded), priorText);
  }
  return `your override; without it, the current connection facts fold to ${priorText}`;
}

/** A guessed value, or a set guessed whole, names the source that guessed it; a set guessed in part names the members it guessed, which its value line does not tell from the stated ones. */
function assumedSource(provenance: CapabilityProvenance): string {
  const members = provenance.guessed.flatMap((fact) => (fact.member === undefined ? [] : [fact.member]));
  return factAssumedSource(members.length > 0 && !provenance.guessedWhole ? { members } : { decidedBy: provenance.decidedBy });
}

/** The source of a row nobody overrode: what is derived, set by the preset or guessed says so, and anything else names
 *  the source that won it. */
function unoverriddenSource(provenance: CapabilityProvenance): string {
  if (provenance.derivation !== undefined) {
    return DERIVED_SOURCES[provenance.derivation];
  }
  if (provenance.settableMax !== undefined) {
    const max = grouped(provenance.settableMax);
    return provenance.setElsewhere ? PRESET_WINDOW_SOURCE(max) : PRESET_GUESSED_WINDOW_SOURCE(max);
  }
  return provenance.guessed.length > 0 ? assumedSource(provenance) : provenance.decidedBy;
}

/** The capability read the rows render: the fold, its facts and the fold without the row's declaration. */
export interface CapabilityFactView extends CapabilityWithFacts {
  readonly baseline: Capability;
}

/** One stated leaf's row. */
function statedCapabilityRow(leaf: CapabilityLeaf, value: unknown, view: CapabilityFactView, declared: RouteDeclared | null): FactRow {
  const provenance = provenanceOf(leaf, view, declared);
  const estimated = provenance.guessed.length > 0;
  return {
    keys: leaf.keys,
    name: leaf.name,
    value: estimated ? `${formatLeaf(leaf, value)}${ASSUMED_SUFFIX}` : formatLeaf(leaf, value),
    source: provenance.overridden
      ? `${overriddenCapabilitySource(leaf, view.baseline, { declared: valueAt(declared, leaf.keys), folded: value })}${provenance.settableMax === undefined ? "" : PRESET_REPLACES_OVERRIDE}`
      : unoverriddenSource(provenance),
    overridden: provenance.overridden,
    setElsewhere: provenance.setElsewhere,
    estimated,
    edit: leaf.edit,
    draft: draftOf(leaf.edit, value),
    siblings: siblingsFor(leaf, view.capability),
    ...caveatOf(leaf, view),
  };
}

// The sources that put a silence on a tools block nobody stated it on: the floor every model starts from and the endpoint posture.
const SILENCE_ASSUMING_SOURCES: ReadonlySet<FactSource> = new Set<FactSource>(["kind-floor", "endpoint-posture"]);

/** The line a row draws under its value when its value costs something the value alone does not say. */
function caveatOf(leaf: CapabilityLeaf, view: CapabilityFactView): Pick<FactRow, "caveat"> {
  const caveat = sameKeys(leaf.keys, TOOLS_KEYS) ? toolsCaveat(leaf, view) : undefined;
  const capCaveat = sameKeys(leaf.keys, MAX_TOKENS_KEYS) ? maxOutputCaveat(view) : undefined;
  const text = caveat ?? capCaveat;
  return text === undefined ? {} : { caveat: text };
}

/** A server that goes silent when tools are attached says so, and says whether a source stated it: the endpoint floor adds
 *  the silence to a tools block that did not carry it, so a floor's win is an assumption, not a report. */
function toolsCaveat(leaf: CapabilityLeaf, view: CapabilityFactView): string | undefined {
  const { capability } = view;
  if (capability.kind !== "generation" || capability.generation.tools?.silencesProse !== true) {
    return undefined;
  }
  const winner = factsUnder(view.facts, leaf.keys)[0]?.winner;
  const stated = winner !== undefined && winner.outcome !== "estimated" && !SILENCE_ASSUMING_SOURCES.has(winner.source);
  return CONNECTION_TOOLS_SILENCE_NOTES[stated ? "stated" : "assumed"];
}

/** A reply cap the resolver only guessed says the size a turn would run at, and a model list that was read and had no row for
 *  the model says so. */
function maxOutputCaveat(view: CapabilityFactView): string | undefined {
  const { capability, facts } = view;
  if (capability.kind !== "generation" || facts.kind !== "generation") {
    return undefined;
  }
  const fact = leafAt(facts.leaves, ["output", "maxTokens"]);
  const missed = winnerOf(fact)?.source === "kind-floor" && fact?.attempts.some((attempt) => attempt.outcome === "catalog-miss") === true;
  const notes = [
    isGuessed(fact) ? connectionExplainGuessedOutput(tokens(capability.generation.output.maxTokens.max)) : undefined,
    missed ? CONNECTION_EXPLAIN_CATALOG_MISS : undefined,
  ].filter((note): note is string => note !== undefined);
  return notes.length === 0 ? undefined : notes.join(" ");
}

function siblingsFor(leaf: CapabilityLeaf, capability: Capability): FactRow["siblings"] {
  if (!sameKeys(leaf.keys, MAX_TOKENS_KEYS)) {
    return [];
  }
  const min = valueAt(declaredShapeOf(capability), MAX_TOKENS_MIN_KEYS);
  return min === undefined ? [] : [{ keys: MAX_TOKENS_MIN_KEYS, value: min }];
}

/**
 * "What this server accepts" — the same row grammar as the quirks, over the FOLDED capability.
 *
 * `view.baseline` is the same synthesis computed WITHOUT the row's `declared` (`connection.capabilities` always returns
 * it), so every overridden row restates the value it replaced, exactly as the quirks do. A declarable leaf the fold leaves
 * unstated renders as {@link NOT_STATED}.
 *
 * `explanation` is the resolver's own record for the task the page explains: a row reads its source from the facts there,
 * so the row and the explain block name one winner. A caller that reads a row's value and never its source passes
 * `undefined`, and the rows read the view's own facts.
 */
export function capabilityFactRows(
  view: CapabilityFactView,
  declared: RouteDeclared | null,
  explanation: CapabilityExplanation | undefined,
): readonly FactRow[] {
  return factRowsOf(view, declared, explanation, (leaf) => !isTurnsLeaf(leaf));
}

/** The turn rules a connection states: the rows {@link capabilityFactRows} leaves out, which the turns section renders.
 *  A rule only a shipped row stated for this model reads as the floor's guess and opens its editor with that statement. */
export function turnsFactRows(view: CapabilityFactView, declared: RouteDeclared | null, explanation: CapabilityExplanation | undefined): readonly FactRow[] {
  return factRowsOf(view, declared, explanation, isTurnsLeaf);
}

function isTurnsLeaf(leaf: CapabilityLeaf): boolean {
  return sameKeys(leaf.keys.slice(0, TURNS_KEYS.length), TURNS_KEYS);
}

function factRowsOf(
  view: CapabilityFactView,
  declared: RouteDeclared | null,
  explanation: CapabilityExplanation | undefined,
  offers: (leaf: CapabilityLeaf) => boolean,
): readonly FactRow[] {
  const read: CapabilityFactView = explanation?.facts.kind === view.facts.kind ? { ...view, facts: explanation.facts } : view;
  const folded = declaredShapeOf(view.capability);
  const rows: FactRow[] = [];
  for (const leaf of rowsOf(view.capability).filter(offers)) {
    // A declared `null` (tool calls: no) folds to an absent leaf; the row still states the override.
    const value = valueAt(declared, leaf.keys) === null ? null : valueAt(folded, leaf.keys);
    if (value === undefined) {
      if (leaf.unset !== undefined) {
        rows.push(unsetRow(leaf.keys, leaf, leaf.unset, UNSTATED_SOURCE));
      }
      continue;
    }
    rows.push(suggestedTurnRow(statedCapabilityRow(leaf, value, read, declared), leaf, read));
  }
  return rows;
}

/** A turn rule on a server the user declares that only a shipped row stated: the row's own value is the floor's guess, so
 *  the shipped statement is named and seeds the editor, and only the user's save makes it theirs. */
function suggestedTurnRow(row: FactRow, leaf: CapabilityLeaf, view: CapabilityFactView): FactRow {
  const cell = ESTIMABLE_TURNS.find((candidate) => candidate === leaf.keys.at(-1));
  const winner = factsUnder(view.facts, leaf.keys)[0]?.winner;
  if (row.overridden || cell === undefined || view.facts.kind !== "generation" || winner === undefined || isTurnSuggestion(winner.source)) {
    return row;
  }
  const suggestion = turnSuggestionOf(view.facts.leaves, cell);
  if (suggestion === undefined) {
    return row;
  }
  return { ...row, draft: draftOf(leaf.edit, suggestion.value), source: `${row.source} ${turnSuggestedSource(formatLeaf(leaf, suggestion.value))}` };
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
export function imageInputSwitch(view: CapabilityFactView, declared: RouteDeclared | null): ImageInputSwitch | undefined {
  const { capability, baseline } = view;
  if (capability.kind !== "generation") {
    return;
  }
  const row = capabilityFactRows(view, declared, undefined).find((candidate) => sameKeys(candidate.keys, INPUT_KEYS));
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
export function withImageInput(declared: RouteDeclared | null, answer: ImageInputSwitch, on: boolean): RouteDeclared {
  const others = answer.input.filter((modality) => modality !== "image");
  return withDeclaredOverride(declared, answer.row, on ? [...others, "image"] : others);
}

/** The two limits the history fit and the reply cap run against, keyed by their fact row. */
const LIMIT_KINDS = ["window", "output"] as const;
type LimitKind = (typeof LIMIT_KINDS)[number];
const LIMIT_KEYS: Readonly<Record<LimitKind, DeclaredKeys>> = { window: WINDOW_KEYS, output: MAX_TOKENS_KEYS };

/** One limit whose value is a floor guess, with the fact row an override of it writes through. */
export interface GuessedLimit {
  readonly kind: LimitKind;
  readonly row: FactRow;
  /** The model's trained maximum, on the window where the server's list states one: how far a declared window can go. */
  readonly trained?: number | undefined;
}

/** The limits the add dialog asks for, written through the same rows the Advanced tier overrides: none unless the
 *  context window is a floor guess, then the window and, when it is a guess too, the max output. Most servers state no
 *  output cap, so a guessed max output alone is left to the preset's own hint and door. A window the preset sets
 *  (`setElsewhere`) is never a guess. */
export function guessedLimits(view: CapabilityFactView, declared: RouteDeclared | null): readonly GuessedLimit[] {
  const rows = capabilityFactRows(view, declared, undefined);
  const trained = view.capability.kind === "generation" ? view.capability.generation.context.trained : undefined;
  const guessed = LIMIT_KINDS.flatMap((kind): GuessedLimit[] => {
    const row = rows.find((candidate) => sameKeys(candidate.keys, LIMIT_KEYS[kind]));
    if (row?.estimated !== true) {
      return [];
    }
    return [kind === "window" && trained !== undefined ? { kind, row, trained } : { kind, row }];
  });
  return guessed.some((limit) => limit.kind === "window") ? guessed : [];
}
