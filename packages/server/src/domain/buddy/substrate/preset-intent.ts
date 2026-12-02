// domain/buddy/substrate/preset-intent — the one place a familiar's turn gets its generation knobs (4483). A build step
// and a chat-area round both fold the user's `buddy.preset` through `foldGenerationParams`, `statedIntent` and
// `materializeMaxOutput` — literally the three calls chat's turn pipeline makes — so equal preset values sample a build
// and a chat turn identically. The preset's Max context is dropped: D366's session context size is that knob's home for
// a familiar, and a preset must not widen it behind the user's back.

import type { GenerationCapability } from "@orb/contracts/inference";
import type { RolePresetParams, UserIntent } from "@orb/contracts/preset";
import { foldGenerationParams, materializeMaxOutput, statedIntent } from "@orb/contracts/preset";
import { BUDDY_CARRY } from "../contract/loop.ts";

/** A familiar turn's generation intent. No preset (`undefined`) is the loop's own defaults under the same fold, so the
 *  no-preset turn is byte-identical to the hand-built intent this replaced. */
export function presetIntent(preset: RolePresetParams | undefined, generation: GenerationCapability): UserIntent {
  const { maxContextTokens: _sessionHome, ...folded } = foldGenerationParams(preset ?? {}, []);
  return { ...materializeMaxOutput(statedIntent(folded, generation)), carryReasoning: BUDDY_CARRY };
}
