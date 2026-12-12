// The capability read helpers: the one spelling of every question a consumer asks a descriptor. A `capability.<axis>?.`
// read re-spelled outside this file is a second home, and every consumer must read identical facts.
//
// `requireGenerationRead` is the one projection of a capability and its facts into a `GenerationRead`. It throws a
// plain `Error` on another kind, because contracts sits below `@orb/inference` and cannot throw its `ProviderError`:
// a server read that already narrowed the kind calls it, and a miss is a program error. The turn path reads through
// `generationReadOf` in `packages/inference/src/contract/resolved.ts`, which refuses with a `ProviderError` of kind
// `invalid` first, so the turn's error mapping sees it, and then calls this projection.

import { MESSAGE_ROLES } from "@orb/kit/message-role";
import { windowReplyCeiling } from "@orb/kit/tokens";
import { z } from "zod";
import type { EvidenceTier } from "../evidence.ts";
import { EVIDENCE_TIERS } from "../evidence.ts";
import type { EndpointFeatures } from "../features.ts";
import type { Modality } from "../modalities.ts";
import type { PromptCacheSettings } from "../prompt-cache.ts";
import { effectivePromptCache } from "../prompt-cache.ts";
import type { StructuredShape } from "../structured-shape.ts";
import type { CapabilityRequirement, Task } from "../tasks.ts";
import type { Wire } from "../wires.ts";
import { WIRE_DEFS } from "../wires.ts";
import type { Capability } from "./capability.ts";
import type { EmbeddingCapability } from "./embedding.ts";
import type { AttemptCite, CapabilityWithFacts, FactSource, GenerationLeaves, LeafAttempt, LeafFact } from "./facts.ts";
import { generationLeavesOf, isGuessed, leafAt, SOURCE_ROLES, winnerOf } from "./facts.ts";
import type {
  EstimableTurn,
  GenerationCapability,
  ReasoningOffMode,
  ReasoningReplayMode,
  RoleHandling,
  SamplerStage,
  SystemRowPlacement,
  TurnsCapability,
  UserRoleHandling,
} from "./generation.ts";
import {
  CACHE_MIN_FLOOR,
  REASONING_OFF_DEFAULT,
  REASONING_REPLAY_FLOOR,
  ROLE_HANDLING,
  TERMINAL_SAMPLER_STAGES,
  TURNS_FLOOR,
  USER_ROLE_HANDLING,
} from "./generation.ts";
import { sameKeys } from "./granularity.ts";

/** The GENERATION half of a kind-discriminated `Capability`, or a throw: a chat-shaped read (the preset panel,
 *  the rpg lite gate) over a row that resolved an embedding/rerank model is a program error, not a user one. */
function requireGenerationCapability(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`expected a generation capability, got ${capability.kind}`);
  }
  return capability.generation;
}

function accepts(capability: GenerationCapability, modality: Modality): boolean {
  return capability.input.includes(modality);
}

/** The least window a preset's Max context sets on a route that sends it: the smallest default any Ollama release
 *  runs, so a typo cannot shrink the server's window to nothing. A native row's `num_ctx` never goes below it. */
export const SETTABLE_WINDOW_FLOOR = 2048;

/** Where a token limit on a connection comes from: the server or catalog stated it, the user declared it, or no tier
 *  stated it and the kind floor's guess stands. */
export const LIMIT_SOURCES = ["reported", "override", "guessed"] as const;
export type LimitSource = (typeof LIMIT_SOURCES)[number];

/** A generation capability beside its leaf facts: what a reader of a limit's source or a turn cell's guess asks. */
export interface GenerationRead {
  readonly generation: GenerationCapability;
  readonly leaves: GenerationLeaves;
}

/** The GENERATION half of a capability and its facts, or a throw, as {@link requireGenerationCapability}. */
export function requireGenerationRead(view: CapabilityWithFacts): GenerationRead {
  return { generation: requireGenerationCapability(view.capability), leaves: generationLeavesOf(view.facts) };
}

const WINDOW_KEYS = ["context", "window"] as const;
const MAX_TOKENS_KEYS = ["output", "maxTokens"] as const;

/** Where a limit's value came from: a guessed winner, the user's declaration, or a stated source. */
function limitSourceOf(fact: { readonly attempts: readonly LeafAttempt<unknown>[] } | undefined): LimitSource {
  const winner = winnerOf(fact);
  if (winner?.outcome === "estimated") {
    return "guessed";
  }
  return winner === undefined ? "reported" : LIMIT_SOURCE_OF_FACT[winner.source];
}

