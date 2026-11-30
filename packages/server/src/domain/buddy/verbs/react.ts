// verbs: createRecordHostEvent — one host event's whole effect on the familiar: its mood, stat and bond (`BUDDY_EVENT_DEFS`),
// then at most one reaction line for the Den (D362).
//
// A reaction is said only when the user lets the familiar react, the event has not reacted before, and the user's
// cooldown has passed; a failure skips the cooldown. The line is a pool line picked by the event's key. Where
// `REACTION_EVENT_DEFS` names a prompt and the caller holds the familiar's connection, its own model writes the line
// instead, as structured output on a plain call charged to the spend ledger and never to a workspace limit; any
// provider or reply failure keeps the pool line, and any other fault in the model's line is logged and keeps it too.

import type { BuddyReactionSource } from "@orb/contracts/buddy";
import { BUDDY_PET_DEFAULT, BUDDY_REACTION_COOLDOWN_MS } from "@orb/contracts/buddy";
import type { UserId } from "@orb/kit/ids";
import { getLog } from "#foundation/observability";
import type { BuddyContext, HostEvent, ReactionModel, RecordHostEvent } from "../contract/service.ts";
import type { CompanionRow } from "../persistence/companion.ts";
import { recordCompanionEvent, selectCompanion } from "../persistence/companion.ts";
import { insertReaction, reactionState } from "../persistence/reactions.ts";
import { chargeSpend } from "../persistence/spend.ts";
import { companionVoice, moodAt, voiceText } from "../substrate/companion.ts";
import { askReactionLine, poolLine, REACTION_EVENT_DEFS, reactionPool } from "../substrate/reactions.ts";

// The line for an event, and where it came from: the model's when it may write one and answers, else the pool's.
async function lineFor(
  ctx: BuddyContext,
  args: {
    readonly ownerUserId: UserId;
    readonly hostEvent: HostEvent;
    readonly key: string;
    readonly companion: CompanionRow;
    readonly model: ReactionModel | undefined;
  },
): Promise<{ readonly line: string; readonly source: BuddyReactionSource }> {
  const { hostEvent, companion, model } = args;
  const now = ctx.now();
  const pet = companion.pet ?? BUDDY_PET_DEFAULT;
  const pool = poolLine(reactionPool({ event: hostEvent.event, mood: moodAt(companion, now), stats: companion.stats, pet }), args.key);
  const { prompt } = REACTION_EVENT_DEFS[hostEvent.event];
  if (prompt === null || model === undefined) {
    return { line: pool, source: "pool" };
  }
  const happened = hostEvent.detail === undefined ? prompt : `${prompt} ${hostEvent.detail}`;
  const answer = await askReactionLine(ctx, { resolved: model.resolved, voice: voiceText(companionVoice(companion, now)), happened, signal: model.signal });
  await chargeSpend(ctx, args.ownerUserId, answer.usage, model.resolved.provider.metered);
  return answer.line === undefined ? { line: pool, source: "pool" } : { line: answer.line, source: "model" };
}

/** The op that applies a host event to the familiar of its owner and says its reaction line when one is due. A buddy
 *  with no companion row takes nothing. */
export function createRecordHostEvent(ctx: BuddyContext): RecordHostEvent {
  return async (owner, hostEvent, model) => {
    await recordCompanionEvent(ctx.db, owner.agentUserId, hostEvent.event, ctx.now());
    if (!(await ctx.readReactionsOn(owner.ownerUserId))) {
      return;
    }
    const key = `${hostEvent.event}:${hostEvent.record}`;
    const state = await reactionState(ctx.db, owner.agentUserId, key);
    const cooling = state.newestAt !== null && ctx.now() - state.newestAt < BUDDY_REACTION_COOLDOWN_MS;
    if (state.seen || (cooling && !REACTION_EVENT_DEFS[hostEvent.event].bypassesCooldown)) {
      return;
    }
    const companion = await selectCompanion(ctx.db, owner.agentUserId);
    if (companion === undefined) {
      return;
    }
    const say = async (from: ReactionModel | undefined): Promise<void> => {
      const { line, source } = await lineFor(ctx, { ownerUserId: owner.ownerUserId, hostEvent, key, companion, model: from });
      await insertReaction(ctx.db, { agentUserId: owner.agentUserId, eventKey: key, event: hostEvent.event, line, source, at: ctx.now() });
    };
    if (model === undefined) {
      await say(undefined);
      return;
    }
    // Past a provider failure, which already keeps the pool line, a fault in the model's line is logged and the pool
    // line is said instead; the event has already moved the familiar, so only the line is said again.
    try {
      await say(model);
    } catch (err) {
      getLog(ctx.logger).error({ err, event: hostEvent.event }, "buddy: the familiar's model line failed; it says the pool line");
      await say(undefined);
    }
  };
}
