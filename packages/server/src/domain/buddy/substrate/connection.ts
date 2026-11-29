// domain/buddy/substrate/connection — the buddy role's connection for a model call, and the usage a call reports. The
// workspace loop and the chat turn both run on it.

import type { Principal } from "@orb/contracts/identity";
import type { BUDDY_TASK } from "@orb/contracts/inference";
import type { ChatResult, Resolved } from "@orb/inference";
import { generationOf, NoConnectionError } from "@orb/inference";
import { DomainOperationError } from "@orb/kit/errors";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyStepUsage } from "../contract/loop.ts";
import type { BuddyContext } from "../contract/service.ts";

export type BuddyConnection = Resolved<typeof BUDDY_TASK>;

/** The buddy role's connection, refused by name when the role has no model or its model makes no tool calls. */
export async function loopConnection(ctx: Pick<BuddyContext, "resolveBuddyConnection">, principal: Principal, signal: AbortSignal): Promise<BuddyConnection> {
  let resolved: BuddyConnection;
  try {
    resolved = await ctx.resolveBuddyConnection(principal, signal);
  } catch (err) {
    if (err instanceof NoConnectionError) {
      const unset = new DomainOperationError(BUDDY_OP_CODES.modelUnset, "assign a model to your buddy's role first");
      unset.cause = err;
      throw unset;
    }
    throw err;
  }
  if (generationOf(resolved).tools === undefined) {
    throw new DomainOperationError(BUDDY_OP_CODES.modelNoTools, "your buddy's model makes no tool calls; assign a model that does");
  }
  return resolved;
}

export function usageOf(result: ChatResult): BuddyStepUsage {
  return { tokensIn: result.usage.tokensIn, tokensOut: result.usage.tokensOut, costUsd: result.usage.costUsd };
}
