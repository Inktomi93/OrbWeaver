// Chat owns conversion of inert assembly operands into its private query/accounting context.
//
// It also builds the subsystem ops a verb cannot import (`domain-substrate-mediates-subsystems`). The `assembly/`
// and `engine/` bundles below are typed off their implementations, so they ride the verbs' and the engine's deps
// from `service.ts`, never `ChatContext`: a contract type read off an implementation closes a type cycle. The
// context binds the turn gather in `assembly/` with its `memory/` reads, the `memory/backfill/` sweeps, and the
// memory view and strikes. Core-0 §4 has verbs receive subsystems from the composition root.

import type { CanonAdmission, CanonRetirement } from "@orb/contracts/stats";
import type { Db } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import { batchHandle, databaseForOwner } from "@orb/db/wiring-owner";
import { assemblePrompt, assemblePromptWithSlices } from "./assembly/assemble.ts";
import { buildAssemblyBudget } from "./assembly/budget.ts";
import { gatherAssembleContext } from "./assembly/gather.ts";
import { buildHistoryBudget, contextLimitOf, fitCeilingTokens, fitHistoryToWindow, historyRoomTokens, historyTurnTokens } from "./assembly/history-budget.ts";
import { buildTurnMacroContext, freezeVolatileMacros, macroRefusalsOf, previewActionText, renderMacros, resolveNudgeText } from "./assembly/macros.ts";
import type { ChatAssemblyOps } from "./assembly/ops.ts";
import { namesWithParts, resolvedSequenceBreakers, speakerNamesFrom, speakerNamesOf } from "./assembly/sampler-names.ts";
import { shape, toShapeCanon } from "./assembly/shape.ts";
import { shapeContextForSpeaker, speakerCue, voiceContextForSpeaker } from "./assembly/speaker-card.ts";
import { buildShapeTrace } from "./assembly/trace.ts";
import { buildTurnUserMacros } from "./assembly/user-macros.ts";
import { loadCharacterCardLore, loadInheritedWorldBooks } from "./assembly/world-info/pool.ts";
import type { SmartArbitrationResult } from "./contract/arbitration.ts";
import type { ChatBoundBackfillOps } from "./contract/bound-backfill.ts";
import type { ChatContext, ResolveAnchorOp } from "./contract/context.ts";
import type { MemoryConfig, ResolveBackfillMemoryConfig } from "./contract/memory.ts";
import type { ResolvedAnchor } from "./contract/views.ts";
import type { ChatAssemblyContext } from "./contract/wiring.ts";
import { runAutoMode } from "./engine/auto-mode.ts";
import { characterLine } from "./engine/character-line.ts";
import { rerankPick } from "./engine/rerank-pick.ts";
import { driveRound } from "./engine/round.ts";
import { humanPlayerNames, resolveMentions, resolveNameMentions, selectSpeakers } from "./engine/select-speakers.ts";
import { smartArbitrate } from "./engine/smart-arbitrate.ts";
import { resolveTurnIdentity } from "./engine/turn-identity.ts";
import { backfillGroupCharacters, backfillMemory } from "./memory/backfill/backfill.ts";
import { estimateMemoryBackfillCalls } from "./memory/backfill/estimate.ts";
import { restampStrikeSeqsStatement } from "./memory/persistence/strikes.ts";
import { recallMemory } from "./memory/recall/recall.ts";
import {
  buildMemoryView,
  forkMemoryStrikes,
  reorderLiftsRoomStrike,
  restampStrikesForHandoff,
  restoreMemoryStrike,
  writeMemoryStrike,
} from "./memory/strikes.ts";
import { emptyMemoryScopePredicate, loadBackfillChatIds } from "./persistence/backfill-scope.ts";
import { loadTranscriptNames } from "./substrate/chat-identity.ts";
import { resolveAnchorState } from "./substrate/participants-humans.ts";

// The pin's standing, plus the persona owner's handle when the pin is held.
async function resolveAnchor(ctx: ChatContext, ...[participants, anchorPersonaId]: Parameters<ResolveAnchorOp>): Promise<ResolvedAnchor> {
  const state = await resolveAnchorState(ctx, participants, anchorPersonaId);
  if (state !== "held" || anchorPersonaId === null) {
    return { state, ownerHandle: null };
  }
  const ownerId = (await ctx.ownerReads.personas([anchorPersonaId])).get(anchorPersonaId)?.ownerId ?? null;
  const publics = ownerId === null ? null : await ctx.resolveUserPublics(ownerId, anchorPersonaId);
  return { state, ownerHandle: publics?.handle ?? null };
}

/** The `assembly/` entries `service.ts` hands to the verbs, the engine and the substrate passes that run assembly. */
export const chatAssemblyOps: ChatAssemblyOps = {
  resolveSequenceBreakers: resolvedSequenceBreakers,
  turnSpeakerNames: speakerNamesOf,
  speakerNamesBeforeAssembly: speakerNamesFrom,
  allowedNameWords: namesWithParts,
  buildPrompt: assemblePrompt,
  macroRefusalsOf,
  buildPromptWithSlices: assemblePromptWithSlices,
  buildAssemblyBudget,
  shapeTurn: shape,
  toShapeCanon,
  buildShapeTrace,
  shapeContextForSpeaker,
  voiceContextForSpeaker,
  speakerCue,
  buildTurnMacroContext,
  freezeVolatileMacros,
  renderMacros,
  loadCharacterCardLore,
  loadInheritedWorldBooks,
  resolveNudgeText,
  previewActionText,
  buildTurnUserMacros,
  fitHistory: fitHistoryToWindow,
  historyTurnTokens,
  historyRoomTokens,
  buildHistoryBudget,
  contextLimitOf,
  fitCeiling: fitCeilingTokens,
};

