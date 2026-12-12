// domain/chat/substrate/turn-intent — the generation params a chat turn runs under, the one home both the turn and its
// previews read, so a knob the turn strips or defaults, or a host stop it joins, never moves a preview's route, budget,
// role level or carry rung. The stops are a required argument and `hostStopSequences` the one read of them, so a preview
// that leaves them out does not compile.

import type { UserIntent } from "@orb/contracts/preset";
import { foldGenerationParams, materializeMaxOutput } from "@orb/contracts/preset";
import type { Resolved } from "@orb/inference";
import { statedOnConnection } from "@orb/inference";
import type { ChatBehaviorInputs } from "../contract/foreign.ts";
import { DEFAULT_CHAT_BEHAVIOR } from "../contract/foreign.ts";

/** The host's custom stopping strings, the stops a turn joins onto its params. */
export function hostStopSequences(chatBehavior: Pick<ChatBehaviorInputs, "customStoppingStrings"> | undefined): readonly string[] {
  return (chatBehavior ?? DEFAULT_CHAT_BEHAVIOR).customStoppingStrings;
}

/** The preset's params with the stops joined on, a value no offered route's model takes removed (D68), and the effective
 *  output length materialized once: the single value fit, shape, route choice and request read. */
export function effectiveTurnIntent(connection: Resolved<"chat">, params: UserIntent, extraStopSequences: readonly string[]): UserIntent {
  return materializeMaxOutput(statedOnConnection(foldGenerationParams(params, extraStopSequences), connection));
}
