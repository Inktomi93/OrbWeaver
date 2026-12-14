// transport/trpc/routers/rpg — the rpg-game transport surface. Thin: validate → `ctx.services.rpg.<verb>`
// ({ principal: ctx.auth, ...input }) — the `chat.ts` router shape. W2 exposes the FULL verb surface.
//
// AUTHZ IS ENTIRELY INSIDE THE VERBS (never a router-tier gate). rpg has NO `ownerId` — a game's authority
// derives `rpg_games.chatId → chat_participants` (D18/D20), resolved by the injected `getMembership` op at
// `domain/rpg/guard.ts`. Every gated verb collapses a non-member to ONE leak-free `DomainNotFound` → NOT_FOUND
// (indistinguishable from a no-game chat — the cross-tenant trust boundary), and a present non-host member
// reaching a host-only plane to `DomainForbidden` → FORBIDDEN (the action, not the chat, is gated). So EVERY
// verb proc here is a chatId-scoped, cross-tenant-sensitive surface: the cross-tenant sweep classifies each
// PROBED (a stranger passing a foreign chatId must see NOT_FOUND), never EXEMPT. `createGame` gates on the
// caller's OWN membership directly (the game row doesn't exist yet) with the SAME leak-free collapse.
//
// Wire input schemas are DERIVED from `@orb/contracts/rpg` (`inputs.ts` — the actor/tracker shapes + enums are
// reused, never re-spelled at the transport edge, §5.5); the router only wires them to the verbs.
//
// The per-game LIVE event stream is not on this router: it is the `rpg` ROOM of the multiplexed socket (`transport/trpc/stream/sources/rpg.ts`), which carries the SAME
// chat-membership authority verbatim — accept-always at attach (withhold-not-throw: a game may be born while
// a client is attached), then the `chatEventBounds` probe re-run PER YIELD so a kicked member stops
// receiving. It gained per-room fault isolation on the way: a throw from that probe is now a `roomFailed`
// control frame on a surviving socket instead of a terminal frame that ends the stream. This is also the
// stream whose third-always-on-connection cost caused the measured starvation incident; at one
// socket per tab that class no longer exists.

import { rpgAddJournalEntryInputSchema, rpgQuestSchema } from "@orb/contracts/rpg";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { strictTwin } from "@orb/kit/zod-schema";
import { z } from "zod";
import {
  handDoorResultSchema,
  populateResultSchema,
  promoteActorResultSchema,
  resyncResultSchema,
  rollDiceResultSchema,
  rpgCheckpointViewSchema,
  rpgConfigViewSchema,
  rpgCreateCheckpointInputSchema,
  rpgCreateGameInputSchema,
  rpgDeleteJournalEntryInputSchema,
  rpgDeleteQuestInputSchema,
  rpgDismissActorInputSchema,
  rpgEditJournalEntryInputSchema,
  rpgEditQuestObjectiveInputSchema,
  rpgEditSnapshotInputSchema,
  rpgGameViewSchema,
  rpgJournalEntryViewSchema,
  rpgListJournalInputSchema,
  rpgListTurnToolCallsInputSchema,
  rpgPatchActorInputSchema,
  rpgPatchSheetInputSchema,
  rpgPopulateFromCharacterInputSchema,
  rpgPromoteActorInputSchema,
  rpgReadGameInputSchema,
  rpgRestoreCheckpointInputSchema,
  rpgRevealViewSchema,
  rpgRollDiceInputSchema,
  rpgTrackerViewSchema,
  rpgTurnToolCallsViewSchema,
  rpgUpdateConfigInputSchema,
  rpgUpsertQuestInputSchema,
} from "#domain/rpg";
import { authedProcedure, procedureSignal, t } from "../trpc.ts";