// A limit the user declared overrides; every other stated source reports it.
const LIMIT_SOURCE_OF_FACT = {
  declared: "override",
  measured: "reported",
  advertised: "reported",
  curated: "reported",
  "sibling-route": "reported",
  "kind-floor": "reported",
  "endpoint-posture": "reported",
  "server-tool-choice": "reported",
  "trained-window": "reported",
  "served-window": "reported",
  route: "reported",
  "served-dtype": "reported",
  "input-limit": "reported",
  "rerank-min-window": "reported",
  "preset-window": "reported",
} as const satisfies Readonly<Record<FactSource, Exclude<LimitSource, "guessed">>>;

/** The source of the model's max output. Only a stated source is a limit the model holds; a guess stops nothing. */
export function outputLimitSource(leaves: GenerationLeaves): LimitSource {
  return limitSourceOf(leafAt(leaves, MAX_TOKENS_KEYS));
}

/** The source of the model's context window. A route that sends the window runs the trained maximum the server stated,
 *  so its ceiling is reported whatever the window itself was folded from. */
export function contextLimitSource({ generation, leaves }: GenerationRead): LimitSource {
  return settableWindowMax(generation.context) === undefined ? limitSourceOf(leafAt(leaves, WINDOW_KEYS)) : "reported";
}

/** The most a preset can set the window to: the trained maximum, on a route that sends the window with each request.
 *  `undefined` ⇒ the window is not the preset's to set, and the preset can only lower the fit. */
export function settableWindowMax(context: GenerationCapability["context"]): number | undefined {
  return context.sendsWindow === true ? context.trained : undefined;
}

/** Is the window itself a guess? Unlike {@link contextLimitSource}, a route that sends the window still answers yes:
 *  it runs whatever it sends, but nobody stated that number. The buddy refusal and the preview's unknown-window flag
 *  read this, because both ask whether anyone stated the window. A preset's window is a stated attempt. */
export function isWindowGuessed(read: GenerationRead): boolean {
  return isGuessed(leafAt(read.leaves, WINDOW_KEYS));
}

/** The source whose attempt won the window, or `null` when the read recorded none. After {@link windowForPreset} a
 *  preset's number is the `preset-window` attempt, so a surface that names the window's source names the preset. */
export function windowSourceOf(read: GenerationRead): FactSource | null {
  return winnerOf(leafAt(read.leaves, WINDOW_KEYS))?.source ?? null;
}

/** Does a request's max output cover the model's thinking as well as its reply on this route? False on a model that
 *  cannot reason, and where the route's SDK adds a thinking budget beside the reply's cap (the folded
 *  `thinkingBudgetAddsToCap` feature), which only a budget-mode model on such a route sends (an adaptive or effort-mode
 *  model's cap covers both). */
export function maxOutputCoversThinking(capability: GenerationCapability, features: { readonly thinkingBudgetAddsToCap: boolean }): boolean {
  const { enabled, mode } = capability.reasoning;
  return enabled && !(mode === "budget" && features.thinkingBudgetAddsToCap);
}

/** The max output a request is held under, or `undefined` when nothing the model stated holds it. A guessed cap never
 *  stops a preset's own number: a server that really stops sooner says so itself. A window the model or the user
 *  stated is a limit, though, so beside a guessed cap it still holds the reply to what leaves the prompt room
 *  ({@link windowReplyCeiling}). A guessed window holds nothing either. The funnel and the history fit both read this,
 *  so the reply sent and the reply reserved stay one value. */
export function outputCeilingOf(read: GenerationRead): number | undefined {
  if (outputLimitSource(read.leaves) !== "guessed") {
    return read.generation.output.maxTokens.max;
  }
  return contextLimitSource(read) === "guessed" ? undefined : windowReplyCeiling(read.generation.context.window);
}

/** The most input a request may carry on this model: the stated input cap, never above the total context the same
 *  capability states, or `undefined` when no tier stated one. The history fit, the buddy substrate and the preset
 *  hint read this; `context.window` alone is the total and is not input room. */
export function maxInputTokensOf(capability: GenerationCapability): number | undefined {
  const { maxInputTokens, window } = capability.context;
  return maxInputTokens === undefined ? undefined : Math.min(maxInputTokens, window);
}

