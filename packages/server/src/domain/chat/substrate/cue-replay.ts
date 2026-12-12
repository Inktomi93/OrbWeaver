// domain/chat/substrate/cue-replay — whether a turn replays each stored reply's cue, and in which role (D262). One home
// for the engine turn and the host previews, so a preview shows the rows the next turn sends.

import type { CarryReasoning } from "@orb/contracts/preset";
import type { TurnSystemRows } from "@orb/inference";
import type { MessageId } from "@orb/kit/ids";
import type { CueReplay, DeliveredCue } from "../contract/results.ts";

/** The cue replay for a turn, or `undefined` when none applies. Only the `conversation` carry replays earlier
 *  turns' thinking, and on a prefix-bound model that thinking is valid only while every row before it is
 *  unchanged, so the cue each reply followed must come back byte for byte (OR-10, the OpenRouter probe).
 *  `tool-chain` replays inside one turn, whose history still holds its cue. Continue and impersonate nudges stay
 *  outside until a probe measures them (D262).
 *  The system-row facts are the route's the turn is sent on (inference's `turnRouteOf`). `loadCues` is read only when
 *  a replay applies. */
export async function cueReplayFor(
  rows: TurnSystemRows,
  carry: CarryReasoning,
  loadCues: () => Promise<ReadonlyMap<MessageId, DeliveredCue>>,
): Promise<CueReplay | undefined> {
  if (carry !== "conversation" || !rows.thinkingBindsToPrefix) {
    return;
  }
  // S2 needs the clear-at row, a system row that ends the history (the live turn) and one inside it (the replay); the
  // door's `turnScoped` is all three.
  return { cues: await loadCues(), turnScoped: rows.turnScoped };
}
