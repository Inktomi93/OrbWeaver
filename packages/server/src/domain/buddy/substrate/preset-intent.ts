// domain/buddy/substrate/preset-intent — the one place a familiar's turn gets its generation knobs. A build step
// and a chat-area round both fold the user's `buddy.preset` through `foldGenerationParams` and `statedOnConnection` — the
// first two calls chat's turn pipeline makes — so equal preset values sample a build and a chat turn identically, with
// ONE substitution: the output cap a preset does not state. Chat leaves it unset and the runner sends the shared 2048,
// which is right for a plain reply; a familiar step spends the cap on its reasoning and then writes a reply and a tool
// call, so it materializes its own. The preset's Max context is dropped: D366's session context size is that
// knob's home for a familiar, and a preset must not widen it behind the user's back.

import type { RolePresetParams, UserIntent } from "@orb/contracts/preset";
import { foldGenerationParams } from "@orb/contracts/preset";
import type { Resolved, SentIntent, WordedIntent, WordFreeIntent } from "@orb/inference";
import { resolveSideGenSampling, statedOnConnection } from "@orb/inference";
import { BUDDY_CARRY, buddyOutputCap } from "../contract/loop.ts";

/** The preset folded the way a familiar turn folds it, before the session sizes its output cap: what the turn's route
 *  is asked with. */
export function presetFold(preset: RolePresetParams | undefined): UserIntent {
  const { maxContextTokens: _sessionHome, ...folded } = foldGenerationParams(preset ?? {}, []);
  return folded;
}

/** A familiar turn's generation intent, for the session it runs on. No preset (`undefined`) is the loop's own defaults
 *  under the same fold, so the no-preset turn is byte-identical to the hand-built intent this replaced apart from the
 *  cap above. */
export function presetIntent(intent: WordedIntent, connection: Resolved, size: number): SentIntent {
  const stated = statedOnConnection(intent, connection);
  return { ...stated, maxOutputTokens: buddyOutputCap(stated.maxOutputTokens, size), carryReasoning: BUDDY_CARRY };
}

/** A side turn's posture with no preset behind it. It states no word list, so it sends as it is. */
export function postureIntent(posture: UserIntent): WordFreeIntent {
  const { wordLists: _lists, wordExtras: _extras, slopList: _slop, ...intent } = resolveSideGenSampling(posture);
  return intent;
}
