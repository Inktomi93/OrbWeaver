// domain/buddy/substrate/preset-intent — the one place a familiar's turn gets its generation knobs. A build step
// and a chat-area round both fold the user's `buddy.preset` through `foldGenerationParams` and `statedOnConnection` — the
// first two calls chat's turn pipeline makes — so equal preset values sample a build and a chat turn identically, with
// ONE substitution: the output cap a preset does not state. Chat leaves it unset and the runner sends the shared 2048,
// which is right for a plain reply; a familiar step spends the cap on its reasoning and then writes a reply and a tool
// call, so it materializes its own. The preset's Max context is dropped: D366's session context size is that
// knob's home for a familiar, and a preset must not widen it behind the user's back.
//
// The cap and the carry rung go into the turn's route question, so the door weighs the params the request sends. The
// cap is held under the reply share of the SMALLEST session any offered route gives, never the share of the route the
// door picks: a cap read off the picked route could move the pick, and the next pick the cap, with no end. Read off
// the smallest session, the cap is one value before the door is asked, and it fits the session of whichever route the
// door picks.

import type { BUDDY_TASK } from "@orb/contracts/inference";
import type { RolePresetParams, UserIntent } from "@orb/contracts/preset";
import { foldGenerationParams } from "@orb/contracts/preset";
import type { Resolved, SentIntent, ToolListing, TurnAsk, WordedIntent, WordFreeIntent } from "@orb/inference";
import { buddyTurnAsk, resolveSideGenSampling, statedOnConnection } from "@orb/inference";
import { BUDDY_CARRY, buddyOutputCap } from "../contract/loop.ts";

/** The preset folded the way a familiar turn folds it, before the session sizes its output cap: what the turn's route
 *  is asked with. */
export function presetFold(preset: RolePresetParams | undefined): UserIntent {
  const { maxContextTokens: _sessionHome, ...folded } = foldGenerationParams(preset ?? {}, []);
  return folded;
}

/** A familiar turn's question to its route door: its preset under the reply cap and carry rung the request sends.
 *  `smallestSession` is the smallest session any of the connection's offered routes gives (`smallestSessionOf`). */
export function familiarTurnAsk<E extends ToolListing>(
  connection: Resolved<typeof BUDDY_TASK>,
  intent: WordedIntent,
  smallestSession: number,
  tools: E,
): TurnAsk<"buddy", SentIntent, E, readonly [], "familiar-turn"> {
  const stated = statedOnConnection(intent, connection).maxOutputTokens;
  return buddyTurnAsk(connection, { intent, maxOutputTokens: buddyOutputCap(stated, smallestSession), carryReasoning: BUDDY_CARRY, tools });
}

/** A side turn's posture with no preset behind it. It states no word list, so it sends as it is. */
export function postureIntent(posture: UserIntent): WordFreeIntent {
  const { wordLists: _lists, wordExtras: _extras, slopList: _slop, ...intent } = resolveSideGenSampling(posture);
  return intent;
}
