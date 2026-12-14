// verbs: companion, greet, feed and play — the companion its user sees (D366), and the host events it grows by.
//
// Every event comes from a host record: a chat turn, a feed, a play, a build's start and end, an install, a kept memory.
// None reads model text. Each event's mood, stat and experience are `BUDDY_EVENT_DEFS`; the hold and decay are worked
// out when the event lands and when the companion is read. Care is flavour only (owner ruling): it never unlocks a
// capability, and an absence is never a penalty; a long one tells a warm story and lets the mood settle, nothing more.

import type { BuddyCompanionView, BuddyGreeting, BuddyLimitStop } from "@orb/contracts/buddy";
import { BUDDY_MOOD_DEFS, BUDDY_PET_DEFAULT, buddyFavouriteFood } from "@orb/contracts/buddy";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { UserId } from "@orb/kit/ids";
import type { ListBuddySessionsParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService, RecordHostEvent } from "../contract/service.ts";
import { POOL_VOICE } from "../contract/service.ts";
import { holdsOpenBuild, selectBuildsEndedSince } from "../persistence/builds.ts";
import type { CompanionRow } from "../persistence/companion.ts";
import { selectCompanion, stampSeen } from "../persistence/companion.ts";
import { stoppedBuildOf, workspaceLimitReached } from "../persistence/limits.ts";
import { holdsProposal } from "../persistence/proposal.ts";
import { selectReactions } from "../persistence/reactions.ts";
import { selectSessions } from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { animationOf, asleepAt, bondOf, moodAt, personalityLine } from "../substrate/companion.ts";
import { BUDDY_MOOD_DECAY_MS } from "../substrate/index.ts";
import { holdsInstallOf } from "../substrate/proposals.ts";
import { awayStory } from "../substrate/reactions.ts";
import type { LiveRuns } from "./agent-tools.ts";

// The build that waits at its workspace limit, if any of the user's sessions holds one. With no model bound nothing
// says the connection has no cost, so money counts as it would on a metered one.
async function stoppedOf(ctx: BuddyContext, ownerUserId: UserId): Promise<BuddyLimitStop | null> {
  for (const session of await selectSessions(ctx.buddyDb, ownerUserId)) {
    if ((await stoppedBuildOf(ctx.buddyDb, ownerUserId, session.id)) !== undefined) {
      const reached = await workspaceLimitReached(ctx.buddyDb, ownerUserId, session.id, true);
      return { sessionId: session.id, kind: reached ? "reached" : "warning" };
    }
  }
  return null;
}

async function requireCompanion(ctx: BuddyContext, ownerUserId: UserId): Promise<{ readonly agentUserId: UserId; readonly row: CompanionRow }> {
  const agentUserId = await requireCallerAgent(ctx, ownerUserId);
  const row = await selectCompanion(ctx.db, agentUserId);
  if (row === undefined) {
    // Every hatch writes the row before it answers, so a hatched buddy without one is a broken store.
    throw new DomainInternalFaultError("the buddy has no companion row");
  }
  return { agentUserId, row };
}

export function createCompanionVerbs(ctx: BuddyContext, runs: LiveRuns, react: RecordHostEvent): Pick<BuddyService, "companion" | "greet" | "feed" | "play"> {
  return {
    companion: async ({ principal }: ListBuddySessionsParams): Promise<BuddyCompanionView> => {
      const { agentUserId, row } = await requireCompanion(ctx, principal.userId);
      const now = ctx.now();
      const running = [...runs.values()].some((run) => run.owner.ownerUserId === principal.userId) || (await holdsOpenBuild(ctx.buddyDb, principal.userId));
      const asleep = asleepAt({
        running,
        lastActiveAt: row.lastSeenAt ?? row.hatchedAt,
        idleMinutes: await ctx.readIdleMinutes(principal.userId),
        ceilingMinutes: ctx.getEffectiveConfig().buddyIdleCeilingMinutes,
        now,
      });
      const mood = moodAt(row, now);
      const pet = row.pet ?? BUDDY_PET_DEFAULT;
      // A sleeping buddy shows its sleeping pose, whatever its mood.
      const pose = asleep ? "sleeping" : BUDDY_MOOD_DEFS[mood].pose;
      const reactions = await selectReactions(ctx.db, agentUserId);
      // The bubble says the newest line while the mood it came with could still show, and nothing once lines are off.
      const newest = reactions[0];
      const speaking = newest !== undefined && now - newest.at < BUDDY_MOOD_DECAY_MS && (await ctx.readReactionsOn(principal.userId));
      return {
        name: row.name,
        personality: personalityLine(row),
        temperament: row.temperament,
        pet,
        mood,
        pose,
        animation: animationOf(pet, pose),
        asleep,
        stats: row.stats,
        bond: bondOf(row.bondXp),
        memoryOn: row.memoryOn,
        stopped: await stoppedOf(ctx, principal.userId),
        reaction: speaking ? newest : null,
        reactions,
      };
    },
    greet: async ({ principal }: ListBuddySessionsParams): Promise<BuddyGreeting> => {
      const { agentUserId, row } = await requireCompanion(ctx, principal.userId);
      const now = ctx.now();
      // A greeting is a READ: opening the Den, or leaving it open, never moves `lastSeenAt`. Only something the user
      // does (a chat, a feed, a play, a build) stamps activity, so a familiar that has been idle stays asleep while
      // its pane is on show and its greeting cannot displace the pose it is greeting about.
      const since = row.lastSeenAt;
      // A return past the idle timer tells one story; no stat, bond or event moves for an absence. The mood settles by
      // its own decay, never by a read.
      const away =
        since !== null &&
        asleepAt({
          running: false,
          lastActiveAt: since,
          idleMinutes: await ctx.readIdleMinutes(principal.userId),
          ceilingMinutes: ctx.getEffectiveConfig().buddyIdleCeilingMinutes,
          now,
        });
      const ended = await selectBuildsEndedSince(ctx.buddyDb, principal.userId, since);
      const sessions = await selectSessions(ctx.buddyDb, principal.userId);
      const waiting = await Promise.all(sessions.map((session) => holdsProposal(ctx.buddyDb, principal.userId, session, holdsInstallOf(ctx, principal))));
      return {
        awayMs: since === null ? null : now - since,
        endedSince: ended.flatMap((build) =>
          build.outcome === null || build.endedAt === null ? [] : [{ sessionId: build.branchId, outcome: build.outcome, endedAt: build.endedAt }],
        ),
        proposalsWaiting: waiting.filter(Boolean).length,
        stopped: await stoppedOf(ctx, principal.userId),
        story: away ? awayStory(row.stats, `${agentUserId}:${String(since)}`) : null,
      };
    },
    feed: async ({ principal, food }): Promise<void> => {
      const { agentUserId, row } = await requireCompanion(ctx, principal.userId);
      await stampSeen(ctx.db, agentUserId, ctx.now());
      const event = food === buddyFavouriteFood(row.pet ?? BUDDY_PET_DEFAULT) ? "fed-favourite" : "fed";
      // A treat has no record of its own, so its instant names it.
      await react({ ownerUserId: principal.userId, agentUserId }, { event, record: String(ctx.now()) }, POOL_VOICE);
    },
    play: async ({ principal }: ListBuddySessionsParams): Promise<void> => {
      const { agentUserId } = await requireCompanion(ctx, principal.userId);
      await stampSeen(ctx.db, agentUserId, ctx.now());
      await react({ ownerUserId: principal.userId, agentUserId }, { event: "played", record: String(ctx.now()) }, POOL_VOICE);
    },
  };
}
