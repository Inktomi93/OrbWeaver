// The host's words for a turn no route of the connection composes: the connection's Protocol by its picker name, what
// collided in the user's terms, and the protocol Auto would send it with. The server's sentence for this failure is
// operator copy, so the line says it from the failure's data instead.

import type { UncomposableTurn } from "@orb/contracts/inference";
import { CHAT_API_LABELS, CONFLICT_ROW_WORDS } from "#lib";

/** A refusal that names no conflict row: a planner refused an axis outright, or the structured request fits no carrier. */
const SETTINGS_DO_NOT_FIT = "this turn's settings don't fit this model";

/** The host's sentence for an `uncomposable` failure. */
export function uncomposableCopy(turn: UncomposableTurn): string {
  const what = turn.conflicts.length === 0 ? SETTINGS_DO_NOT_FIT : turn.conflicts.map((row) => CONFLICT_ROW_WORDS[row]).join("; ");
  if (turn.pinned === null) {
    return `This connection can't send this turn: ${what}.`;
  }
  const head = `This connection's Protocol (${CHAT_API_LABELS[turn.pinned]}) can't send this turn: ${what}.`;
  return turn.auto === null ? `${head} No other protocol it offers can send it either.` : `${head} Auto would send it with ${CHAT_API_LABELS[turn.auto]}.`;
}
