import type { RpgGameFeatures } from "@orb/contracts/rpg";

/** Is a game's config DECEPTION-ACTIVE? True when either hidden channel is on — the ONE
 *  predicate that (a) gates the teaching-block composition and (b) drives the member reasoning-host-only strip.
 *  Homed here so the injected chat op (`resolveReasoningHostOnly`) and the reminder assembler agree on ONE
 *  definition — a drift between "teach deception" and "strip reasoning" would leak the thinking channel. */
export function isDeceptionActive(features: RpgGameFeatures): boolean {
  return features.deception || features.omniscience;
}

/** How many tracker DEFINITIONS one game may carry (the array had no cap at all while every
 *  sibling vocabulary has one). Sized off what the trackers actually feed: every def can reach the model's
 *  reminder and the panel, so the ceiling is a prompt-budget shape constant like
 *  {@link RPG_PROFILE_MAX_ATTRIBUTES}, generous enough that no real game meets it (the packaged d20 seed is
 *  a handful) and low enough that an editor bug or a runaway import cannot make a turn unpromptable. */
export const RPG_CONFIG_MAX_TRACKERS = 64;