export const rpgRouter = t.router({
  // ── writes (host-gated shared planes + member own-row writes; authz INSIDE each verb) ──────────────────
  createGame: authedProcedure
    .output(z.void())
    .input(rpgCreateGameInputSchema)
    .mutation(({ ctx, input }) => ctx.services.rpg.createGame({ principal: ctx.auth, ...input })),
  updateConfig: authedProcedure
    .output(z.void())
    .input(strictTwin(rpgUpdateConfigInputSchema))
    .mutation(({ ctx, input }) => ctx.services.rpg.updateConfig({ principal: ctx.auth, ...input })),
  patchSheet: authedProcedure
    .output(z.void())
    .input(strictTwin(rpgPatchSheetInputSchema))
    .mutation(({ ctx, input }) => ctx.services.rpg.patchSheet({ principal: ctx.auth, ...input })),
  editSnapshot: authedProcedure
    .output(handDoorResultSchema)
    .input(rpgEditSnapshotInputSchema)
    .mutation(({ ctx, input }) => ctx.services.rpg.editSnapshot({ principal: ctx.auth, ...input })),
  // R1 — the OP-SHAPED actor door + its removal gesture (they replaced `editSnapshot`'s `actorState` image,
  // which that verb now refuses). Host-gated INSIDE each verb like every shared-plane write; both are
  // chatId-scoped, so the cross-tenant sweep classifies them PROBED.
  patchActor: authedProcedure
    .output(handDoorResultSchema)
    .input(strictTwin(rpgPatchActorInputSchema))
    .mutation(({ ctx, input }) => ctx.services.rpg.patchActor({ principal: ctx.auth, ...input })),
  dismissActor: authedProcedure
    .output(handDoorResultSchema)
    .input(strictTwin(rpgDismissActorInputSchema))
    .mutation(({ ctx, input }) => ctx.services.rpg.dismissActor({ principal: ctx.auth, ...input })),
  // R4 — the PROMOTION doorway (`dismissActor`'s opposite). Also chatId-scoped and host-gated inside the verb,
  // so the cross-tenant sweep classifies it PROBED like every sibling; note that it is the ONE rpg proc whose
  // write reaches outside the game (a character card + a roster seat), which is exactly why the verb resolves
  // the host FIRST and threads that userId into the injected mint.
  promoteActor: authedProcedure
    .output(promoteActorResultSchema)
    .input(strictTwin(rpgPromoteActorInputSchema))
    .mutation(({ ctx, input }) => ctx.services.rpg.promoteActor({ principal: ctx.auth, ...input })),
  upsertQuest: authedProcedure
    .output(rpgQuestSchema.shape.id)
    .input(rpgUpsertQuestInputSchema)
    .mutation(({ ctx, input }) => ctx.services.rpg.upsertQuest({ principal: ctx.auth, ...input })),
  editQuestObjective: authedProcedure
    .output(z.void())
    .input(rpgEditQuestObjectiveInputSchema)
    .mutation(({ ctx, input }) => ctx.services.rpg.editQuestObjective({ principal: ctx.auth, ...input })),
  deleteQuest: authedProcedure
    .output(z.void())
    .input(rpgDeleteQuestInputSchema)
    .mutation(({ ctx, input }) => ctx.services.rpg.deleteQuest({ principal: ctx.auth, ...input })),
  addJournalEntry: authedProcedure
    .output(typeIdSchema(ID_PREFIX.rpgJournal))
    .input(rpgAddJournalEntryInputSchema)
    .mutation(({ ctx, input }) => ctx.services.rpg.addJournalEntry({ principal: ctx.auth, ...input })),
  editJournalEntry: authedProcedure
    .output(z.void())
    .input(rpgEditJournalEntryInputSchema)
    .mutation(({ ctx, input }) => ctx.services.rpg.editJournalEntry({ principal: ctx.auth, ...input })),
  deleteJournalEntry: authedProcedure
    .output(z.void())
    .input(rpgDeleteJournalEntryInputSchema)
    .mutation(({ ctx, input }) => ctx.services.rpg.deleteJournalEntry({ principal: ctx.auth, ...input })),
  createCheckpoint: authedProcedure
    .output(typeIdSchema(ID_PREFIX.rpgCheckpoint))
    .input(rpgCreateCheckpointInputSchema)
    .mutation(({ ctx, input }) => ctx.services.rpg.createCheckpoint({ principal: ctx.auth, ...input })),
  restoreCheckpoint: authedProcedure
    .output(z.void())
    .input(rpgRestoreCheckpointInputSchema)
    .mutation(({ ctx, input }) => ctx.services.rpg.restoreCheckpoint({ principal: ctx.auth, ...input })),
  rollDice: authedProcedure
    .output(rollDiceResultSchema)
    .input(rpgRollDiceInputSchema)
    .mutation(({ ctx, input }) => ctx.services.rpg.rollDice({ principal: ctx.auth, ...input })),
  // §3.3 dangling-pointer HEAL — HOST-gated (a stamped-id write boundary): null a `metadata.rpg` pointer at a
  // game that no longer exists (a pre-fix fork / any desync). Chat-scoped (the chatId-only read envelope); a
  // non-member collapses to leak-free NOT_FOUND, a non-host member to FORBIDDEN, a LIVE game to a refusal.
  detachDanglingPointer: authedProcedure
    .output(z.void())
    .input(rpgReadGameInputSchema)
    .mutation(({ ctx, input }) => ctx.services.rpg.detachDanglingPointer({ principal: ctx.auth, ...input })),
  // §1.3 resyncFromStory — HOST-gated (a stamped-id write + model-call boundary): re-read a deep story window
  // and rebuild the tracked state. The host authority gate lives INSIDE the verb (`resolveHost`), so a
  // non-member stranger collapses to leak-free NOT_FOUND and a non-host member to FORBIDDEN BEFORE any model
  // call — a member can never trigger the host-principal model call. Chat-scoped (the chatId-only read envelope).
  resyncFromStory: authedProcedure
    .output(resyncResultSchema)
    .input(rpgReadGameInputSchema)
    .mutation(({ ctx, input, signal }) => ctx.services.rpg.resyncFromStory({ principal: ctx.auth, ...input, signal: procedureSignal(signal) })),
  // populateFromCharacter — HOST-gated (a stamped-id write + model-call boundary): read ONE character's card +
  // the room's opening line and fill the BORN state (the identity sheet's hand-only title/level, the starting
  // inventory + purse, background-implied quests). The host authority gate lives INSIDE the verb
  // (`resolveHost`), so a non-member collapses to leak-free NOT_FOUND and a non-host member to FORBIDDEN BEFORE
  // any model call. Actor-scoped; an actor with no card is refused there too.
  populateFromCharacter: authedProcedure
    .output(populateResultSchema)
    .input(strictTwin(rpgPopulateFromCharacterInputSchema))
    .mutation(({ ctx, input, signal }) => ctx.services.rpg.populateFromCharacter({ principal: ctx.auth, ...input, signal: procedureSignal(signal) })),

  // ── reads (member-gated; getConfigView host-gated — the leak-free NOT_FOUND collapse INSIDE the verb) ──
  getGame: authedProcedure
    .output(rpgGameViewSchema)
    .input(rpgReadGameInputSchema)
    .query(({ ctx, input, signal }) => ctx.services.rpg.getGame({ principal: ctx.auth, ...input, signal: procedureSignal(signal) })),
  getTrackerView: authedProcedure
    .output(rpgTrackerViewSchema)
    .input(rpgReadGameInputSchema)
    .query(({ ctx, input, signal }) => ctx.services.rpg.getTrackerView({ principal: ctx.auth, ...input, signal: procedureSignal(signal) })),
  listJournal: authedProcedure
    .output(z.array(rpgJournalEntryViewSchema).readonly())
    .input(rpgListJournalInputSchema)
    .query(({ ctx, input }) => ctx.services.rpg.listJournal({ principal: ctx.auth, ...input })),
  countJournal: authedProcedure
    .output(z.int().nonnegative())
    .input(rpgReadGameInputSchema)
    .query(({ ctx, input }) => ctx.services.rpg.countJournal({ principal: ctx.auth, ...input })),
  // WHAT THE MODEL DID (TOOLCALLS-INVISIBLE, arm A) — member-gated inside the verb, like every read above it.
  listTurnToolCalls: authedProcedure
    .output(z.array(rpgTurnToolCallsViewSchema).readonly())
    .input(rpgListTurnToolCallsInputSchema)
    .query(({ ctx, input }) => ctx.services.rpg.listTurnToolCalls({ principal: ctx.auth, ...input })),
  getConfigView: authedProcedure
    .output(rpgConfigViewSchema)
    .input(rpgReadGameInputSchema)
    .query(({ ctx, input }) => ctx.services.rpg.getConfigView({ principal: ctx.auth, ...input })),
  // §3.6 HOST-reveal read — the eye + standing-lie inventory (host-gated; leak-free NOT_FOUND for a member INSIDE the verb).
  revealHidden: authedProcedure
    .output(rpgRevealViewSchema)
    .input(rpgReadGameInputSchema)
    .query(({ ctx, input }) => ctx.services.rpg.revealHidden({ principal: ctx.auth, ...input })),
  listCheckpoints: authedProcedure
    .output(z.array(rpgCheckpointViewSchema).readonly())
    .input(rpgReadGameInputSchema)
    .query(({ ctx, input }) => ctx.services.rpg.listCheckpoints({ principal: ctx.auth, ...input })),
});
