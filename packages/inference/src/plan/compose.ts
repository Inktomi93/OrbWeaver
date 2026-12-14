// `compose` chooses one turn's axes together. Each planner proposes its candidate spellings as if it were alone; this
// file enumerates every combination, drops each one a conflict row matches, and keeps the first legal one in the fixed
// priority order of `COMPOSE_AXES`.
//
// A fallback is legal only where a row that names its axis among the axes that may give way matches the same
// combination with that axis put back to its demanded candidate, so every fallback names the row that required it, and
// a row that lets nothing give way refuses the turn naming its axes.
//
// The rows are data; a new axis, route fact or row id fails `tsc` until the tables name it. A row holds on a route fact
// read from the route's folded features or the model's capability, never on the wire, so two servers on one wire each
// get their own.
//
// The search is brute force: the product is a few dozen combinations, and an order-free search keeps the outcome from
// depending on which planner ran first.

import type { LanguageModelV4ToolChoice } from "@ai-sdk/provider";
import type {
  AxisRefusalCode,
  AxisTraits,
  CachePolicy,
  CachePolicyContext,
  CacheTrait,
  ChatApi,
  ComposeAxis,
  ConflictRowId,
  GenerationCapability,
  ReasoningTrait,
  SamplingTrait,
  StructuredTrait,
  StructuredVehicle,
  ToolTrait,
  TurnTrait,
  UncomposableTurn,
  WarningCode,
  WireSchemaViolation,
} from "@orb/contracts/inference";
import { COMPOSE_AXES, CONFLICT_ROW_IDS, SAMPLER_KNOBS, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import { everyRow } from "@orb/kit/guards";
import type { ScrubbedText, ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import type { FlooredHistory } from "#src/contract/role-floor.ts";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import type { ChatTool, ReplayCensus, TranscriptChatRequest } from "../contract/chat.ts";
import { replayCensusOf } from "../contract/chat.ts";
import type { ChatPosture } from "../contract/chat-posture.ts";
import { postureOfRequest, postureOfTask } from "../contract/chat-posture.ts";
import type {
  AxisReport,
  Candidates,
  ChosenAxes,
  Collision,
  ComposedTurn,
  ComposeRefusal,
  ConflictRow,
  ConflictRowBody,
  Fallback,
  FallbackWarningCode,
  PlannedChatBody,
  PresetAxesReport,
  Proposal,
  ReasoningOption,
  RouteFact,
  ToolsOption,
  ToolsProposal,
  TurnOption,
} from "../contract/compose.ts";
import { ENABLE_THINKING_KWARG } from "../contract/compose.ts";
import { ProviderError, SCHEMA_REJECTED_DETAIL } from "../contract/errors.ts";
import type { ResolvedCachePolicy } from "../contract/resolve.ts";
import type { Resolved } from "../contract/resolved.ts";
import { generationReadOf } from "../contract/resolved.ts";
import type { SamplingPlan } from "../contract/sampling.ts";
import type { StructuredFit, StructuredPlan, StructuredRefusal } from "../contract/structured.ts";
import { nativeFormatOf, STRUCTURED_VEHICLE_ROWS } from "../contract/structured.ts";
import { resolveCachePolicy } from "./cache.ts";
import { planReasoning } from "./reasoning.ts";
import { resolveChat } from "./request.ts";
import type { SameRoleCarriage } from "./role-floor.ts";
import { flooredRowsOf, roleFloorTurnOf } from "./role-floor.ts";
import { knobRides, planSampling } from "./sampling.ts";
import { planStructuredFor } from "./structured.ts";
import { structuredTargetOf } from "./target.ts";
import { carriesParallelOff, isForced, planTools } from "./tools.ts";
import { planItemReplay, planTurns, userDecidesTemplateKwarg } from "./turns.ts";
import { describeWireSchemaViolation } from "./wire-limits.ts";

// The trait subsets the conflict rows hold on, each answered per trait so a new trait fails `tsc` until it is placed.
// `thinks`: the model may think under it. `anthropicThinks`: the Messages API thinks only when a turn asks it to, so an
// unsent thinking block is no thinking there.
const REASONING_TRAIT_ROWS = everyRow<{ readonly trait: ReasoningTrait; readonly thinks: boolean; readonly anthropicThinks: boolean }, "trait">()([
  { trait: "unsent", thinks: true, anthropicThinks: false },
  { trait: "off", thinks: false, anthropicThinks: false },
  { trait: "on", thinks: true, anthropicThinks: true },
  { trait: "manual-budget", thinks: true, anthropicThinks: true },
]);
// `caller`: the turn carries the caller's own tools.
const TOOL_TRAIT_ROWS = everyRow<{ readonly trait: ToolTrait; readonly caller: boolean }, "trait">()([
  { trait: "absent", caller: false },
  { trait: "offered", caller: true },
  { trait: "required", caller: true },
  { trait: "forced", caller: true },
]);
// `prefill`: the trailing row rides as a prefill the route's server continues, under a stamp the route sends or as a
// plain row the server continues as it is; the route's `prefillWithTools` fact decides whether tools may ride beside it.
const TURN_TRAIT_ROWS = everyRow<{ readonly trait: TurnTrait; readonly prefill: boolean }, "trait">()([
  { trait: "closed", prefill: false },
  { trait: "continue-final-message", prefill: true },
  { trait: "prefix-flag", prefill: true },
  { trait: "native-prefill", prefill: false },
  { trait: "server-continued-row", prefill: true },
  { trait: "plain-trailing-row", prefill: false },
  { trait: "continue-uncarried", prefill: false },
]);
const THINKING_RUNS: readonly ReasoningTrait[] = REASONING_TRAIT_ROWS.filter((row) => row.thinks).map((row) => row.trait);
const ANTHROPIC_THINKING: readonly ReasoningTrait[] = REASONING_TRAIT_ROWS.filter((row) => row.anthropicThinks).map((row) => row.trait);
const CALLER_TOOLS: readonly ToolTrait[] = TOOL_TRAIT_ROWS.filter((row) => row.caller).map((row) => row.trait);
const PREFILLED: readonly TurnTrait[] = TURN_TRAIT_ROWS.filter((row) => row.prefill).map((row) => row.trait);
// A native prefill on the Messages wire, or a prefill a chat route forwards: a model whose own API refuses a format
// beside a prefill refuses it under either.
const FORMAT_REFUSING_TURNS: readonly TurnTrait[] = ["native-prefill", ...PREFILLED];
const MANUAL_THINKING_REFUSES_FORCE = "manual extended thinking refuses a forced tool choice (the Messages API's tool-use docs)";

// The fact the stamp-beside-tools row holds on, read by the row and by `prefillFitFor` alike.
function refusesPrefillWithTools(connection: Pick<Resolved, "features">): boolean {
  return connection.features.prefillWithTools === "refused";
}

// What a route fact reads.
interface RouteContext {
  readonly connection: Resolved;
  readonly generation: GenerationCapability | undefined;
}

// Each route fact a row may hold on. A mapped table, so a new fact fails `tsc` until it is answered here.
const ROUTE_FACT_HOLDS: { readonly [F in RouteFact]: (route: RouteContext) => boolean } = {
  "any-route": () => true,
  // The measured vLLM interlock. A mandatory model is never told off, and a thinking switch the user's own body
  // decides stays theirs, so neither collides.
  "prefill-suppresses-thinking": ({ connection, generation }) =>
    connection.features.prefillSuppressesThinking && generation?.reasoning.mandatory !== true && !userDecidesTemplateKwarg(connection, ENABLE_THINKING_KWARG),
  "requires-reasoning-off": ({ generation }) => generation?.tools?.requiresReasoningOff === true,
  "tools-uncarried": ({ connection }) => !structuredTargetOf(connection).toolsSupported,
  "prefill-refused-with-tools": ({ connection }) => refusesPrefillWithTools(connection),
  "forced-tool-refused-by-manual-thinking": ({ connection }) => connection.features.forcedToolRefusedByManualThinking,
  "forced-tool-needs-reasoning-off": ({ connection, generation }) =>
    connection.features.forcedToolNeedsReasoningOff || generation?.tools?.forcedNeedsReasoningOff === true,
  "native-format-refused-by-prefill": ({ connection, generation }) =>
    connection.features.nativeFormatRefusedByPrefill || generation?.turns?.formatRefusedWithPrefill === true,
  "prefill-refused-while-thinking": ({ connection }) => connection.features.prefillRefusedWhileThinking,
  "forced-choice-refused-beside-native-format": ({ generation }) => generation?.tools?.forcedChoiceWithNativeFormat === false,
};

// The conflict table. One entry per row id, so a new id fails `tsc` until it is written here.
const CONFLICT_TABLE: { readonly [Id in ConflictRowId]: ConflictRowBody } = {
  "prefill-stamp-with-tools": {
    fact: "prefill-refused-with-tools",
    when: { turns: PREFILLED, reasoning: null, structured: null, tools: CALLER_TOOLS, sampling: null, cache: null },
    yields: ["turns"],
    warning: WARNING_CODE.prefillSuppressedByTools,
    reason: '"continue this row" and "stop and emit a call" cannot end one turn; the row rides unstamped and the tools win',
  },
  "prefill-suppresses-thinking": {
    fact: "prefill-suppresses-thinking",
    when: { turns: ["continue-final-message"], reasoning: THINKING_RUNS, structured: null, tools: null, sampling: null, cache: null },
    yields: ["reasoning"],
    warning: WARNING_CODE.reasoningDroppedForPrefill,
    reason: "a content prefill with thinking on yields an empty reply on this server, so thinking is off for this turn",
  },
  "manual-thinking-forced-choice": {
    fact: "forced-tool-refused-by-manual-thinking",
    when: { turns: null, reasoning: ["manual-budget"], structured: null, tools: ["forced"], sampling: null, cache: null },
    yields: ["tools"],
    warning: WARNING_CODE.toolChoiceDowngraded,
    reason: `${MANUAL_THINKING_REFUSES_FORCE}; the tools ride under "auto"`,
  },
  "manual-thinking-forced-carrier": {
    fact: "forced-tool-refused-by-manual-thinking",
    when: { turns: null, reasoning: ["manual-budget"], structured: ["forced-tool"], tools: null, sampling: null, cache: null },
    yields: ["structured"],
    warning: WARNING_CODE.toolChoiceDowngraded,
    reason: `${MANUAL_THINKING_REFUSES_FORCE}; the payload rides an offered tool`,
  },
  "thinking-forced-choice": {
    fact: "forced-tool-needs-reasoning-off",
    when: { turns: null, reasoning: THINKING_RUNS, structured: null, tools: ["forced"], sampling: null, cache: null },
    yields: ["tools"],
    warning: WARNING_CODE.toolChoiceDowngraded,
    reason: 'this route holds a forced tool choice only on a turn that does not reason; the tools ride under "auto"',
  },
  "thinking-forced-carrier": {
    fact: "forced-tool-needs-reasoning-off",
    when: { turns: null, reasoning: THINKING_RUNS, structured: ["forced-tool"], tools: null, sampling: null, cache: null },
    yields: ["structured"],
    warning: WARNING_CODE.toolChoiceDowngraded,
    reason: "this route holds a forced tool choice only on a turn that does not reason; the payload rides another carrier",
  },
  "prefill-native-format": {
    fact: "native-format-refused-by-prefill",
    when: { turns: FORMAT_REFUSING_TURNS, reasoning: null, structured: ["native"], tools: ["absent"], sampling: null, cache: null },
    yields: ["structured"],
    warning: WARNING_CODE.sdkCompatibility,
    reason: "a prefill is refused beside a native JSON output format; the payload rides a tool",
    cause: "assistant-prefill",
  },
  "prefill-native-format-with-tools": {
    fact: "native-format-refused-by-prefill",
    when: { turns: FORMAT_REFUSING_TURNS, reasoning: null, structured: ["native"], tools: CALLER_TOOLS, sampling: null, cache: null },
    yields: ["structured"],
    warning: WARNING_CODE.sdkCompatibility,
    reason: "a prefill is refused beside a native JSON output format; the payload rides a tool",
    cause: "tools-with-prefill",
  },
  // Only a model that takes a prefill reaches `native-prefill` (the turns planner refuses the rest), and every such
  // model refuses one while thinking is on: "On earlier models, you can't prefill the assistant response while
  // thinking is on" (https://platform.claude.com/docs/en/build-with-claude/thinking, "Response prefill and forced
  // tool use"). A model that cannot turn thinking off has no fallback, so the turn refuses.
  "prefill-with-thinking": {
    fact: "prefill-refused-while-thinking",
    when: { turns: ["native-prefill"], reasoning: ANTHROPIC_THINKING, structured: null, tools: null, sampling: null, cache: null },
    yields: ["reasoning"],
    warning: WARNING_CODE.reasoningDroppedForPrefill,
    reason: "this model refuses an assistant prefill while thinking is on, so thinking is off for this turn",
  },
  "reasoning-forbids-tools": {
    fact: "requires-reasoning-off",
    when: { turns: null, reasoning: THINKING_RUNS, structured: null, tools: CALLER_TOOLS, sampling: null, cache: null },
    yields: [],
    reason: "tool calls on this API route require reasoning off",
    cause: "tools-with-reasoning",
  },
  "reasoning-forbids-tool-carriers": {
    fact: "requires-reasoning-off",
    when: { turns: null, reasoning: THINKING_RUNS, structured: ["forced-tool", "offered-tool"], tools: null, sampling: null, cache: null },
    yields: ["structured"],
    warning: WARNING_CODE.sdkCompatibility,
    reason: "a tool carrier on this API route requires reasoning off; the payload rides the native format",
    cause: "tools-with-reasoning",
  },
  // One rule for every wire: an offered set a route cannot carry goes without its tools and the turn says so, while a
  // forced choice or terminal declarations cannot do without them and the turn is refused.
  "tools-uncarried-offered": {
    fact: "tools-uncarried",
    when: { turns: null, reasoning: null, structured: null, tools: ["offered"], sampling: null, cache: null },
    yields: ["tools"],
    warning: WARNING_CODE.sdkUnsupportedTool,
    reason: "this model's selected API route does not support function tools; the turn goes without them",
  },
  "tools-uncarried-required": {
    fact: "tools-uncarried",
    when: { turns: null, reasoning: null, structured: null, tools: ["required", "forced"], sampling: null, cache: null },
    yields: [],
    reason: "this model's selected API route does not support tool calls, and this turn cannot go without its tools",
    cause: "tools-unsupported",
  },
  // A route that cannot continue a trailing assistant row offers the continuation as the demanded candidate and the plain
  // row as its fallback, so the loss is a visible fallback and a route that does continue it can win the selector.
  "continue-uncarried": {
    fact: "any-route",
    when: { turns: ["continue-uncarried"], reasoning: null, structured: null, tools: null, sampling: null, cache: null },
    yields: ["turns"],
    warning: WARNING_CODE.prefillContinuationLost,
    reason: "this route cannot continue a trailing assistant row, so it rides as a plain message and the model answers it fresh",
  },
  "forced-choice-beside-native-format": {
    fact: "forced-choice-refused-beside-native-format",
    when: { turns: null, reasoning: null, structured: ["native"], tools: ["forced"], sampling: null, cache: null },
    yields: ["tools"],
    warning: WARNING_CODE.toolChoiceDowngraded,
    reason: 'this route refuses a forced tool choice beside a native response format; the tools ride under "auto"',
  },
};

export const CONFLICT_ROWS: readonly ConflictRow[] = CONFLICT_ROW_IDS.map((id): ConflictRow => ({ id, ...CONFLICT_TABLE[id] }));

export function rowsFor(route: RouteContext): readonly ConflictRow[] {
  return CONFLICT_ROWS.filter((row) => ROUTE_FACT_HOLDS[row.fact](route));
}

// ── the search ─────────────────────────────────────────────────────────────────────────────────────────────────

// One candidate index per axis.
type AxisIndices = { readonly [A in ComposeAxis]: number };

// A combination's traits, or the structured violations that kept it from materializing.
type Materialized = { readonly ok: true; readonly traits: AxisTraits } | { readonly ok: false; readonly violations: readonly WireSchemaViolation[] };

// What the search walks: how many candidates each axis offers (index 0 is the demanded one), how a combination
// materializes, and the rows that hold on the route.
interface Search {
  readonly sizes: { readonly [A in ComposeAxis]: number };
  readonly materialize: (indices: AxisIndices) => Materialized;
  readonly rows: readonly ConflictRow[];
}

type Choice =
  | { readonly ok: true; readonly indices: AxisIndices; readonly traits: AxisTraits; readonly fallbacks: readonly Fallback[] }
  | {
      readonly ok: false;
      readonly collisions: readonly Collision[];
      /** The demanded combination's structured violations, where it did not materialize. */
      readonly violations: readonly WireSchemaViolation[];
    };

function axisMatches(row: ConflictRow, traits: AxisTraits, axis: ComposeAxis): boolean {
  const listed: readonly string[] | null = row.when[axis];
  return listed === null || listed.includes(traits[axis]);
}

export function rowMatches(row: ConflictRow, traits: AxisTraits): boolean {
  return COMPOSE_AXES.every((axis) => axisMatches(row, traits, axis));
}

type YieldingRow = Extract<ConflictRow, { readonly warning: FallbackWarningCode }>;

function isYielding(row: ConflictRow): row is YieldingRow {
  return row.warning !== undefined;
}

function rowAxes(row: ConflictRow): readonly ComposeAxis[] {
  return COMPOSE_AXES.filter((axis) => row.when[axis] !== null);
}

const DEMANDED: AxisIndices = { turns: 0, reasoning: 0, structured: 0, tools: 0, sampling: 0, cache: 0 };

// Every combination, in the lexicographic order of `COMPOSE_AXES`: the first legal one keeps the earliest axes at
// their most preferred candidates, which is the priority list, and candidate order breaks every tie.
function* combinations(sizes: Search["sizes"]): Generator<AxisIndices> {
  const walk = function* (depth: number, prefix: Partial<Record<ComposeAxis, number>>): Generator<AxisIndices> {
    const axis = COMPOSE_AXES[depth];
    if (axis === undefined) {
      yield { ...DEMANDED, ...prefix };
      return;
    }
    for (let index = 0; index < sizes[axis]; index += 1) {
      yield* walk(depth + 1, { ...prefix, [axis]: index });
    }
  };
  yield* walk(0, {});
}

// The first legal combination in priority order: it materializes, no row matches it, and every fallback in it is
// justified by a row that names its axis among those that may give way. Otherwise the collisions of the demanded
// combination, which name the axes, or its structured violations.
function chooseCombination(search: Search): Choice {
  const memo = new Map<string, Materialized>();
  const materialize = (indices: AxisIndices): Materialized => {
    // An internal memo key over the index tuple; it never leaves this function.
    const key = COMPOSE_AXES.map((axis) => indices[axis]).join(",");
    const found = memo.get(key);
    if (found !== undefined) {
      return found;
    }
    const made = search.materialize(indices);
    memo.set(key, made);
    return made;
  };
  // The row that justifies `axis` giving way in this combination, and what the axis would have been.
  const justification = (indices: AxisIndices, axis: ComposeAxis): { readonly row: YieldingRow; readonly asked: AxisTraits } | undefined => {
    const asked = materialize({ ...indices, [axis]: 0 });
    if (!asked.ok) {
      return;
    }
    const row = search.rows.filter(isYielding).find((candidate) => candidate.yields.some((yielded) => yielded === axis) && rowMatches(candidate, asked.traits));
    return row === undefined ? undefined : { row, asked: asked.traits };
  };
  for (const indices of combinations(search.sizes)) {
    const made = materialize(indices);
    if (!made.ok || search.rows.some((row) => rowMatches(row, made.traits))) {
      continue;
    }
    const fallbacks: Fallback[] = [];
    const justified = COMPOSE_AXES.every((axis) => {
      if (indices[axis] === 0) {
        return true;
      }
      const found = justification(indices, axis);
      if (found !== undefined) {
        fallbacks.push({ axis, row: found.row.id, warning: found.row.warning, demanded: found.asked[axis], chosen: made.traits[axis] });
      }
      return found !== undefined;
    });
    if (justified) {
      return { ok: true, indices, traits: made.traits, fallbacks };
    }
  }
  const demanded = materialize(DEMANDED);
  if (!demanded.ok) {
    return { ok: false, collisions: [], violations: demanded.violations };
  }
  const collisions = search.rows
    .filter((row) => rowMatches(row, demanded.traits))
    .map((row): Collision => ({ row: row.id, axes: rowAxes(row), reason: row.reason }));
  return { ok: false, collisions, violations: [] };
}

// ── the planners ───────────────────────────────────────────────────────────────────────────────────────────────

/** What one turn asks of the route. */
export interface ComposeAsk {
  readonly params: UserIntent;
  readonly posture: ChatPosture;
  readonly terminalToolsAttached?: boolean | undefined;
  readonly formats?: readonly ResponseFormat[] | undefined;
  /** The vehicles the caller withholds from every candidate (`withheld` on {@link TranscriptChatRequest}). */
  readonly withheld?: readonly StructuredVehicle[] | undefined;
  readonly tools?: readonly ChatTool[] | undefined;
  readonly toolChoice?: LanguageModelV4ToolChoice | undefined;
  /** The delivered array ends on an assistant row that is not a tool exchange. */
  readonly endsOnAssistant: boolean;
  /** The provider-owned items the delivered history carries (`replayCensusOf`). */
  readonly replayItems: ReplayCensus;
  readonly prefillReasoning?: string | undefined;
  /** The turn's resolved cache policy (`plan/cache.ts`). The backend resolves it before compose because its own
   *  prompt layout reads it (the openai-compat split system block), and that layout decides `endsOnAssistant`. */
  readonly cache: ResolvedCachePolicy;
  /** The route `auto` would carry this pinned turn on with nothing given up, from the route selector: a turn the
   *  pinned route gives something up on ({@link givenUpOf}) names it. */
  readonly routeOffer?: ChatApi | undefined;
  /** What the role-floor step changed in the history the backend lays out ({@link roleFloorTurnOf}). */
  readonly roleFloor?: readonly ScrubbedWarning[] | undefined;
}

/** The ask a transcript turn makes: every field read off the request, beside the end its prompt layout found and the
 *  cache policy its backend resolved. Every transcript backend's planner builds its ask here, so the route selector and
 *  the runner of each read the same one. The layout reads the history {@link floorHistoryOf} hands back, and the ask
 *  carries what that step changed. */
export function composeAskOf(req: TranscriptChatRequest, plan: { readonly endsOnAssistant: boolean }, cache: ResolvedCachePolicy): ComposeAsk {
  return {
    routeOffer: req.routeOffer,
    params: req.params,
    posture: postureOfRequest(req.posture),
    terminalToolsAttached: req.terminalToolsAttached,
    formats: req.responseFormat === undefined ? undefined : [req.responseFormat],
    withheld: req.withheld,
    tools: req.tools,
    toolChoice: req.toolChoice,
    endsOnAssistant: plan.endsOnAssistant,
    replayItems: replayCensusOf(req.history),
    prefillReasoning: req.prefillReasoning,
    cache,
    roleFloor: flooredRowsOf(req).warnings,
  };
}

/** The history a transcript backend lays out: the request's own, made legal for the route's role floor
 *  ({@link roleFloorTurnOf}) on a wire whose same-role carriage the backend states. Every backend that composes reads
 *  its history here and its ask from {@link composeAskOf}, so the body it sends and the warning the turn reports come
 *  from one step. */
export function floorHistoryOf(req: TranscriptChatRequest, carriage: SameRoleCarriage): FlooredHistory {
  return roleFloorTurnOf(req, carriage).history;
}

// The carriers a structured candidate rules out.
interface StructuredPermission {
  readonly withheld: readonly StructuredVehicle[];
}

// What a structured candidate permits, the demanded one first and the fallbacks in preference order; the trait a row
// reads is the materialized carrier.
const PERMISSION_TRAITS = ["every-carrier", "no-forced-tool", "no-native", "no-native-or-forced-tool", "no-tool-carrier"] as const satisfies readonly [
  "every-carrier",
  ...string[],
];
type PermissionTrait = (typeof PERMISSION_TRAITS)[number];
const [EVERY_CARRIER, ...FALLBACK_PERMISSIONS] = PERMISSION_TRAITS;

const PERMISSIONS: { readonly [T in PermissionTrait]: readonly StructuredVehicle[] } = {
  "every-carrier": [],
  "no-forced-tool": ["forced-tool"],
  "no-native": ["response-format"],
  "no-native-or-forced-tool": ["response-format", "forced-tool"],
  "no-tool-carrier": ["forced-tool", "offered-tool"],
};

// What each axis's planner proposes on api `A`. `plannersFor` is mapped over `ComposeAxis`, so a new axis fails `tsc`
// until it has a planner and an entry here.
interface AxisProposals<A extends ChatApi> {
  /** A planner that can refuse a turn outright: a route whose model takes no prefill. */
  readonly turns: Proposal<TurnOption, TurnTrait>;
  /** A planner that can refuse a turn outright: a route whose reasoning channel its api's body has no field for. */
  readonly reasoning: Proposal<ReasoningOption<A>, ReasoningTrait>;
  readonly structured: Candidates<StructuredPermission, PermissionTrait>;
  /** A planner that can refuse a turn outright: a forced choice with no tool to force. */
  readonly tools: ToolsProposal;
  readonly sampling: Candidates<SamplingPlan, SamplingTrait>;
  readonly cache: Candidates<CachePolicy, CacheTrait>;
}

interface PlannerContext<A extends ChatApi> {
  readonly api: A;
  readonly connection: Resolved;
  readonly generation: GenerationCapability;
  readonly ask: ComposeAsk;
  readonly knobs: ReturnType<typeof resolveChat>;
}

function single<O, T>(option: O, trait: T, warnings: Candidates<O, T>[0]["warnings"] = []): Candidates<O, T> {
  return [{ tag: "demanded", option, trait, warnings }];
}

function plannersFor<Api extends ChatApi>(): { readonly [A in ComposeAxis]: (context: PlannerContext<Api>) => AxisProposals<Api>[A] } {
  return {
    turns: ({ connection, ask }): Proposal<TurnOption, TurnTrait> =>
      planTurns(connection, { endsOnAssistant: ask.endsOnAssistant, prefillReasoning: ask.prefillReasoning }),
    reasoning: ({ api, connection, generation, ask, knobs }): Proposal<ReasoningOption<Api>, ReasoningTrait> =>
      planReasoning(api, connection, generation, {
        params: ask.params,
        posture: ask.posture,
        terminalToolsAttached: ask.terminalToolsAttached === true,
        knobs,
      }),
    // A turn with a payload may give up a carrier another axis rules out; the planner materializes each permission
    // per combination, because which carrier a payload takes depends on the tools it rides beside.
    structured: ({ ask }): Candidates<StructuredPermission, PermissionTrait> => {
      const caller = ask.withheld ?? [];
      const withheld = (trait: PermissionTrait): readonly StructuredVehicle[] => [...new Set([...caller, ...PERMISSIONS[trait]])];
      const demanded = single<StructuredPermission, PermissionTrait>({ withheld: withheld(EVERY_CARRIER) }, EVERY_CARRIER);
      if ((ask.formats ?? []).length === 0) {
        return demanded;
      }
      return [...demanded, ...FALLBACK_PERMISSIONS.map((trait) => ({ tag: "fallback" as const, option: { withheld: withheld(trait) }, trait, warnings: [] }))];
    },
    tools: ({ connection, ask }): ToolsProposal =>
      planTools(connection, {
        tools: ask.tools,
        toolChoice: ask.toolChoice,
        terminal: ask.terminalToolsAttached,
        params: ask.params,
      }),
    sampling: ({ connection, knobs }): Candidates<SamplingPlan, SamplingTrait> => planSampling(connection, knobs.sampling),
    cache: ({ ask }): Candidates<CachePolicy, CacheTrait> => single<CachePolicy, CacheTrait>(ask.cache.plan, ask.cache.plan.prefix.action, ask.cache.warnings),
  };
}

// The carrier the materialized plan's payload rides.
function structuredTraitOf(plan: StructuredPlan): StructuredTrait {
  return plan.responseFormat === undefined ? "none" : STRUCTURED_VEHICLE_ROWS[plan.responseFormat.vehicle].trait;
}

// The caller's tools as the materialized plan carries them: absent where none ride (none asked, or the tools planner
// withheld them), forced where the plan kept a forcing choice, required where the tools are terminal declarations.
function toolTraitOf(option: ToolsOption, plan: StructuredPlan): ToolTrait {
  if ((option.tools ?? []).length === 0 || plan.tools === undefined) {
    return "absent";
  }
  if (isForced(plan.toolChoice)) {
    return "forced";
  }
  return option.terminal ? "required" : "offered";
}

type ProposalCandidates<P> = P extends { readonly ok: false } ? never : P extends { readonly ok: true; readonly candidates: infer C } ? C : P;
type Lists<Api extends ChatApi> = { readonly [A in ComposeAxis]: ProposalCandidates<AxisProposals<Api>[A]> };

function refusedBy(axis: ComposeAxis, reasons: readonly string[]): ComposeRefusal {
  return { ok: false, refused: [{ axis, reasons }], collisions: [], violations: [] };
}

function causesOf(collisions: readonly Collision[], mode: StructuredPlan["mode"]): readonly WireSchemaViolation[] {
  return collisions.flatMap((collision) => {
    const cause = CONFLICT_TABLE[collision.row].cause;
    return cause === undefined ? [] : [{ kind: "no-vehicle", mode, cause } as const];
  });
}

/** Compose one turn on `api`: every planner's candidates, the conflict rows that hold on the route, and the first
 *  legal combination in priority order, or the refusal that names what collided. */
export function composeTurn<A extends ChatApi>(
  api: A,
  connection: Resolved,
  generation: GenerationCapability,
  ask: ComposeAsk,
): ComposedTurn<A> | ComposeRefusal {
  const knobs = resolveChat(ask.params, { generation, leaves: generationReadOf(connection).leaves }, { posture: ask.posture, route: connection });
  const context: PlannerContext<A> = { api, connection, generation, ask, knobs };
  const planners = plannersFor<A>();
  const turns = planners.turns(context);
  const reasoning = planners.reasoning(context);
  const structured = planners.structured(context);
  const tools = planners.tools(context);
  const sampling = planners.sampling(context);
  const cache = planners.cache(context);
  if (!turns.ok) {
    return refusedBy("turns", turns.reasons);
  }
  if (!reasoning.ok) {
    return refusedBy("reasoning", reasoning.reasons);
  }
  if (!tools.ok) {
    return refusedBy("tools", tools.reasons);
  }
  const lists: Lists<A> = { turns: turns.candidates, reasoning: reasoning.candidates, structured, tools: tools.candidates, sampling, cache };
  const plans = new Map<string, StructuredPlan | StructuredRefusal>();
  const planFor = (indices: AxisIndices): StructuredPlan | StructuredRefusal => {
    const key = `${indices.tools},${indices.structured}`;
    const found = plans.get(key);
    if (found !== undefined) {
      return found;
    }
    const toolsOption = at(lists.tools, indices.tools).option;
    const planned = planStructuredFor(connection, {
      formats: ask.formats,
      tools: toolsOption.tools,
      toolChoice: toolsOption.choice,
      withheld: at(lists.structured, indices.structured).option.withheld,
    });
    plans.set(key, planned);
    return planned;
  };
  const choice = chooseCombination({
    sizes: sizesOf(lists),
    rows: rowsFor({ connection, generation }),
    materialize: (indices) => {
      const planned = planFor(indices);
      if (!planned.ok) {
        return { ok: false, violations: planned.violations };
      }
      return {
        ok: true,
        traits: {
          turns: at(lists.turns, indices.turns).trait,
          reasoning: at(lists.reasoning, indices.reasoning).trait,
          structured: structuredTraitOf(planned),
          tools: toolTraitOf(at(lists.tools, indices.tools).option, planned),
          sampling: at(lists.sampling, indices.sampling).trait,
          cache: at(lists.cache, indices.cache).trait,
        },
      };
    },
  });
  if (!choice.ok) {
    const mode = planFor(DEMANDED);
    const target = mode.ok ? mode.mode : connection.features.structuredMode;
    return { ok: false, refused: [], collisions: choice.collisions, violations: [...choice.violations, ...causesOf(choice.collisions, target)] };
  }
  const { indices: picked, traits, fallbacks } = choice;
  const plan = planFor(picked);
  if (!plan.ok) {
    return {
      ok: false,
      refused: [{ axis: "structured", reasons: plan.violations.map(describeWireSchemaViolation) }],
      collisions: [],
      violations: plan.violations,
    };
  }
  const chosenTurn = at(lists.turns, picked.turns);
  const chosenReasoning = at(lists.reasoning, picked.reasoning);
  const chosenCache = at(lists.cache, picked.cache);
  const chosenTools = at(lists.tools, picked.tools);
  // A tool vehicle's payload rides one call, and that need rides exactly where a user's own ask for one call would.
  const parallelOff = chosenTools.option.parallelOff || (plan.parallelToolCalls === false && carriesParallelOff(connection));
  const itemReplay = planItemReplay(connection, ask.replayItems, chosenReasoning.option.resolved.enabled);
  const chosen: ChosenAxes = {
    turns: { tag: chosenTurn.tag, trait: traits.turns },
    reasoning: { tag: chosenReasoning.tag, trait: traits.reasoning },
    structured: { tag: at(lists.structured, picked.structured).tag, trait: traits.structured },
    tools: { tag: chosenTools.tag, trait: traits.tools },
    sampling: { tag: at(lists.sampling, picked.sampling).tag, trait: traits.sampling },
    cache: { tag: chosenCache.tag, trait: traits.cache },
  };
  const turn: ComposedTurn<A> = {
    ok: true,
    knobs,
    reasoning: chosenReasoning.option,
    structured: plan,
    tools: { ...chosenTools.option, parallelOff },
    turns: chosenTurn.option,
    itemReplay: itemReplay.plan,
    cache: chosenCache.option,
    sampling: at(lists.sampling, picked.sampling).option,
    chosen,
    fallbacks,
    warnings: [
      ...(ask.roleFloor ?? []),
      ...knobs.warnings,
      ...chosenCache.warnings,
      ...chosenTurn.warnings,
      ...itemReplay.warnings,
      ...chosenReasoning.warnings,
      ...chosenTools.warnings,
      ...plan.downgrades,
      ...fallbacks.map(fallbackWarning),
    ],
  };
  // A pinned turn that gave something up says once which route would have given up nothing; the pin still sends.
  const givenUp = ask.routeOffer === undefined ? [] : givenUpOf(turn);
  if (ask.routeOffer === undefined || givenUp.length === 0) {
    return turn;
  }
  const offer: ScrubbedWarning = {
    code: WARNING_CODE.pinnedRouteFellBack,
    message: quotedText(
      `the pinned route gave up ${givenUp.join(", ")}; auto would send this turn on ${ask.routeOffer} with nothing given up`,
      NO_PROVIDER_SECRETS,
    ),
    autoApi: ask.routeOffer,
  };
  return { ...turn, warnings: [...turn.warnings, offer] };
}

// The value each warning names when a planner or the knob funnel does not send a value the turn states, or `null` for a
// code that is no such drop. A sampler drop names its own knob where it carries one. Total over the codes, so a new
// code fails `tsc` here until it says whether a route that raises it gives something up, which steers route choice.
const STATED_DROPS: { readonly [C in WarningCode]: string | null } = {
  [WARNING_CODE.samplingKnobDropped]: "a sampler",
  [WARNING_CODE.effortDropped]: "effort",
  // A clamp sends another level than the one stated, and another route may take the stated one.
  [WARNING_CODE.effortClamped]: "the effort level",
  [WARNING_CODE.adaptiveBudgetDropped]: "the thinking budget",
  [WARNING_CODE.displayDropped]: "the thinking display",
  [WARNING_CODE.verbosityDropped]: "verbosity",
  [WARNING_CODE.reasoningModeDropped]: "the reasoning mode",
  [WARNING_CODE.prefillReasoningDropped]: "the reasoning seed",
  // The model refuses the pair on every route, so the drop ties between routes; it still is not the whole intent.
  [WARNING_CODE.samplingKnobConflict]: "a sampler",
  [WARNING_CODE.samplingKnobClamped]: null,
  [WARNING_CODE.dynamicContextDemoted]: null,
  [WARNING_CODE.imageEditDropped]: null,
  [WARNING_CODE.imageCountDropped]: null,
  [WARNING_CODE.imageSizeDropped]: null,
  [WARNING_CODE.imageFeatureDropped]: null,
  [WARNING_CODE.reasoningMandatoryClamp]: null,
  [WARNING_CODE.reasoningBudgetClamped]: null,
  [WARNING_CODE.effortMayFillOutputCap]: null,
  [WARNING_CODE.customParametersIgnored]: null,
  [WARNING_CODE.cacheControlAdjusted]: null,
  [WARNING_CODE.contextWindowClamped]: null,
  [WARNING_CODE.toolResultErrorDropped]: null,
  [WARNING_CODE.toolChoiceDowngraded]: null,
  [WARNING_CODE.toolsWithheldByRoute]: null,
  [WARNING_CODE.carryReasoningDowngraded]: null,
  [WARNING_CODE.pinnedRouteFellBack]: null,
  [WARNING_CODE.reasoningDroppedForPrefill]: null,
  [WARNING_CODE.prefillSuppressedByTools]: null,
  [WARNING_CODE.tailPrefillSuppressedByTools]: null,
  [WARNING_CODE.prefillContinuationLost]: null,
  [WARNING_CODE.declaredOverridesMeasured]: null,
  [WARNING_CODE.backgroundTaskDegraded]: null,
  [WARNING_CODE.ownServerFeaturesIgnored]: null,
  [WARNING_CODE.servingTagUnknown]: null,
  [WARNING_CODE.sdkUnsupportedSetting]: null,
  [WARNING_CODE.sdkUnsupportedTool]: null,
  [WARNING_CODE.sdkCompatibility]: null,
  [WARNING_CODE.unmodelledWireField]: null,
  [WARNING_CODE.requestFieldDropped]: null,
  [WARNING_CODE.imageWithheld]: null,
  [WARNING_CODE.videoWithheld]: null,
  [WARNING_CODE.audioWithheld]: null,
  [WARNING_CODE.fileWithheld]: null,
  [WARNING_CODE.priorReplyMediaWithheld]: null,
  [WARNING_CODE.documentNeedsKey]: null,
  [WARNING_CODE.serviceTierPricedStandard]: null,
  [WARNING_CODE.toolCallCutByOutputCap]: null,
  [WARNING_CODE.rowReattachSkipped]: null,
  // A fold keeps the row's text in place and a merge keeps every row, so a route that reshapes gives nothing up.
  [WARNING_CODE.historyReshapedForRoleFloor]: null,
};

// What this composed turn gives up of what it states: each axis that gave way, each stated value a planner dropped, and
// each stated sampler the route's sampling plan does not spell. The drop warnings are the test, not the stated fields,
// because a planner drops only what this turn would use: a parallel-tools value on a turn with no tools is no loss.
function givenUpOf(composed: ComposedTurn<ChatApi>): readonly string[] {
  const values = composed.knobs.sampling;
  const dropped = composed.warnings.flatMap((warning) => {
    const named = STATED_DROPS[warning.code];
    if (named === null) {
      return [];
    }
    return [
      (warning.code === WARNING_CODE.samplingKnobDropped || warning.code === WARNING_CODE.samplingKnobConflict) && warning.knob !== undefined
        ? warning.knob
        : named,
    ];
  });
  const unspelled = SAMPLER_KNOBS.filter((knob) => values[knob] !== undefined && !knobRides(composed.sampling, knob));
  return [...new Set([...composed.fallbacks.map((fallback) => fallback.axis), ...dropped, ...unspelled])];
}

/** What a composed turn gives up, as one comparable text: {@link givenUpOf} and the level each effort clamp sent. Two
 *  routes that clamp a stated effort to different levels give up different things, so a tie needs the same signature. */
export function givenUpSignature(composed: ComposedTurn<ChatApi>): string {
  const sentLevels = composed.warnings.flatMap((warning) =>
    warning.code === WARNING_CODE.effortClamped ? [`effort sent ${String(warning.appliedEffort)}`] : [],
  );
  return [...givenUpOf(composed), ...sentLevels].toSorted().join("\n");
}

/** Does this composed turn carry everything the turn states ({@link givenUpOf} is empty)? The selector sends a turn to
 *  the first route that does, so a control one route carries and another drops reaches the route that carries it, and a
 *  pinned turn that does not names the route that would. */
export function carriesWhole(composed: ComposedTurn<ChatApi>): boolean {
  return givenUpOf(composed).length === 0;
}

function sizesOf<A extends ChatApi>(lists: Lists<A>): Search["sizes"] {
  return {
    turns: lists.turns.length,
    reasoning: lists.reasoning.length,
    structured: lists.structured.length,
    tools: lists.tools.length,
    sampling: lists.sampling.length,
    cache: lists.cache.length,
  };
}

// A candidate the search chose by index. The index came from `sizesOf` the same lists, so an index outside them is a
// search fault, which is refused: running the demanded candidate instead would send a turn the search never judged.
function at<C extends readonly [unknown, ...unknown[]]>(list: C, index: number): C[number] {
  if (!Number.isInteger(index) || index < 0 || index >= list.length) {
    throw new RangeError(`compose: candidate ${index} is outside a list of ${list.length}`);
  }
  return list[index];
}

/** The warning a fallback raises: the row's code, and a message naming the axis, what it ran instead of what was
 *  demanded, and why. */
export function fallbackWarning(fallback: Fallback): ComposedTurn<ChatApi>["warnings"][number] {
  return {
    code: fallback.warning,
    message: quotedText(
      `${fallback.axis} ran as ${fallback.chosen} instead of ${fallback.demanded}: ${CONFLICT_TABLE[fallback.row].reason}`,
      NO_PROVIDER_SECRETS,
    ),
  };
}

/** What a `/chat/completions` turn tells the body shaper: the stamp, and the template switches the effort-word
 *  channel spells (OpenRouter's block carries none). */
export function plannedChatBody(turn: ComposedTurn<"chat-completions">): PlannedChatBody {
  const { spelling } = turn.reasoning;
  if (spelling.channel === "openrouter-block") {
    return { stamp: turn.turns.stamp, templateKwargs: {}, budgetOff: undefined, nativeThink: undefined };
  }
  return {
    stamp: turn.turns.stamp,
    templateKwargs: spelling.templateKwargs,
    budgetOff: spelling.budgetOff,
    nativeThink: spelling.nativeThink,
  };
}

/** The refusal as the one error class every backend throws: a connection with one route has no pin and no other route
 *  to offer, so its turn names neither. */
export function composeRefusalError(refusal: ComposeRefusal, connection: Pick<Resolved, "model">, label: ScrubbedText): ProviderError {
  return uncomposableError({
    message: ownText`${label}: ${composeRefusalReason(refusal)}`,
    model: connection.model,
    refusals: [refusal],
    pinned: null,
    auto: null,
  });
}

/** A turn no route composes, as kind `uncomposable`: deterministic, so never retried, and the user's to fix on the
 *  connection or the preset. The routes and the collided rows ride as data, so a client words them itself; `message`
 *  is operator copy for the log. */
export function uncomposableError(args: {
  readonly message: ScrubbedText;
  readonly model: Resolved["model"];
  readonly refusals: readonly ComposeRefusal[];
  readonly pinned: UncomposableTurn["pinned"];
  readonly auto: UncomposableTurn["auto"];
}): ProviderError {
  const violations = args.refusals.flatMap((refusal) => refusal.violations);
  const conflicts = new Set(args.refusals.flatMap((refusal) => refusal.collisions.map((collision) => collision.row)));
  return new ProviderError({
    kind: "uncomposable",
    retryable: false,
    message: args.message,
    model: args.model,
    ...(violations.length > 0 ? { detail: ownText`${SCHEMA_REJECTED_DETAIL}`, violations } : {}),
    uncomposable: { pinned: args.pinned, auto: args.auto, conflicts: CONFLICT_ROW_IDS.filter((row) => conflicts.has(row)) },
  });
}

/** Why one route refused the turn: a planner's own reasons, the axes that collided, or the structured violations. */
// The planner's reasons quote what the caller asked (a schema path, a knob value), so the reason is scrubbed, not
// proven own words.
export function composeRefusalReason(refusal: ComposeRefusal): ScrubbedText {
  const refused = refusal.refused.flatMap((entry) => entry.reasons);
  if (refused.length > 0 && refusal.violations.length === 0) {
    return quotedText(refused.join("; "), NO_PROVIDER_SECRETS);
  }
  const collided = refusal.collisions.map((collision) => `${collision.axes.join(" × ")}: ${collision.reason}`);
  if (collided.length > 0) {
    return quotedText(`this turn's axes collide on this route — ${collided.join("; ")}`, NO_PROVIDER_SECRETS);
  }
  return quotedText(`the structured request does not fit this model — ${refusal.violations.map(describeWireSchemaViolation).join("; ")}`, NO_PROVIDER_SECRETS);
}

/** Whether a continued trailing row keeps its stamp beside the caller's tools on this route. */
export interface PrefillFit {
  readonly honored: boolean;
  /** The drop the turn reports where the route refuses the stamp beside tools. */
  readonly warning?: ScrubbedWarning | undefined;
}

/** Does this route keep a prefill stamp beside the caller's tools? Read from the route's folded
 *  `features.prefillWithTools` alone, the fact the `prefill-stamp-with-tools` row holds on, so a pipeline that asks
 *  before it builds the turn and the turn's compose agree. */
export function prefillFitFor(connection: Pick<Resolved, "features">, { tools }: { readonly tools: ToolTrait }): PrefillFit {
  const row = CONFLICT_TABLE["prefill-stamp-with-tools"];
  if (row.when.tools?.includes(tools) !== true || !refusesPrefillWithTools(connection)) {
    return { honored: true };
  }
  return { honored: false, warning: { code: WARNING_CODE.prefillSuppressedByTools, message: quotedText(row.reason, NO_PROVIDER_SECRETS) } };
}

/** A one-format preview of the structured plan under the turn's reasoning posture, through the same conflict rows a
 *  turn composes: the carrier it would ride, or the violations of the first vehicle the plan tried. `reasoningOff` is
 *  the caller's: the posture is decided by the shell's fold, and the floor may not reach up to read it. */
export function structuredFitFor(connection: Resolved, format: Pick<ResponseFormat, "name" | "schema">, reasoningOff: boolean): StructuredFit {
  const generation = connection.capability.kind === "generation" ? connection.capability.generation : undefined;
  const planOf = (index: number): StructuredPlan | StructuredRefusal =>
    planStructuredFor(connection, { formats: [format], withheld: PERMISSIONS[at(PERMISSION_TRAITS, index)] });
  const choice = chooseCombination({
    sizes: { turns: 1, reasoning: 1, structured: PERMISSION_TRAITS.length, tools: 1, sampling: 1, cache: 1 },
    rows: rowsFor({ connection, generation }),
    materialize: (indices) => {
      const plan = planOf(indices.structured);
      return plan.ok
        ? {
            ok: true,
            traits: {
              turns: "closed",
              reasoning: reasoningOff ? "off" : "unsent",
              structured: structuredTraitOf(plan),
              tools: "absent",
              sampling: "stock",
              cache: "none",
            },
          }
        : { ok: false, violations: plan.violations };
    },
  });
  if (choice.ok) {
    const plan = planOf(choice.indices.structured);
    return { ok: true, native: plan.ok && nativeFormatOf(plan) !== undefined };
  }
  const first = choice.violations[0]?.vehicle;
  const demanded = planOf(0);
  const mode = demanded.ok ? demanded.mode : (choice.violations[0]?.mode ?? connection.features.structuredMode);
  return { ok: false, violations: [...choice.violations.filter((violation) => violation.vehicle === first), ...causesOf(choice.collisions, mode)] };
}

const NO_CHAT_API = "no-chat-api" satisfies AxisRefusalCode;

// Every axis refused because the route composes no turn: it has no chat api, or its model generates no text.
function refusedEverywhere(reason: string): PresetAxesReport {
  const refused = { status: "refused", codes: [NO_CHAT_API], reasons: [reason] } as const;
  return {
    turns: refused,
    reasoning: refused,
    structured: refused,
    tools: refused,
    sampling: refused,
    cache: refused,
    samplingPlan: null,
    warnings: [],
  };
}

// One axis's answer from a refused compose: refused with its planner's reasons or the rows it collided on, else
// blocked behind another axis's cause.
function refusedAxis<A extends ComposeAxis>(axis: A, refusal: ComposeRefusal): AxisReport<A> {
  const planner = refusal.refused.filter((entry) => entry.axis === axis);
  const rows = refusal.collisions.filter((collision) => collision.axes.includes(axis));
  if (planner.length === 0 && rows.length === 0) {
    return { status: "blocked" };
  }
  return {
    status: "refused",
    codes: [...(planner.length > 0 ? ["planner-refused" as const] : []), ...rows.map((collision) => collision.row)],
    reasons: [...planner.flatMap((entry) => entry.reasons), ...rows.map((collision) => collision.reason)],
  };
}

// The census of a history that carries no provider-owned item.
const NO_REPLAY_ITEMS: ReplayCensus = { encryptedReasoning: [], providerExecuted: [] };

/** The turn a preset's params compose to on this route with no history, tools or format, through the same planners and
 *  conflict rows a sent turn runs: what the preset screen reads axis by axis, and what the readout's route choice weighs. */
export function presetTurnOn<A extends ChatApi>(
  api: A,
  connection: Resolved,
  params: UserIntent,
  cacheContext: CachePolicyContext,
): ComposedTurn<A> | ComposeRefusal {
  return composePresetTurn(api, connection, params, presetCacheOf(connection, params, cacheContext));
}

function presetCacheOf(connection: Resolved, params: UserIntent, cacheContext: CachePolicyContext): ResolvedCachePolicy {
  return resolveCachePolicy({ context: cacheContext, generation: generationReadOf(connection), preset: params.responseCache });
}

function composePresetTurn<A extends ChatApi>(api: A, connection: Resolved, params: UserIntent, cache: ResolvedCachePolicy): ComposedTurn<A> | ComposeRefusal {
  return composeTurn(api, connection, generationReadOf(connection).generation, {
    params,
    posture: postureOfTask("chat"),
    endsOnAssistant: false,
    replayItems: NO_REPLAY_ITEMS,
    cache,
  });
}

/** What a preset does on this route, axis by axis ({@link presetTurnOn}), beside the sampling plan and the turn's
 *  warnings. The preset screen reads it to show each axis carried, given up for a named row, or refused, and what the turn
 *  would warn about. */
export function presetAxesOf(connection: Resolved, params: UserIntent, cacheContext: CachePolicyContext): PresetAxesReport {
  const { api } = connection;
  if (api === null) {
    return refusedEverywhere("this route carries no chat api");
  }
  if (connection.capability.kind !== "generation") {
    return refusedEverywhere("this route's model does not generate text");
  }
  const cache = presetCacheOf(connection, params, cacheContext);
  const composed = composePresetTurn(api, connection, params, cache);
  if (!composed.ok) {
    return {
      turns: refusedAxis("turns", composed),
      reasoning: refusedAxis("reasoning", composed),
      structured: refusedAxis("structured", composed),
      tools: refusedAxis("tools", composed),
      sampling: refusedAxis("sampling", composed),
      cache: refusedAxis("cache", composed),
      samplingPlan: null,
      warnings: [],
    };
  }
  const carried = <A extends ComposeAxis>(axis: A): AxisReport<A> => ({ status: "carried", ...composed.chosen[axis] });
  return {
    turns: carried("turns"),
    reasoning: carried("reasoning"),
    structured: carried("structured"),
    tools: carried("tools"),
    sampling: carried("sampling"),
    cache: carried("cache"),
    samplingPlan: composed.sampling,
    warnings: composed.warnings.filter((warning) => !cache.warnings.includes(warning)),
  };
}
