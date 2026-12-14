// domain/buddy/substrate/connection — the buddy role's connection for a model call, and the usage a call reports. The
// workspace loop and the chat turn both run on it.

import { BUDDY_TOOL_NAMES } from "@orb/contracts/buddy";
import { combineTokenProvenance } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import type { BUDDY_TASK } from "@orb/contracts/inference";
import type { ChatResult, ChatTurnInput, Resolved, WordedIntent } from "@orb/inference";
import { NoConnectionError, turnRouteOf } from "@orb/inference";
import { DomainOperationError } from "@orb/kit/errors";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyStepUsage, BuddyTurnInput } from "../contract/loop.ts";
import type { BuddyContext, BuddyToolOffer } from "../contract/service.ts";
import { admitOwnerFunder } from "./agent.ts";
import { smallestSessionOf } from "./context.ts";
import { familiarTurnAsk, presetFold } from "./preset-intent.ts";

export type BuddyConnection = Resolved<typeof BUDDY_TASK>;

/** The neutral turn a familiar's call sends: its tool definitions are its send fit's, and a fit that carries none sends
 *  no tools. The runner and the step's record both read this one projection. */
export function familiarTurnInput(input: BuddyTurnInput): ChatTurnInput {
  const { tools, ...turn } = input;
  if (tools === undefined || tools.sent.tools.length === 0) {
    return turn;
  }
  return { ...turn, tools: { offer: { ...tools.offer, definitions: tools.sent.tools } } };
}

/** The buddy role's connection, refused by name when the role has no model or its model makes no tool calls. Every step
 *  and round of the familiar offers tools, so the connection is addressed by the route a tool turn is sent on: the
 *  window, the turn cells and the replay facts every caller reads are that route's. Its offered routes stay on it, so
 *  a round without tools is still sent where the selector chooses. */
export async function loopConnection(ctx: LoopTurnRouteContext, principal: Principal, signal: AbortSignal): Promise<BuddyConnection> {
  return (await loopTurnRoute(ctx, principal, signal)).resolved;
}

/** The familiar's connection ({@link loopConnection}) beside the preset intent its route was asked with, word lists
 *  expanded once: a turn sends that same value, so its route and its send weigh one set of knobs. */
export interface LoopTurnRoute {
  readonly resolved: BuddyConnection;
  readonly intent: WordedIntent;
}

type LoopTurnRouteContext = Pick<
  BuddyContext,
  "agentTools" | "findAgentPrincipal" | "readContextTokens" | "resolveBuddyConnection" | "resolveBuddyPresetParams" | "resolveUserEnabled" | "wordedIntent"
>;

/** The familiar's tools, each asking for strict input. The connection's `strictJson` decides whether the ask rides
 *  (`structured/plan.ts`): a row with no strict mode drops it, so that request goes out as before, and a call's null at
 *  an optional the strict grammar made required arrives absent. The gate and every step ask with this list. */
export function familiarTools(ctx: Pick<BuddyContext, "agentTools">): BuddyToolOffer {
  const offer = ctx.agentTools(BUDDY_TOOL_NAMES);
  return { ...offer, definitions: offer.definitions.map((definition) => ({ ...definition, strict: true })) };
}

/** The tool gate asks with the cap and carry rung a tool step sends (`familiarTurnAsk`), so a step is sent on the route
 *  the gate admitted. */
export async function loopTurnRoute(ctx: LoopTurnRouteContext, principal: Principal, signal: AbortSignal): Promise<LoopTurnRoute> {
  const funder = await admitOwnerFunder(ctx, principal.userId);
  let resolved: BuddyConnection;
  try {
    resolved = await ctx.resolveBuddyConnection(funder, signal);
  } catch (err) {
    if (err instanceof NoConnectionError) {
      const unset = new DomainOperationError(BUDDY_OP_CODES.modelUnset, "assign a model to your familiar's role first");
      unset.cause = err;
      throw unset;
    }
    throw err;
  }
  const intent = await ctx.wordedIntent(resolved, presetFold(await ctx.resolveBuddyPresetParams(principal.userId)), null);
  const agentUserId = await ctx.findAgentPrincipal(principal.userId);
  const session = smallestSessionOf(resolved, agentUserId === null ? null : await ctx.readContextTokens(agentUserId));
  const route = turnRouteOf(familiarTurnAsk(resolved, intent, session, familiarTools(ctx).definitions));
  // A list the route refuses as written is not a model without tools: the step sends it and fails as uncomposable, which
  // names the refusal and tells the user to fix the connection.
  if (!route.toolsRide && route.toolsWithheld === null) {
    throw new DomainOperationError(BUDDY_OP_CODES.modelNoTools, "your familiar's model makes no tool calls; assign a model that does");
  }
  return { resolved: route.connection, intent };
}

export function usageOf(result: ChatResult): BuddyStepUsage {
  return { tokensIn: result.usage.tokensIn, tokensOut: result.usage.tokensOut, costUsd: result.usage.costUsd, costProvenance: result.usage.costProvenance };
}

/** Nothing spent yet: what a call reports before any attempt answered. */
export const NO_USAGE: BuddyStepUsage = { tokensIn: null, tokensOut: null, costUsd: null, costProvenance: "unrecorded" };

/** Two reports summed. A count neither reports stays unknown, rather than reading as zero. */
export function addUsage(total: BuddyStepUsage, next: BuddyStepUsage): BuddyStepUsage {
  const sum = (a: number | null, b: number | null): number | null => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
  return {
    tokensIn: sum(total.tokensIn, next.tokensIn),
    tokensOut: sum(total.tokensOut, next.tokensOut),
    costUsd: sum(total.costUsd, next.costUsd),
    costProvenance: combineTokenProvenance(total.costProvenance, next.costProvenance),
  };
}
