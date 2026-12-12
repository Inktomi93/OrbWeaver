// Cache directive spelling and shared placement; the funnel owns activation, TTL and depth policy.
// Conversational depth ignores within-turn tool exchanges and never moves authored prompt content.

import type { JSONObject } from "@ai-sdk/provider";
import type { CachePolicy, GenerationCapability, PromptCacheTtl } from "@orb/contracts/inference";
import { cacheMinTokensOf } from "@orb/contracts/inference";
import { estimateTokens } from "@orb/kit/tokens";
import { PROVIDER_CACHE_DEPTH_UNREACHABLE_EVENT, PROVIDER_CACHE_SYSTEM_DYNAMIC_EVENT } from "#backends/http";
import type { HistoryRole } from "#contract";
import { ownText } from "#contract";
import type { ProviderLogger } from "#src/contract/http.ts";
import type {
  AnthropicCacheDirective,
  BreakpointSlot,
  CacheMarkerPlacement,
  CacheMarkerRow,
  CacheWriteReceipt,
  ExplicitCachePlan,
} from "#src/contract/wire.ts";
import { EPHEMERAL } from "#src/contract/wire.ts";

function anthropicCacheDirective(ttl: PromptCacheTtl | null): AnthropicCacheDirective {
  return { type: EPHEMERAL, ...(ttl === null ? {} : { ttl }) };
}

/** Translate the resolved manual prefix action to the placer's wire directive. */
export function explicitCachePlan(policy: CachePolicy): ExplicitCachePlan | null {
  return cachePlanForAction(policy, "markers");
}

/** Spell a resolved automatic request directive without choosing its activation policy. */
export function automaticCachePlan(policy: CachePolicy): ExplicitCachePlan | null {
  return cachePlanForAction(policy, "automatic-request");
}

function cachePlanForAction(policy: CachePolicy, action: CachePolicy["prefix"]["action"]): ExplicitCachePlan | null {
  return policy.prefix.action === action
    ? { directive: anthropicCacheDirective(policy.prefix.ttl), cacheSystem: policy.prefix.cacheSystem, historyDepth: policy.prefix.historyDepth ?? undefined }
    : null;
}

// ── The breakpoint DEPTH axis ────────────────────────────────────────────────────────────────────────────
// The depth a runner is handed is CONVERSATIONAL, counted in ROLE SWITCHES from the end, never in raw
// wire-array offsets. Two facts force that unit:
//
//  1. The producer counts conversation. `packages/server/src/domain/chat/assembly/shape.ts`'s
//     `computeHistoryBreakpoint` derives the depth over the delivered history with THIS file's counter
//     (`cacheDepthCovering`) — a `tool` row cannot exist there.
//  2. The wire array does not. `packages/server/src/domain/chat/engine/pipeline.ts`'s `runRecurseLoop` appends
//     every `tool` row (and the assistant row carrying its calls) AFTER assembly and re-sends the SAME depth. N
//     parallel calls add N+1 array rows but only TWO role groups, so an array-offset placer would land the
//     breakpoint on bytes GENERATED THIS TURN: still a cache READ, but a wasted cache WRITE per depth.
//
// So a within-turn tool exchange is TRANSPARENT to depth: it did not exist when the depth was computed.
//
// A system row consumes no depth: a system injection is not a conversational turn. SHAPE counts with the same
// rule, so a system row it delivers moves neither number. Nor does the turn's own cue (`turnCue`): the next turn
// never holds it, and counting it would fold it into the user group above it, so a committed user row followed only
// by the cue could never be pinned.
//
// Depth 0 is the newest role group whatever its role, counted over the same delivered rows
// `computeHistoryBreakpoint` counts; re-anchoring it on the last real conversational message would shift every depth
// by one group against its own producer. Which depth that producer hands over, 0 included, is its ruling, not this
// file's: the placer honours any depth it receives. A BUILD copy pins through `sendCopy`, the last row the RECORD
// wrote, and a record that ends on a stored tool row covers depth 0.

// One delivered wire row as the breakpoint placer sees it.
interface CacheBreakpointRow {
  // The wire role — the depth axis (`system` consumes none).
  readonly role: HistoryRole;
  // Part of a WITHIN-TURN tool exchange (a `tool` result row, or the assistant row carrying its calls):
  // transparent to conversational depth, because it postdates the depth's computation.
  readonly toolExchange: boolean;
  // The turn's own cue: transparent to conversational depth, because no later turn holds it.
  readonly turnCue: boolean;
  // This row's contribution to the cumulative prefix the `cacheMinTokens` floor is measured against.
  readonly tokens: number;
}