/** The window a turn sends and budgets. On a route whose window the request sets, the preset's Max context tokens, at
 *  least {@link SETTABLE_WINDOW_FLOOR} and at most the model's trained maximum, and stated rather than estimated; it
 *  beats a declared window, because it is the per-chat choice of what that route sends. On a route whose window is a
 *  guess, the preset's Max context tokens is the window, because the user's number outranks a guess. Anywhere else, or
 *  with no preset window, the resolved one stands. A stated input cap rides along; {@link maxInputTokensOf} bounds it
 *  by the window the turn actually runs. The window the preset sets is a `preset-window` attempt on the window's fact,
 *  so every reader of the window's source sees the preset's number as stated. */
export function windowForPreset(read: GenerationRead, maxContextTokens: number | undefined): GenerationRead {
  if (maxContextTokens === undefined) {
    return read;
  }
  const { generation } = read;
  const settableMax = settableWindowMax(generation.context);
  if (settableMax !== undefined) {
    // The input cap rides the window it belongs to: a preset lowering the total may not leave a larger input cap
    // behind, and `maxInputTokensOf` bounds it again wherever the room is read.
    return presetWindowed(read, Math.min(Math.max(maxContextTokens, SETTABLE_WINDOW_FLOOR), settableMax));
  }
  return contextLimitSource(read) === "guessed" ? presetWindowed(read, maxContextTokens) : read;
}

type WindowFact = Extract<LeafFact<"generation">, { readonly keys: typeof WINDOW_KEYS }>;

function isWindowFact(leaf: LeafFact<"generation">): leaf is WindowFact {
  return sameKeys(leaf.keys, WINDOW_KEYS);
}

/** The read with the preset's window in effect: the value, and a winning `preset-window` attempt in a step after every
 *  step the record took. */
function presetWindowed({ generation, leaves }: GenerationRead, window: number): GenerationRead {
  const step = Math.max(0, ...leaves.flatMap((leaf) => leaf.attempts.map((prior) => prior.step + 1)));
  const source = "preset-window";
  const preset: LeafAttempt<number> = { source, role: SOURCE_ROLES[source], step, outcome: "stated", won: true, value: window };
  const windowed = (fact: WindowFact): WindowFact => ({
    keys: fact.keys,
    outcome: "stated",
    value: window,
    attempts: [...fact.attempts.map((prior) => ({ ...prior, won: false })), preset],
  });
  return {
    generation: { ...generation, context: { ...generation.context, window } },
    leaves: leaves.map((leaf) => (isWindowFact(leaf) ? windowed(leaf) : leaf)),
  };
}

/** Does the floor raise the window a route sends above what the turn asked for? Only a route that sends the window can:
 *  with a trained maximum stated, the preset's Max context tokens (or the window when it is blank) is raised to
 *  {@link SETTABLE_WINDOW_FLOOR}; with none stated, the window the turn budgets is. The Ollama native send floors
 *  `num_ctx` the same way (`nativeWindow`). */
export function windowFloorRaises(read: GenerationRead, maxContextTokens: number | undefined): boolean {
  const { sendsWindow, window } = read.generation.context;
  if (sendsWindow !== true) {
    return false;
  }
  const asked =
    settableWindowMax(read.generation.context) === undefined ? windowForPreset(read, maxContextTokens).generation.context.window : (maxContextTokens ?? window);
  return asked < SETTABLE_WINDOW_FLOOR;
}

export function acceptsImageInput(capability: GenerationCapability): boolean {
  return accepts(capability, "image");
}

/** Accepts an init/reference image on the image-GENERATION call — distinct from `acceptsImageInput`. */
export function acceptsImageEdit(capability: GenerationCapability): boolean {
  return capability.image?.edit === true;
}

/** CAN this wire answer with prose AND tool calls in ONE completion? (`tools.silencesProse`, inverted;
 *  `false` when the model carries no `tools` axis at all.) */
export function coEmitsProseWithTools(capability: GenerationCapability): boolean {
  return capability.tools !== undefined && capability.tools.silencesProse !== true;
}

/** MAY a request force SOME tool call (`required`)? `tools.requiredChoice`, absent ⇒ true: the refusal is a
 *  documented per-model or per-server fact, never the default. The wire downgrades a refused form to `auto`. */
export function acceptsRequiredToolChoice(capability: GenerationCapability): boolean {
  return capability.tools?.requiredChoice !== false;
}

/** MAY a request force ONE NAMED tool? `tools.namedChoice`, absent ⇒ true. The forced-tool structured vehicle names
 *  its tool, so it reads this too. */
export function acceptsNamedToolChoice(capability: GenerationCapability): boolean {
  return capability.tools?.namedChoice !== false;
}

