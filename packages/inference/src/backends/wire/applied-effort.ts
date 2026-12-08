// The APPLIED-effort read: each hosted wire reads the effort word back off the OPTIONS it
// built — the anthropic `providerOptions.anthropic.effort` / `thinking.type`, the openai-compatible V4
// `reasoning`, the openrouter `providerOptions.openrouter.reasoning.effort` — and narrows it onto the preset's
// `INTENT_EFFORT_LEVELS` tuple (the `reasoning_effort` column's CHECK). Reading the built options rather than recomputing from
// the funnel's knobs is what keeps "what we spelled" and "what we recorded" one fact; a word the tuple does not
// know (or no word at all) is `null` — unrecorded, never guessed.

import type { IntentEffortLevel } from "@orb/contracts/preset";
import { INTENT_EFFORT_LEVELS } from "@orb/contracts/preset";

function isIntentEffortLevel(value: string): value is IntentEffortLevel {
  return INTENT_EFFORT_LEVELS.includes(value);
}

/** A wire value → our effort word, or `null` when it is not a string in the tuple. */
export function effortWordOf(value: unknown): IntentEffortLevel | null {
  return typeof value === "string" && isIntentEffortLevel(value) ? value : null;
}
