// verbs: listMemories, keepMemory, forgetMemory and setMemoryOn — the user's consent over the facts the buddy keeps —
// and the background extraction that draws those facts from a finished, idle session.
//
// CONSENT: a session yields facts only while the user has memory on, and turning it on marks every session read, so
// nothing said while it was off is ever extracted. Every new fact waits until the user keeps
// it. Recall and the preamble read kept facts only; `listMemories` is the one door that shows a waiting one.
// Forgetting deletes the fact.
//
// EXTRACTION: a build's end arms a timer for its session. When it fires, the session is drawn only when it is
// finished (no build open or stopped at its limit, none running), idle (its last build ended `BUDDY_MEMORY_IDLE_MS`
// ago), long enough (`BUDDY_MEMORY_MIN_USER_TURNS` user messages since its last extraction) and inside its workspace
// limit. A timer lost to a restart is armed again by the session's next build end. The extraction's source is cut to
// the window of the route the extraction is sent on (`sendFitOf`), which offers no tools and so may not be the build's.
//
// SPEND: every extraction attempt that answered is recorded against the session, so the workspace limit counts it,
// and its money is charged to the ledger. A reply no attempt could validate still counts, and its entries are not
// read again, so a model that cannot answer in the schema spends the limit once per stretch of work, not once per
// timer.
//
// SECURITY: every verb acts for its caller's own buddy (`requireCallerAgent`) and matches the caller's own rows, so
// another user's fact id reads as not found, whatever the caller's role.