/** MAY a request tell the model to call NO tool (`none`)? `tools.noneChoice`, absent ⇒ true. The structured plan
 *  withdraws the offered tools where it cannot. */
export function acceptsNoneToolChoice(capability: GenerationCapability): boolean {
  return capability.tools?.noneChoice !== false;
}

/** Does a request's `parallel_tool_calls: false` reach the model? `tools.parallelControl`, absent ⇒ true. */
export function honoursParallelControl(capability: GenerationCapability): boolean {
  return capability.tools?.parallelControl !== false;
}

/** Whether a `turns` cell holds the floor's guess because no evidence tier stated it. */
export function isTurnEstimated(leaves: GenerationLeaves, cell: EstimableTurn): boolean {
  return isGuessed(leafAt(leaves, ["turns", cell]));
}

/** Which tiers state a turn cell as a SUGGESTION on a row whose server is declared (`declaresTurns`): a curated row, or the
 *  listing of another route, describes a vendor's own API, and a proxy may handle that model's turns differently, so such a
 *  statement pre-fills the editor and never applies. A dated probe was measured against the route it is matched to, and the
 *  server's own advertisement and the user's declaration speak for it, so those apply. Total over the ladder. */
const TIER_SUGGESTS_TURNS: Readonly<Record<EvidenceTier, boolean>> = {
  declared: false,
  measured: false,
  advertised: false,
  curated: true,
  "sibling-route": true,
  "kind-floor": false,
};

/** Whether `source` is a tier whose turn statements only suggest on a server the user declares. */
export function isTurnSuggestion(source: FactSource): boolean {
  return EVIDENCE_TIERS.some((tier) => tier === source && TIER_SUGGESTS_TURNS[tier]);
}

/** The value a suggesting tier states for a `turns` cell, whichever tier won the fact: the highest such tier's attempt. */
export function turnSuggestionOf(leaves: GenerationLeaves, cell: EstimableTurn): { readonly value: unknown; readonly cite?: AttemptCite } | undefined {
  const attempt = leafAt(leaves, ["turns", cell])?.attempts.findLast(
    (candidate) => candidate.outcome === "stated" && isTurnSuggestion(candidate.source) && candidate.value !== undefined,
  );
  if (attempt === undefined) {
    return undefined;
  }
  return attempt.cite === undefined ? { value: attempt.value } : { value: attempt.value, cite: attempt.cite };
}

/** Whether the route takes app-authored prefix markers: a model that caches by explicit blocks and states how a marker is
 *  spelled. It gates the marker arm of the cache plan and the default a connection with no stored setting runs. */
export function takesPrefixMarkers(turns: GenerationCapability["turns"]): boolean {
  return turns?.explicitPromptCache === true && turns.promptCacheFormat !== undefined;
}

/** The prompt-cache settings a connection runs on a route whose model folded to `capability`: its stored settings, else
 *  the route's default. A route runs markers by default only where it takes them, so a default setup never asks for what
 *  the route cannot place. The turn, the editor and its changed-count badge all read the default here. */
export function connectionPromptCache(stored: PromptCacheSettings | null, capability: Capability | null): PromptCacheSettings {
  return capability?.kind === "generation" ? generationPromptCache(stored, capability.generation) : effectivePromptCache(stored);
}

/** {@link connectionPromptCache} for a route known to fold to a generation model. */
export function generationPromptCache(stored: PromptCacheSettings | null, generation: GenerationCapability): PromptCacheSettings {
  const { turns } = generation;
  return effectivePromptCache(stored, turns?.promptCacheDefaultEnabled ?? takesPrefixMarkers(turns), turns?.fixedCacheTtl);
}

/** MAY this wire carry `system` rows INSIDE the delivered history? Absent `turns` ⇒ floor ⇒ false. */
export function acceptsHistorySystemRows(capability: GenerationCapability): boolean {
  return capability.turns?.historySystemRows === true;
}

/** MAY this wire continue a DELIVERED trailing-assistant row? The CAPABILITY half only — the assembler
 *  ANDs it with "no tools ride this turn", the transport with "the array actually ends on an assistant row".
 *  An estimated cell (no tier measured it) does not block the user's continue: the server is the judge. */
export function acceptsAssistantPrefill({ generation, leaves }: GenerationRead): boolean {
  return generation.turns?.assistantPrefill === true || isTurnEstimated(leaves, "assistantPrefill");
}

/** What may ride back when the carry knob replays this model's own prior thinking. Absent ⇒ the fail-closed `none`,
 *  so an unmeasured wire is never handed a signed block it might reject. */