/** The `engine/` arbitration, round, auto-mode and identity entries the turn verbs run, bound beside {@link chatAssemblyOps}. */
export const chatTurnEngineOps = {
  resolveTurnIdentity,
  selectSpeakers,
  resolveMentions,
  resolveNameMentions,
  humanPlayerNames,
  smartArbitrate: (params: Parameters<typeof smartArbitrate>[0]): Promise<SmartArbitrationResult> => smartArbitrate(params, chatAssemblyOps.allowedNameWords),
  characterLine,
  rerankPick,
  driveRound,
  runAutoMode,
};

/**
 * Preserve each operation's mutable batch across the accounting seam.
 * @remarks The seam receives the handle the caller supplied, never a re-minted one: every verb passes `ctx.db`,
 * which is the connection `input.db` names, so the handle and the operation's connection are the same.
 */
export function createChatContext(input: ChatAssemblyContext): ChatContext {
  const ctx: ChatContext = {
    ...input,
    db: databaseForOwner(input.db),
    applyStatsDelta: (batch, _db, delta) => input.applyStatsDelta(batchHandle(batch), input.db, delta),
    applyCharacterStatsDelta: (batch, _db, delta) => input.applyCharacterStatsDelta(batchHandle(batch), input.db, delta),
    settleRetainedChatRebase: (batch, _db, scope) => input.settleRetainedChatRebase(batchHandle(batch), input.db, scope),
    bumpStatsCanonVersion: (batch, _db, ownerId) => input.bumpStatsCanonVersion(batchHandle(batch), input.db, ownerId),
    shiftCharacterCensus: (batch, _db, shift) => input.shiftCharacterCensus(batchHandle(batch), input.db, shift),
    recordLedgerSpend: (batch, _db, spend) => input.recordLedgerSpend(batchHandle(batch), input.db, spend),
    prepareCanonRetirement: async (_db, scope): Promise<CanonRetirement<BatchStmt[], Db>> => {
      const retirement = await input.prepareCanonRetirement(input.db, scope);
      return {
        beforeDelete: (batch) => retirement.beforeDelete(batchHandle(batch), input.db),
        afterDelete: (batch) => retirement.afterDelete(batchHandle(batch), input.db),
        refused: retirement.refused,
      };
    },
    prepareCanonAdmission: async (_db, room): Promise<CanonAdmission<BatchStmt[], Db>> => {
      const admission = await input.prepareCanonAdmission(input.db, room);
      return {
        beforeSeat: (batch) => admission.beforeSeat(batchHandle(batch), input.db),
        afterSeat: (batch) => admission.afterSeat(batchHandle(batch), input.db),
        refused: admission.refused,
      };
    },
    nameWords: chatAssemblyOps.allowedNameWords,
    resolveAnchor: (participants, anchorPersonaId) => resolveAnchor(ctx, participants, anchorPersonaId),
    gatherAssembleContext: (...args) => gatherAssembleContext({ ctx, memoryOps: { recallMemory, loadTranscriptNames } }, ...args),
    memoryStrikes: {
      view: (args) => buildMemoryView(ctx, args),
      strike: (args) => writeMemoryStrike(ctx, args),
      restore: (args) => restoreMemoryStrike(ctx, args),
      restampForHandoff: (chatId, pairs) => restampStrikesForHandoff(ctx, chatId, pairs),
      restampSeqsAfterReorder: (chatId) => restampStrikeSeqsStatement(ctx.db, chatId),
      reorderLiftsStrike: (args) => reorderLiftsRoomStrike(ctx, args),
      forkStrikes: (args) => forkMemoryStrikes(ctx, args),
    },
  };
  return ctx;
}

/** Singular pre-enable estimates ignore that host's opt-out; bulk estimates honor every host's live switch. */
export function createChatBoundBackfillOps(
  input: ChatAssemblyContext,
  resolveMemoryConfig: ResolveBackfillMemoryConfig,
  readDefaults: () => MemoryConfig,
): ChatBoundBackfillOps {
  const ctx = createChatContext(input);
  return {
    isMemoryEnabled: async (hostUserId) => (await resolveMemoryConfig(hostUserId)).mode !== "off",
    emptyMemoryScope: async (hostUserId) => ((await loadBackfillChatIds(ctx.db, hostUserId)).length === 0 ? emptyMemoryScopePredicate(hostUserId) : null),
    backfill: {
      memory: (args) => backfillMemory(ctx, args, resolveMemoryConfig),
      groupCharacters: (args) => backfillGroupCharacters(ctx, args),
      estimateMemory: (args) =>
        estimateMemoryBackfillCalls(ctx, args, args.ownerId === null ? resolveMemoryConfig : (): Promise<MemoryConfig> => Promise.resolve(readDefaults())),
    },
  };
}
