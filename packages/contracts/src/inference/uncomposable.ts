// A turn no route can compose, as the wire states it beside the `uncomposable` failure kind: the route a pin holds, the
// route `auto` would carry the turn on, and the conflict rows that collided. A client words each row itself; the
// planner's reason is operator copy and never crosses. The detail is flat scalars (`DomainOperationDetail`), so the
// rows ride as one joined string, and this module both writes and reads it.

import type { DomainOperationDetail } from "@orb/kit/errors";
import type { ChatApi } from "./apis.ts";
import { CHAT_APIS } from "./apis.ts";

/** The planner's conflict rows, in id order: each one illegal combination of a turn's axes on a route. */
export const CONFLICT_ROW_IDS = [
  "prefill-stamp-with-tools",
  "prefill-suppresses-thinking",
  "manual-thinking-forced-choice",
  "manual-thinking-forced-carrier",
  "thinking-forced-choice",
  "thinking-forced-carrier",
  "prefill-native-format",
  "prefill-native-format-with-tools",
  "prefill-with-thinking",
  "reasoning-forbids-tools",
  "reasoning-forbids-tool-carriers",
  "tools-uncarried-offered",
  "tools-uncarried-required",
  "continue-uncarried",
  "forced-choice-beside-native-format",
] as const;
export type ConflictRowId = (typeof CONFLICT_ROW_IDS)[number];

/** What an `uncomposable` failure states: `pinned` is the route a pinned connection holds (`null` when the connection
 *  pins none), `auto` the route `auto` would carry the turn on (`null` when none would), and `conflicts` the rows the
 *  turn collided on, each once; empty when a planner refused an axis outright or the structured request fits no
 *  carrier. */
export interface UncomposableTurn {
  readonly pinned: ChatApi | null;
  readonly auto: ChatApi | null;
  readonly conflicts: readonly ConflictRowId[];
}

/** The `data.detail` keys an `uncomposable` failure states its turn under. A key is absent when its value is. */
export const UNCOMPOSABLE_DETAIL_KEYS = { pinned: "pinnedRoute", auto: "autoRoute", conflicts: "routeConflicts" } as const;

const CONFLICTS_SEPARATOR = ",";

/** The turn as `data.detail`. The connection's id never rides: a member's copy of the error would carry the host's row. */
export function uncomposableDetail(turn: UncomposableTurn): DomainOperationDetail {
  return {
    ...(turn.pinned === null ? {} : { [UNCOMPOSABLE_DETAIL_KEYS.pinned]: turn.pinned }),
    ...(turn.auto === null ? {} : { [UNCOMPOSABLE_DETAIL_KEYS.auto]: turn.auto }),
    ...(turn.conflicts.length === 0 ? {} : { [UNCOMPOSABLE_DETAIL_KEYS.conflicts]: turn.conflicts.join(CONFLICTS_SEPARATOR) }),
  };
}

function chatApiOf(value: string | null): ChatApi | null {
  return CHAT_APIS.find((api) => api === value) ?? null;
}

/** The turn a failure's `data.detail` states, read through `detailString` (the key's string value, or `null`). A value
 *  outside its vocabulary reads as absent, so a client never words a row it does not know. */
export function uncomposableTurnOf(detailString: (key: string) => string | null): UncomposableTurn {
  const conflicts = detailString(UNCOMPOSABLE_DETAIL_KEYS.conflicts)?.split(CONFLICTS_SEPARATOR) ?? [];
  return {
    pinned: chatApiOf(detailString(UNCOMPOSABLE_DETAIL_KEYS.pinned)),
    auto: chatApiOf(detailString(UNCOMPOSABLE_DETAIL_KEYS.auto)),
    conflicts: CONFLICT_ROW_IDS.filter((row) => conflicts.includes(row)),
  };
}