export function reasoningReplayOf(capability: GenerationCapability): ReasoningReplayMode {
  return capability.reasoning.replay ?? REASONING_REPLAY_FLOOR;
}

/** How this model turns reasoning off (`reasoning.offMode`). Absent ⇒ {@link REASONING_OFF_DEFAULT}. */
export function reasoningOffModeOf(capability: GenerationCapability): ReasoningOffMode {
  return capability.reasoning.offMode ?? REASONING_OFF_DEFAULT;
}

/** Is a replayed thinking block valid only while everything before it is unchanged (`reasoning.prefixBound`)?
 *  Absent ⇒ false: the model accepts an edited prefix. */
export function bindsThinkingToPrefix(capability: GenerationCapability): boolean {
  return capability.reasoning.prefixBound === true;
}

/** Can a prefix edit before a carried thinking block NOT fail the turn on this route (`reasoning.prefixEditSafe`)?
 *  Absent ⇒ false: the route may send a stale block the API refuses. */
export function survivesPrefixEdit(capability: GenerationCapability): boolean {
  return capability.reasoning.prefixEditSafe === true;
}

/** MAY a mid-conversation system row carry `clearAt: "next_user_message"` on this wire (`turns.clearAt`)? */
export function acceptsTurnScopedSystem(capability: GenerationCapability): boolean {
  return capability.turns?.clearAt === true;
}

export function acceptsMidConversationSystem(capability: GenerationCapability): boolean {
  return capability.turns?.midConversationSystem === true;
}

/** The turn cells a model runs under: its own, or {@link TURNS_FLOOR}'s fail-closed cells when nothing describes it. */
export function turnsOf(capability: GenerationCapability): TurnsCapability {
  return capability.turns ?? TURNS_FLOOR;
}

function roleHandlingFloorOf(capability: GenerationCapability): RoleHandling {
  return turnsOf(capability).roleHandlingFloor;
}

/** Is `level` stricter than `than`? The tuple order of {@link ROLE_HANDLING} is the strictness order. */
export function isStricterRoleHandling(level: RoleHandling, than: RoleHandling): boolean {
  return ROLE_HANDLING.indexOf(level) > ROLE_HANDLING.indexOf(than);
}

/** The level a turn runs: the stricter of the model floor and the preset knob. An unset knob runs the floor. */
export function clampRoleHandling(floor: RoleHandling, knob: RoleHandling | undefined): RoleHandling {
  return knob !== undefined && isStricterRoleHandling(knob, floor) ? knob : floor;
}

/** What a turn's message handling runs on for this model and the preset's knob. A STATED floor clamps the knob
 *  (stricter only) and the stated system-row cells gate delivery. An ESTIMATED floor (no tier measured this
 *  model) clamps nothing: the knob runs as chosen, an unset knob still runs the fail-closed floor, and the
 *  level alone decides where a system row may sit. The returned floor is what the assembler clamps against. */
export function turnsLevelFor(
  { generation, leaves }: GenerationRead,
  knob: RoleHandling | undefined,
): { readonly roleHandlingFloor: RoleHandling; readonly midConversationSystem: boolean; readonly historySystemRows: boolean } {
  const floor = roleHandlingFloorOf(generation);
  return {
    roleHandlingFloor: isTurnEstimated(leaves, "roleHandlingFloor") ? (knob ?? floor) : floor,
    midConversationSystem: acceptsMidConversationSystem(generation) || isTurnEstimated(leaves, "midConversationSystem"),
    historySystemRows: acceptsHistorySystemRows(generation) || isTurnEstimated(leaves, "historySystemRows"),
  };
}

/** The separator a merging level joins adjacent same-role text with, where a route takes one string per message. */
export const ROLE_MERGE_SEPARATOR = "\n\n";

/** Several rows' text as one string: the join every string-only spelling of a merged same-role run uses. */
export function joinRoleText(texts: readonly string[]): string {
  return texts.join(ROLE_MERGE_SEPARATOR);
}

/** Why a system row reaches the wire as user text. `level`: the level folds every system row. `slot`: under
 *  `slotted` the row sits outside the slot between the user's side and an assistant row. `tail`: the row ends the
 *  history and the model takes no system row there. `mid-array`: the row sits inside the history and the model takes
 *  none there. */
export const SYSTEM_ROW_FOLDS = ["level", "slot", "tail", "mid-array"] as const;
export type SystemRowFold = (typeof SYSTEM_ROW_FOLDS)[number];