import type { BuddyMemoryView } from "@orb/contracts/buddy";
import { buddyItemAsk } from "@orb/inference";
import { DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddyBranchId, BuddyMemoryId, UserId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { BUDDY_UNAVAILABLE_CODES } from "../contract/errors.ts";
import type { BuddyMemoryParams, ListBuddySessionsParams, SetBuddyMemoryOnParams } from "../contract/params.ts";
import type { BuddyBuildMemory, BuddyContext, BuddyService, RecordHostEvent } from "../contract/service.ts";
import { POOL_VOICE } from "../contract/service.ts";
import { selectLatestSessionBuild } from "../persistence/builds.ts";
import { selectCompanion, writeMemoryOn } from "../persistence/companion.ts";
import { workspaceLimitReached } from "../persistence/limits.ts";
import { selectLoopEntries } from "../persistence/loop.ts";
import type { MemoryRow } from "../persistence/memories.ts";
import {
  deleteUnusedMemories,
  forgetMemoryRow,
  keepMemoryRow,
  markMemoriesUsed,
  selectMemories,
  selectRankedKeptMemories,
  upsertFacts,
} from "../persistence/memories.ts";
import { markSessionsRead, recordMemoryCall, selectExtractedThrough } from "../persistence/memory-calls.ts";
import { sendFitOf } from "../persistence/settings.ts";
import { chargeSpend } from "../persistence/spend.ts";
import type { WorkspaceOwner } from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { loopConnection } from "../substrate/connection.ts";
import {
  BUDDY_MEMORY_IDLE_MS,
  BUDDY_MEMORY_MIN_USER_TURNS,
  BUDDY_MEMORY_UNUSED_WINDOW_MS,
  EXTRACTION_FORMAT,
  EXTRACTION_PARAMS,
  extractFacts,
  extractionSourceOf,
  RECALL_SHARE,
  recalledFacts,
  redactedFact,
  userTurnsIn,
} from "../substrate/memory.ts";
import type { LiveRuns } from "./agent-tools.ts";

// The owner's buddy as it stands now, or `null` when none acts for them: nobody is there to tell, so the run stops
// quietly. A different agent than the timer's is a buddy deleted and hatched again, whose new self owes the old nothing.
async function standingAgent(ctx: BuddyContext, owner: WorkspaceOwner): Promise<UserId | null> {
  try {
    const agentUserId = await requireCallerAgent(ctx, owner.ownerUserId);
    return agentUserId === owner.agentUserId ? agentUserId : null;
  } catch (error) {
    if (error instanceof DomainOperationError && BUDDY_UNAVAILABLE_CODES.has(error.code)) {
      return null;
    }
    throw error;
  }
}

// Whether the session may be drawn now. The timer fires `BUDDY_MEMORY_IDLE_MS` after the session's last build ended,
// because every build end re-arms it, so a session with no build running is idle by the time this runs.
async function drawable(ctx: BuddyContext, runs: LiveRuns, owner: WorkspaceOwner, sessionId: BuddyBranchId): Promise<boolean> {
  if (runs.has(sessionId) || (await standingAgent(ctx, owner)) === null || (await selectCompanion(ctx.db, owner.agentUserId))?.memoryOn !== true) {
    return false;
  }
  const latest = await selectLatestSessionBuild(ctx.buddyDb, { ownerUserId: owner.ownerUserId, branchId: sessionId });
  // A build stopped at its limit has not ended for good: the end its resume reaches arms the timer again.
  return latest !== undefined && latest.endedAt !== null && latest.outcome !== "capped";
}

// One extraction over the session's entries since its last one, inside the workspace limit.
async function extractSession(ctx: BuddyContext, owner: WorkspaceOwner, sessionId: BuddyBranchId): Promise<void> {
  const scope = { ownerUserId: owner.ownerUserId, branchId: sessionId };
  const through = await selectExtractedThrough(ctx.buddyDb, scope);
  const entries = await selectLoopEntries(ctx.buddyDb, scope);
  const fresh = entries.filter((entry) => through === null || entry.seq > through);
  const last = entries.at(-1);
  if (last === undefined || userTurnsIn(fresh) < BUDDY_MEMORY_MIN_USER_TURNS) {
    return;
  }
  const principal = await ctx.resolvePrincipal(owner.ownerUserId);
  // The extraction is armed by a build's end and runs detached from any request, so no caller holds a signal to thread:
  // it owns its own lifetime, and the one attempt it makes ends at the provider's own deadline.
  const signal = new AbortController().signal;
  const resolved = await loopConnection(ctx, principal, signal);
  const { metered } = resolved.provider;
  // The source is cut to the window of the route the extraction goes out on: it offers no tools and asks for structured
  // output, which can be another route than the one the build's tool steps take.
  const { view } = await sendFitOf(ctx.db, owner.agentUserId, buddyItemAsk(resolved, { params: EXTRACTION_PARAMS, format: EXTRACTION_FORMAT }));
  const source = extractionSourceOf(fresh, view.size);
  if (source === "" || (await workspaceLimitReached(ctx.buddyDb, owner.ownerUserId, sessionId, metered))) {
    return;
  }
  const extraction = await extractFacts(ctx, { resolved, source, signal });
  if (extraction.answered) {
    await recordMemoryCall(ctx.buddyDb, { owner, branchId: sessionId, throughSeq: last.seq, usage: extraction.usage, at: ctx.now() });
    await chargeSpend(ctx, owner.ownerUserId, extraction.usage, metered);
  }
  if ("error" in extraction.outcome) {
    throw extraction.outcome.error;
  }
  const facts = extraction.outcome.facts.flatMap((fact) => {
    const redacted = redactedFact(fact);
    return redacted === null ? [] : [{ ...redacted, id: ctx.idSource.typeId(ID_PREFIX.buddyMemory) }];
  });
  await upsertFacts(ctx.buddyDb, owner, facts, ctx.now());
}

/** The extraction timer each build end arms, one per session. */
export function createScheduleExtraction(ctx: BuddyContext, runs: LiveRuns): BuddyBuildMemory["scheduleExtraction"] {
  const armed = new Map<BuddyBranchId, () => void>();
  return (owner, sessionId) => {
    armed.get(sessionId)?.();
    armed.set(
      sessionId,
      ctx.scheduleTimeout(() => {
        armed.delete(sessionId);
        ctx.superviseDetached("buddy.memory.extract", { sessionId }, async () => {
          if (await drawable(ctx, runs, owner, sessionId)) {
            await extractSession(ctx, owner, sessionId);
          }
        });
      }, BUDDY_MEMORY_IDLE_MS),
    );
  };
}

/** The kept facts a build's companion block shows, for a context of `size` tokens. Each one shown counts a use, and only
 *  then do facts unused past the window drop, so time away never empties what still fits. */
export async function recallFacts(ctx: BuddyContext, ownerUserId: UserId, size: number): Promise<readonly MemoryRow[]> {
  const shown = recalledFacts(await selectRankedKeptMemories(ctx.buddyDb, ownerUserId), Math.floor(size * RECALL_SHARE));
  const at = ctx.now();
  await markMemoriesUsed(
    ctx.buddyDb,
    ownerUserId,
    shown.map((fact) => fact.id),
    at,
  );
  await deleteUnusedMemories(ctx.buddyDb, ownerUserId, at - BUDDY_MEMORY_UNUSED_WINDOW_MS);
  return shown;
}

function viewOf(row: MemoryRow): BuddyMemoryView {
  return {
    id: row.id,
    kind: row.kind,
    text: row.text,
    kept: row.keptAt !== null,
    useCount: row.useCount,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
  };
}

export function createMemoryVerbs(
  ctx: BuddyContext,
  react: RecordHostEvent,
): Pick<BuddyService, "listMemories" | "keepMemory" | "forgetMemory" | "setMemoryOn"> {
  const notFound = (memoryId: BuddyMemoryId): DomainNotFoundError => new DomainNotFoundError(notFoundIdRef("buddy_memory", memoryId));
  return {
    listMemories: async ({ principal }: ListBuddySessionsParams): Promise<readonly BuddyMemoryView[]> => {
      await requireCallerAgent(ctx, principal.userId);
      return (await selectMemories(ctx.buddyDb, principal.userId)).map(viewOf);
    },
    keepMemory: async ({ principal, memoryId }: BuddyMemoryParams): Promise<void> => {
      const agentUserId = await requireCallerAgent(ctx, principal.userId);
      if (!(await keepMemoryRow(ctx.buddyDb, principal.userId, memoryId, ctx.now()))) {
        throw notFound(memoryId);
      }
      await react({ ownerUserId: principal.userId, agentUserId }, { event: "memory-kept", record: memoryId }, POOL_VOICE);
    },
    forgetMemory: async ({ principal, memoryId }: BuddyMemoryParams): Promise<void> => {
      await requireCallerAgent(ctx, principal.userId);
      if (!(await forgetMemoryRow(ctx.buddyDb, principal.userId, memoryId))) {
        throw notFound(memoryId);
      }
    },
    setMemoryOn: async ({ principal, on }: SetBuddyMemoryOnParams): Promise<void> => {
      const agentUserId = await requireCallerAgent(ctx, principal.userId);
      // Memory off means that time is never remembered: turned back on, every session counts as read through now.
      if (on && (await selectCompanion(ctx.db, agentUserId))?.memoryOn === false) {
        await markSessionsRead(ctx.buddyDb, { ownerUserId: principal.userId, agentUserId }, ctx.now());
      }
      await writeMemoryOn(ctx.db, agentUserId, on);
    },
  };
}