/** A row as the depth axis reads it. */
interface DepthRow {
  readonly role: HistoryRole;
  readonly toolExchange?: boolean | undefined;
  readonly turnCue?: boolean | undefined;
}

// Whether the row takes no part in conversational depth.
function depthTransparent(row: DepthRow): boolean {
  return row.toolExchange === true || row.turnCue === true || row.role === TOOL_DEPTH_TRANSPARENT_ROLE;
}

// A placed breakpoint: the conversational DEPTH it satisfies, and the wire-array INDEX that depth resolved to.
// The two are equal only on a tool-free, system-free, fully role-alternating history.
interface CacheBreakpointPlacement {
  readonly depth: number;
  readonly index: number;
}

// The history pair as placed: none, the requested depth alone, or it and the deeper leg.
type HistoryPlacements = readonly [] | readonly [CacheBreakpointPlacement] | readonly [CacheBreakpointPlacement, CacheBreakpointPlacement];

const TOOL_DEPTH_TRANSPARENT_ROLE = "system";

/** The wire-array index of the NEWEST row at conversational depth `wanted`, or undefined when the history
 *  is not that deep. Depth 0 is the newest role group; each role SWITCH walking backwards opens the next. The
 *  ONE counter of the depth axis: SHAPE (`chat/assembly/shape.ts`) computes the depth it hands the runner with
 *  it, and the placer below resolves that depth with it, so the two cannot count differently. */
export function rowIndexAtCacheDepth(rows: readonly DepthRow[], wanted: number): number | undefined {
  let depth = 0;
  let previousRole = "";
  let found: number | undefined;
  for (let i = rows.length - 1; i >= 0 && found === undefined; i -= 1) {
    const row = rows[i];
    if (row === undefined || depthTransparent(row)) {
      continue;
    }
    if (row.role !== previousRole) {
      if (depth === wanted) {
        found = i;
        continue;
      }
      depth += 1;
      previousRole = row.role;
    }
  }
  return found;
}

/** The shallowest depth whose newest row sits at or before `index`: the depth that pins row `index` itself when
 *  it ends its role group, else the nearest group that ends above it. Undefined when no depth does (a negative
 *  `index`, or a history too short). */
export function cacheDepthCovering(rows: readonly DepthRow[], index: number): number | undefined {
  let covering: number | undefined;
  let at: number | undefined = index < 0 ? undefined : rows.length;
  for (let depth = 0; at !== undefined && covering === undefined; depth += 1) {
    at = rowIndexAtCacheDepth(rows, depth);
    if (at !== undefined && at <= index) {
      covering = depth;
    }
  }
  return covering;
}

// Returns the pair of placements at depths `depth` and `depth+2` whose cumulative prefix clears the
//  per-model cacheMinTokens floor. The deeper one keeps a cache hit inside Anthropic's 20-block lookback
//  window that a single breakpoint drops on a long conversation. Drops the deeper placement when it runs
//  off the front or is below the floor; drops both when even `depth` is below the floor. A REQUESTED
//  depth the conversation cannot reach places nothing at all — that one is loud
//  (`provider.cache_depth_unreachable`).
function computeCacheBreakpointPlacements(args: {
  readonly rows: readonly CacheBreakpointRow[];
  readonly depthFromEnd: number;
  readonly cacheMinTokens: number;
  // The transport's `provider.*` sink for the one loud arm below; absent ⇒ silent.
  readonly log?: ProviderLogger | undefined;
}): HistoryPlacements {
  const { rows, depthFromEnd, cacheMinTokens } = args;
  const placementAt = (depth: number): CacheBreakpointPlacement | undefined => {
    const index = rowIndexAtCacheDepth(rows, depth);
    if (index === undefined) {
      // The REQUESTED depth (never the deeper leg, which runs off the front on every short-but-cacheable
      // room and would be noise) is deeper than the conversation: nothing is placed, so caching is OFF for this
      // turn. A user who raised the depth knob to cache harder has no other way to learn it (D41).
      if (depth === depthFromEnd) {
        args.log?.emit("warn", PROVIDER_CACHE_DEPTH_UNREACHABLE_EVENT, {
          depth,
          conversationalRows: rows.filter((row) => !depthTransparent(row)).length,
          applied: null,
        });
      }
      return undefined;
    }
    // `buildWirePlan` opens every plan whose static half is non-empty with a system row, so `rows[0]` already counts it; an
    // empty static half is 0 by `estimateTokens`. The prefix has no separate system term.
    let prefixTokens = 0;
    for (let i = 0; i <= index; i += 1) {
      prefixTokens += rows[i]?.tokens ?? 0;
    }
    return prefixTokens >= cacheMinTokens ? { depth, index } : undefined;
  };
  const requested = placementAt(depthFromEnd);
  // The deeper leg's prefix is a prefix of the requested one's, so it places only when the requested one did.
  const deeper = requested === undefined ? undefined : placementAt(depthFromEnd + 2);
  if (requested === undefined) {
    return [];
  }
  return deeper === undefined ? [requested] : [requested, deeper];
}