/** A row's role as the fold rule reads its neighbours. A tool result is on the user's side of a turn. */
const NEIGHBOUR_ROLES = [...MESSAGE_ROLES, "tool"] as const;
type NeighbourRole = (typeof NEIGHBOUR_ROLES)[number];

function onUserSide(role: NeighbourRole | undefined): boolean {
  return role === "user" || role === "tool";
}

// Why a system row inside the history folds, or null when it stays a system row. `before` and `after` are the roles
// of the nearest rows on each side that reach the wire as non-system rows.
function midHistorySystemFold(
  placement: SystemRowPlacement,
  before: NeighbourRole | undefined,
  after: NeighbourRole | undefined,
  historySystemRows: boolean,
): SystemRowFold | null {
  if (placement === "fold") {
    return "level";
  }
  if (placement === "slot" && !(onUserSide(before) && after === "assistant")) {
    return "slot";
  }
  return historySystemRows ? null : "mid-array";
}

// Why the system run that ends the history folds, or null when it stays. `cued` is true when the caller puts a user
// row ahead of the run, which puts a run that follows an assistant row back in its slot.
function trailingSystemFold(
  placement: SystemRowPlacement,
  midConversationSystem: boolean,
  lastRole: NeighbourRole | undefined,
  cued: boolean,
): SystemRowFold | null {
  if (placement === "fold") {
    return "level";
  }
  if (!midConversationSystem) {
    return "tail";
  }
  return placement === "slot" && !onUserSide(lastRole) && !cued ? "slot" : null;
}

/** A history row as the system-row rule reads it. A row that is not `live` reaches the wire as nothing, so it is no
 *  neighbour and never folds. */
export interface FoldRow {
  readonly role: NeighbourRole;
  readonly live: boolean;
}

/** The facts of the turn the system-row rule reads. `cued`: the caller puts a user row ahead of a system run that
 *  ends the history. */
export interface SystemRowFacts {
  readonly placement: SystemRowPlacement;
  readonly midConversationSystem: boolean;
  readonly historySystemRows: boolean;
  readonly cued: boolean;
}

/** Why each row of `rows` reaches the wire as user text, index-aligned, or null where it does not: every live system
 *  row inside the history and every one in the run that ends it. The one home of the rule: SHAPE and the inference
 *  role-floor step both read it. Every verdict reads the input rows, so a fold never becomes the neighbour that makes
 *  the next row legal. */
export function systemRowFolds(rows: readonly FoldRow[], facts: SystemRowFacts): readonly (SystemRowFold | null)[] {
  const delivered = (row: FoldRow | undefined): boolean => row?.live === true && row.role !== "system";
  const lastDelivered = rows.findLastIndex(delivered);
  return rows.map((row, index) => {
    if (row.role !== "system" || !row.live) {
      return null;
    }
    if (index > lastDelivered) {
      return trailingSystemFold(facts.placement, facts.midConversationSystem, rows[lastDelivered]?.role, facts.cued);
    }
    const before = rows.slice(0, index).findLast(delivered)?.role;
    const after = rows.slice(index + 1).find(delivered)?.role;
    return midHistorySystemFold(facts.placement, before, after, facts.historySystemRows);
  });
}

/** A history row as the same-role rule reads it. `joins` is false for a row that keeps its own message: a tool
 *  exchange, a row with reasoning, options or a wire hint of its own, or one the caller keeps apart. */
export interface RunRow {
  readonly role: NeighbourRole;
  readonly joins: boolean;
}

/** The input indices of each turn `rows` makes: adjacent rows of one role whose `joins` holds share a turn, and a
 *  tool row never shares one. The one home of the adjacency rule: SHAPE joins the system runs it delivers, and the
 *  inference role-floor step makes each other run one message of parts. */
export function sameRoleRuns(rows: readonly RunRow[]): readonly (readonly number[])[] {
  const runs: number[][] = [];
  rows.forEach((row, index) => {
    const open = runs.at(-1);
    const head = open === undefined ? undefined : rows[open[0] ?? -1];
    if (open !== undefined && head !== undefined && head.role === row.role && head.joins && row.joins && row.role !== "tool") {
      open.push(index);
      return;
    }
    runs.push([index]);
  });
  return runs;
}

/** A speaker's line with the name inlined ahead of the text. A merging level carries names this way, because a name
 *  field would keep two speakers' adjacent rows apart and send the same-role pair the floor forbids. */
export function inlineSpeaker(name: string, text: string): string {
  return `${name}: ${text}`;
}

