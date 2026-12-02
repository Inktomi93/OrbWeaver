// domain/buddy/substrate/preset-intent — the one place a familiar's turn gets its generation knobs (4483). A build step
// and a chat-area round both fold the user's `buddy.preset` through `foldGenerationParams` and `statedIntent` — the
// first two calls chat's turn pipeline makes — so equal preset values sample a build and a chat turn identically, with
// ONE substitution: the output cap a preset does not state. Chat leaves it unset and the runner sends the shared 2048,
// which is right for a plain reply; a familiar step spends the cap on its reasoning and then writes a reply and a tool
// call, so it materializes its own (4497). The preset's Max context is dropped: D366's session context size is that
// knob's home for a familiar, and a preset must not widen it behind the user's back.

import type { GenerationCapability } from "@orb/contracts/inference";
import type { RolePresetParams, UserIntent } from "@orb/contracts/preset";
import { foldGenerationParams, statedIntent } from "@orb/contracts/preset";
import { BUDDY_CARRY, buddyOutputCap } from "../contract/loop.ts";

/** A familiar turn's generation intent, for the session it runs on. No preset (`undefined`) is the loop's own defaults
 *  under the same fold, so the no-preset turn is byte-identical to the hand-built intent this replaced apart from the
 *  cap above. */
export function presetIntent(preset: RolePresetParams | undefined, generation: GenerationCapability, size: number): UserIntent {
  const { maxContextTokens: _sessionHome, ...folded } = foldGenerationParams(preset ?? {}, []);
  const stated = statedIntent(folded, generation);
  return { ...stated, maxOutputTokens: buddyOutputCap(stated.maxOutputTokens, size), carryReasoning: BUDDY_CARRY };
}
