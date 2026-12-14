import type { GenerationRead } from "@orb/contracts/inference";
import { isTurnEstimated } from "@orb/contracts/inference";

/** MAY this wire continue a DELIVERED trailing-assistant row? The CAPABILITY half only — the assembler
 *  ANDs it with "no tools ride this turn", the transport with "the array actually ends on an assistant row".
 *  An estimated cell (no tier measured it) does not block the user's continue: the server is the judge. */
export function acceptsAssistantPrefill({ generation, leaves }: GenerationRead): boolean {
  return generation.turns?.assistantPrefill === true || isTurnEstimated(leaves, "assistantPrefill");
}