/** The level a turn runs on this model under the preset's knob: {@link clampRoleHandling} over the floor
 *  {@link turnsLevelFor} hands back. The one home of the composition: SHAPE clamps the same floor the chat pipeline
 *  reads through {@link turnsLevelFor}, and the cache plan and the inference floor step read this. */
export function roleLevelFor(read: GenerationRead, knob: RoleHandling | undefined): RoleHandling {
  return clampRoleHandling(turnsLevelFor(read, knob).roleHandlingFloor, knob);
}

/** The preset-knob levels a model with this floor can actually run: the user levels at or above it. */
export function userRoleHandlingOptions(floor: RoleHandling): readonly UserRoleHandling[] {
  return USER_ROLE_HANDLING.filter((level) => !isStricterRoleHandling(floor, level));
}

export function cacheMinTokensOf(capability: GenerationCapability): number {
  return capability.turns?.cacheMinTokens ?? CACHE_MIN_FLOOR;
}

export function canEmbedImages(capability: EmbeddingCapability): boolean {
  return capability.input.includes("image");
}

/** May this resolved capability produce IMAGE vectors at all? `null` (the task has no connection bound), a
 *  non-embedding kind, or an embedder that does not take an `image` input all answer `false`, which is not an error: it
 *  is the signal to fall back to the captioned text in the `embed` space. `embed` and `imageEmbed` are one model or
 *  `imageEmbed` falls to the caption, so the indexer's write arm and search's read arm cannot disagree about which space
 *  an owner's pictures live in. */
export function servesImageVectors(capability: Capability | null): boolean {
  return capability !== null && capability.kind === "embedding" && canEmbedImages(capability.embedding);
}

/** The served precision a `(model[@dtype])` space tag folds in (`embedSpaceOf`) — the ONE place a resolved
 *  connection's capability is asked for its dtype axis, so every vector reader derives the identical tag.
 *  A non-embedding capability cannot reach a vector task's space, so it folds to "no dtype axis" rather than
 *  guessing a suffix. */
export function embedDtypeOf(capability: Capability): string | undefined {
  return capability.kind === "embedding" ? capability.embedding.dtype : undefined;
}

/** The width of the vectors a resolved connection writes — the owner's space width, taken from the bound
 *  embedder rather than fixed by the deployment. `undefined` for a non-embedding capability, which has no space. */
export function embedDimsOf(capability: Capability): number | undefined {
  return capability.kind === "embedding" ? capability.embedding.dims : undefined;
}

/** Every clause a requirement verdict can name as unmet, in `axis:member` spelling: a modality the model does not take
 *  or make, a tool surface, a structured carrier, a model of the wrong kind, the rerank path a plain-POST wire needs, or a
 *  route the server's list does not serve the model on. */
const REQUIREMENT_CLAUSES = [
  "input:text",
  "input:image",
  "input:video",
  "input:audio",
  "input:file",
  "input:vector",
  "output:text",
  "output:image",
  "output:video",
  "output:audio",
  "output:file",
  "output:vector",
  "tools",
  "structured",
  "kind:generation",
  "features.rerankPath",
  "features.rerankRequest",
  "features.listGated",
] as const satisfies readonly (
  | `${"input" | "output"}:${Modality}`
  | "tools"
  | "structured"
  | "kind:generation"
  | `features.${"rerankPath" | "rerankRequest" | "listGated"}`
)[];
export type RequirementClause = (typeof REQUIREMENT_CLAUSES)[number];
export const requirementClauseSchema = z.enum(REQUIREMENT_CLAUSES) satisfies z.ZodType<RequirementClause>;

/** The requirement verdict — `{ ok: false, missing }` names each unmet clause so the picker can say "captioning needs
 *  image input" instead of failing at the wire. Never throws. */
export type RequirementVerdict = { readonly ok: true } | { readonly ok: false; readonly missing: readonly RequirementClause[] };
export const requirementVerdictSchema = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({ ok: z.literal(false), missing: z.array(requirementClauseSchema).readonly() }),
]) satisfies z.ZodType<RequirementVerdict>;

/** A requirement clause a wire adds beyond the capability. */
export type WireRequirementClause = Extract<RequirementClause, "features.rerankPath" | "features.rerankRequest">;

/**
 * The clauses a wire requires of a task beyond the capability: rerank on a wire whose rerank is a plain POST
 * (`rerankNeedsPath` in {@link WIRE_DEFS}) needs the row's stated path and the body its server takes.
 *
 * @remarks No server's body is guessed for another, so a row that states neither reads `requirement-unmet`; every built-in
 * row that states a path states its body. The resolver's verdict and the connection editor's notes both read this.
 */
