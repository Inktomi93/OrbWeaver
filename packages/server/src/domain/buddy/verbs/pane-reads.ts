// verbs: testRunBudgets and budget — what the pane's workshop and cap readouts read (D349, D364). Both act for the
// caller's own buddy only: the agent principal is found from the caller's user id, so no argument names another user.
//
// `testRunBudgets` reads the broker's share of the buddy's principal, the owner its `js` and `run` runs draw on. It is
// a read of the plugin host's own accounting; nothing here counts a Worker.
//
// `budget` carries the connection's own pricing as the connection states it: the rates its cost estimate uses. It
// makes no claim about a vendor's terms, and it never refuses for want of a model. It carries the session's project
// limit against what every build of that project has spent (D364), and each step's spend. A connection with no cost
// shows tokens and no money: no rates, no money limit, no money spent.

import type { Principal } from "@orb/contracts/identity";
import type { PluginOwnerBudgets } from "@orb/contracts/plugin";
import { NoConnectionError } from "@orb/inference";
import { DomainNotFoundError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddyBranchId } from "@orb/kit/ids";
import type { BuddyBudgetConnection, BuddyBudgetView, BuddyBuildBudget } from "../contract/pane.ts";
import type { BuddyContextParams, ListBuddySessionsParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { selectLatestSessionBuild } from "../persistence/builds.ts";
import { selectLoopEntries } from "../persistence/loop.ts";
import { selectSession } from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { recordUsages, spendOf } from "../substrate/context.ts";
import { projectBudget, sessionProjectOf } from "../substrate/limits.ts";

// The buddy role's bound connection, or `null` when the role has no model. Any other failure is a real one. A
// connection with no cost shows no rates: money is never shown for it.
async function boundConnection(ctx: BuddyContext, principal: Principal): Promise<BuddyBudgetConnection | null> {
  try {
    const { connectionId, model, provider, features } = await ctx.resolveBuddyConnection(principal, new AbortController().signal);
    return { connectionId, model, metered: provider.metered, pricing: provider.metered ? (features.pricing ?? null) : null };
  } catch (err) {
    if (err instanceof NoConnectionError) {
      return null;
    }
    throw err;
  }
}

async function sessionBuild(
  ctx: BuddyContext,
  scope: { readonly ownerUserId: Principal["userId"]; readonly branchId: BuddyBranchId },
  metered: boolean,
): Promise<BuddyBuildBudget | null> {
  const build = await selectLatestSessionBuild(ctx.buddyDb, scope);
  if (build === undefined) {
    return null;
  }
  const record = (await selectLoopEntries(ctx.buddyDb, scope)).filter((entry) => entry.seq > build.startSeq);
  return {
    workloadId: build.workloadId,
    sessionId: build.branchId,
    spend: spendOf(recordUsages(record), metered),
    turns: record.flatMap((entry) =>
      entry.kind === "assistant" || entry.kind === "compaction" ? [{ seq: entry.seq, spend: spendOf([entry.usage], metered) }] : [],
    ),
  };
}

export function createPaneReadVerbs(ctx: BuddyContext): Pick<BuddyService, "testRunBudgets" | "budget"> {
  return {
    testRunBudgets: async ({ principal }: ListBuddySessionsParams): Promise<PluginOwnerBudgets> =>
      ctx.ownerBudgets(await requireCallerAgent(ctx, principal.userId)),
    budget: async ({ principal, sessionId }: BuddyContextParams): Promise<BuddyBudgetView> => {
      await requireCallerAgent(ctx, principal.userId);
      const session = sessionId === undefined ? undefined : await selectSession(ctx.buddyDb, principal.userId, sessionId);
      if (sessionId !== undefined && session === undefined) {
        throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
      }
      const connection = await boundConnection(ctx, principal);
      // With no model bound nothing says the connection has no cost, so money shows as it would on a metered one.
      const metered = connection?.metered ?? true;
      return {
        connection,
        project:
          session === undefined ? null : await projectBudget(ctx, principal.userId, (await sessionProjectOf(ctx, principal.userId, session)).key, metered),
        build: session === undefined ? null : await sessionBuild(ctx, { ownerUserId: principal.userId, branchId: session.id }, metered),
      };
    },
  };
}
