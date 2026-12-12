// domain/chat/substrate/turn-intent — the generation params a chat turn runs under, the one home both the turn and its
// previews read, so a knob the turn strips or defaults never moves a preview's budget, role level or carry rung.

import type { UserIntent } from "@orb/contracts/preset";
import { foldGenerationParams, materializeMaxOutput } from "@orb/contracts/preset";
import type { Resolved } from "@orb/inference";
import { statedOnConnection } from "@orb/inference";

/** The preset's params with the host's extra stops joined on, a value no offered route's model takes removed (D68), and
 *  the effective output length materialized once: the single value fit, shape and request read. */
export function effectiveTurnIntent(connection: Resolved<"chat">, params: UserIntent, extraStopSequences: readonly string[] | undefined): UserIntent {
  return materializeMaxOutput(statedOnConnection(foldGenerationParams(params, extraStopSequences), connection));
}