export function wireRequirementGaps(
  task: Task,
  wire: Wire,
  features: Pick<Partial<EndpointFeatures>, "rerankPath" | "rerankRequest">,
): readonly WireRequirementClause[] {
  if (task !== "rerank" || !WIRE_DEFS[wire].rerankNeedsPath) {
    return [];
  }
  return [
    ...(features.rerankPath === undefined ? (["features.rerankPath"] as const) : []),
    ...(features.rerankRequest === undefined ? (["features.rerankRequest"] as const) : []),
  ];
}

/** Every clause a verdict on `requires` can name as missing, in the verdict's own spelling: what a reader matches a
 *  verdict's `missing`, or a resolve's unmet list, against to tell which requirement failed. */
export function requirementClauses(requires: CapabilityRequirement): readonly RequirementClause[] {
  return [
    ...(requires.input ?? []).map((modality): RequirementClause => `input:${modality}`),
    ...(requires.output ?? []).map((modality): RequirementClause => `output:${modality}`),
    ...(requires.tools === true ? (["tools"] as const) : []),
    ...(requires.structured === undefined ? [] : (["structured"] as const)),
    ...(wantsGeneration(requires) ? (["kind:generation"] as const) : []),
  ];
}

export function requirementMet(capability: Capability, requires: CapabilityRequirement | undefined): RequirementVerdict {
  if (requires === undefined) {
    return { ok: true };
  }
  const missing = missingClauses(capability, requires);
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
}

function missingClauses(capability: Capability, requires: CapabilityRequirement): readonly RequirementClause[] {
  switch (capability.kind) {
    case "generation":
      return missingForGeneration(capability.generation, requires);
    case "embedding":
      return missingForVectors(capability.embedding, requires);
    case "rerank":
      return missingForVectors(capability.rerank, requires);
    default:
      return capability satisfies never;
  }
}

function missingModalities(have: readonly Modality[], want: readonly Modality[] | undefined, side: "input" | "output"): RequirementClause[] {
  return (want ?? []).filter((modality) => !have.includes(modality)).map((modality): RequirementClause => `${side}:${modality}`);
}

/** The clauses only a generation model can satisfy; a vector/rerank model asked for one is the wrong KIND. */
function wantsGeneration(requires: CapabilityRequirement): boolean {
  return requires.output !== undefined || requires.tools === true || requires.structured !== undefined;
}

/** Whether the route states any carrier the task would accept. Absent on either side is "nothing stated", never a
 *  silent pass: a task that needs a schema is not satisfied by a route that states none. */
function structuredOffered(stated: readonly StructuredShape[] | undefined, wanted: readonly StructuredShape[]): boolean {
  return stated !== undefined && wanted.some((shape) => stated.includes(shape));
}

function missingForGeneration(cap: GenerationCapability, requires: CapabilityRequirement): RequirementClause[] {
  const missing = [...missingModalities(cap.input, requires.input, "input"), ...missingModalities(cap.output.modalities, requires.output, "output")];
  if (requires.tools === true && cap.tools === undefined) {
    missing.push("tools");
  }
  if (requires.structured !== undefined && !structuredOffered(cap.output.structured, requires.structured)) {
    missing.push("structured");
  }
  return missing;
}

// An embedding and a rerank model state their input alike, and neither can generate.
function missingForVectors(cap: { readonly input: readonly Modality[] }, requires: CapabilityRequirement): RequirementClause[] {
  const missing = missingModalities(cap.input, requires.input, "input");
  if (wantsGeneration(requires)) {
    missing.push("kind:generation");
  }
  return missing;
}

/** The order a server runs for a preset's `samplerOrder` (D295): the preset's stages this server orders, in
 *  the preset's order, then the server's other stages in its own default order, so a preset written against
 *  another server never switches a sampler off. A stage that picks the token ({@link TERMINAL_SAMPLER_STAGES}) runs
 *  last wherever the preset put it. The funnel sends it and the editor shows it. */
export function completeSamplerOrder(wanted: readonly SamplerStage[] | undefined, orderable: readonly SamplerStage[]): readonly SamplerStage[] {
  const movable = orderable.filter((stage) => !TERMINAL_SAMPLER_STAGES.includes(stage));
  const kept = (wanted ?? []).filter((stage) => movable.includes(stage));
  return [...kept, ...movable.filter((stage) => !kept.includes(stage)), ...orderable.filter((stage) => TERMINAL_SAMPLER_STAGES.includes(stage))];
}
