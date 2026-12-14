// domain/rpg/verbs/read/get-game — getGame (D58). The takeover's mode read + the honest-arms
// delivery verdicts (`effectiveDelivery`, which folds in the model write path for this game's mode; `canPopulate` =
// the structured writer the host born-state round needs — one resolve, both answers). The read-only flag itself is
// the tracker view's. Member-gated.

import type { RpgGameView } from "@orb/contracts/rpg";
import type { ReadGameVerdictParams } from "#src/domain/rpg/contract/params.ts";
import type { RpgContext, RpgService } from "#src/domain/rpg/contract/service.ts";
import { resolveMember } from "#src/domain/rpg/guard.ts";
import { currentSnapshotState } from "#src/domain/rpg/snapshot-edit.ts";
import { deriveEffectiveDelivery } from "#src/domain/rpg/substrate/readonly-axis.ts";
import { NEXT_TURN_PREVIEW } from "#src/domain/rpg/substrate/rpg-ops.ts";

export function createGetGame(ctx: RpgContext): Pick<RpgService, "getGame"> {
  async function getGame(params: ReadGameVerdictParams): Promise<RpgGameView> {
    const { game } = await resolveMember(ctx, params.principal, params.chatId);
    const funderUserId = await ctx.resolveRoomFunder(params.chatId);
    const { trackersReadOnly, foldGuarded, canPopulate, structuredUnavailable } = await ctx.resolveStateDelivery(
      params.chatId,
      funderUserId,
      NEXT_TURN_PREVIEW,
      params.signal,
    );
    // The fold verdict builds the fold's list, so it is asked only where a fold would ride.
    const foldAsked = game.config.extractionMode === "folded" && !trackersReadOnly && !foldGuarded && funderUserId !== null;
    const foldWithheld = foldAsked && (await ctx.resolveFoldWithheld(params.chatId, funderUserId, await currentSnapshotState(ctx, game), params.signal));
    const verdicts = { trackersReadOnly, foldGuarded, foldWithheld, structuredUnavailable, stateRoundOverflow: null };
    // Price the round only when one runs (a read-only or folding room sends no post-commit request), and only for
    // the funder: the fix is their own connection's setting, which no other member can reach.
    const roundRuns = deriveEffectiveDelivery(game.config.extractionMode, verdicts).path === "tool-round";
    const stateRoundOverflow =
      roundRuns && funderUserId === params.principal.userId
        ? await ctx.resolveStateRoundFit(params.chatId, funderUserId, await currentSnapshotState(ctx, game), params.signal)
        : null;
    return {
      id: game.id,
      mode: game.mode,
      status: game.status,
      canPopulate,
      extractionMode: game.config.extractionMode,
      // EFF-3 — the knob is what the host ASKED for; this is what the room's connection actually does with it,
      // off the SAME one resolve above (D112 (4)'s freshness lie: a fold-guarded room read "Live" while it
      // rounded a beat behind). The derivation is rpg's law, homed beside the readonly axis it shares inputs with.
      effectiveDelivery: deriveEffectiveDelivery(game.config.extractionMode, { ...verdicts, stateRoundOverflow }),
      publicConfig: {
        statProfile: game.config.statProfile,
        // The ruleset setting: member-safe AND member-needed (the dice-ask row above the composer
        // publishes this ruleset's dice; a freeform game publishes none).
        ruleset: game.config.ruleset,
        dateMode: game.config.dateMode, // the ambient-date display mode (member-safe)
        immersiveHtml: game.config.features.immersiveHtml,
        // P5 (§5.4/§6.4) — the wand's game affordance gates + the choice-click behavior (member-safe).
        cyoa: game.config.features.cyoa,
        cyoaChoiceBehavior: game.config.features.cyoaChoiceBehavior,
        plotProgression: game.config.features.plotProgression,
      },
    };
  }
  return { getGame };
}
