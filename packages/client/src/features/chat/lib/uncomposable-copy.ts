// The host's words for a turn no route of the connection composes: the connection's Protocol by its picker name, what
// collided in the user's terms, and the protocol Auto would send it with. The server's sentence for this failure is
// operator copy, so the line says it from the failure's data instead.

import type { ConflictRowId, UncomposableTurn } from "@orb/contracts/inference";
import { CHAT_API_LABELS } from "#lib";

/** What each conflict row asks of a turn that the route cannot give, as the clause after "can't send this turn:". */
const CONFLICT_WORDS: Readonly<Record<ConflictRowId, string>> = {
  "prefill-stamp-with-tools": "a reply that continues your last message can't also offer tools",
  "prefill-suppresses-thinking": "this server answers nothing when it continues your last message with thinking on",
  "manual-thinking-forced-choice": "a thinking budget can't run while a tool call is required",
  "manual-thinking-forced-carrier": "a thinking budget can't run while the answer must come as a tool call",
  "thinking-forced-choice": "this protocol can't require a tool call while thinking is on",
  "thinking-forced-carrier": "this protocol can't send the answer as a required tool call while thinking is on",
  "prefill-native-format": "a reply that continues your last message can't use structured output",
  "prefill-native-format-with-tools": "a reply that continues your last message can't use structured output beside tools",
  "prefill-with-thinking": "this model can't continue your last message while thinking is on",
  "reasoning-forbids-tools": "tools need thinking off on this protocol",
  "reasoning-forbids-tool-carriers": "an answer sent as a tool call needs thinking off on this protocol",
  "tools-uncarried-offered": "this protocol carries no tools",
  "tools-uncarried-required": "this turn needs its tools, and this protocol carries none",
  "continue-uncarried": "this protocol can't continue your last message",
};

/** A refusal that names no conflict row: a planner refused an axis outright, or the structured request fits no carrier. */
const SETTINGS_DO_NOT_FIT = "this turn's settings don't fit this model";

/** The host's sentence for an `uncomposable` failure. */
export function uncomposableCopy(turn: UncomposableTurn): string {
  const what = turn.conflicts.length === 0 ? SETTINGS_DO_NOT_FIT : turn.conflicts.map((row) => CONFLICT_WORDS[row]).join("; ");
  if (turn.pinned === null) {
    return `This connection can't send this turn: ${what}.`;
  }
  const head = `This connection's Protocol (${CHAT_API_LABELS[turn.pinned]}) can't send this turn: ${what}.`;
  return turn.auto === null ? `${head} No other protocol it offers can send it either.` : `${head} Auto would send it with ${CHAT_API_LABELS[turn.auto]}.`;
}