const SYSTEM_ROLE = "system";

function depthsOf(placements: HistoryPlacements): CacheWriteReceipt["historyDepths"] {
  const [requested, deeper] = placements;
  if (requested === undefined) {
    return [];
  }
  return deeper === undefined ? [requested.depth] : [requested.depth, deeper.depth];
}

// The size the static system block must reach before it is marked: none where the route ignores a marker under the
// cacheable minimum rather than refusing it (the curated `marksUnderCacheMinimum` fact), else the model's minimum.
function systemMinTokensOf(generation: GenerationCapability): number {
  return generation.turns?.marksUnderCacheMinimum === true ? 0 : cacheMinTokensOf(generation);
}

/** The cache breakpoints one request placed, the count both the cache log line and the turn's span report. */
export function breakpointsOf(written: CacheWriteReceipt): number {
  return written.systemBlocks + written.historyDepths.length + written.toolBlocks + written.requestBlocks;
}

/** The message-level placer every explicit-cache route shares: the static system block when the plan caches it, the
 *  plan's first row IS that block and the block clears the model's system floor, then the history pair at the plan's
 *  depth when the capability says `explicitPromptCache`. Every patch carries the plan's one directive. A `null` plan
 *  (caching off) places nothing; the receipt still counts the tool-list and request-level markers the wire placed
 *  beside it. */
export function placeExplicitCacheMarkers(args: {
  readonly plan: ExplicitCachePlan | null;
  readonly rows: readonly CacheMarkerRow[];
  /** The static system half, trimmed. A joined instruction with dynamic content warns instead of caching. */
  readonly staticSystem: string;
  readonly generation: GenerationCapability;
  /** The tool-list marker the wire's option builder places (1) or does not (0). */
  readonly toolBlocks: BreakpointSlot;
  /** The request-level automatic directive the wire sends (1) or does not (0). */
  readonly requestBlocks: BreakpointSlot;
  readonly log?: ProviderLogger | undefined;
}): CacheMarkerPlacement {
  const { plan, rows, staticSystem, generation } = args;
  if (plan === null) {
    return { patches: new Map(), written: { historyDepths: [], systemBlocks: 0, toolBlocks: args.toolBlocks, requestBlocks: args.requestBlocks } };
  }
  const patches = new Map<number, JSONObject>();
  let systemBlocks: BreakpointSlot = 0;
  if (plan.cacheSystem && staticSystem.length > 0 && rows[0]?.role === SYSTEM_ROLE && rows[0].text !== staticSystem) {
    args.log?.emit("warn", PROVIDER_CACHE_SYSTEM_DYNAMIC_EVENT, {
      applied: false,
      reason: ownText`The joined system instruction contains dynamic content; its static prefix cannot be cached separately`,
    });
  }
  if (
    plan.cacheSystem &&
    staticSystem.length > 0 &&
    rows[0]?.role === SYSTEM_ROLE &&
    rows[0].text === staticSystem &&
    estimateTokens(staticSystem) >= systemMinTokensOf(generation)
  ) {
    patches.set(0, { cacheControl: { ...plan.directive } });
    systemBlocks = 1;
  }
  const placements: HistoryPlacements =
    plan.historyDepth !== undefined && generation.turns?.explicitPromptCache === true
      ? computeCacheBreakpointPlacements({
          rows: rows.map((row) => ({ role: row.role, toolExchange: row.toolExchange, turnCue: row.turnCue, tokens: estimateTokens(row.text) })),
          depthFromEnd: plan.historyDepth,
          cacheMinTokens: cacheMinTokensOf(generation),
          log: args.log,
        })
      : [];
  for (const { index } of placements) {
    patches.set(index, { cacheControl: { ...plan.directive } });
  }
  const historyDepths = depthsOf(placements);
  return { patches, written: { historyDepths, systemBlocks, toolBlocks: args.toolBlocks, requestBlocks: args.requestBlocks } };
}
