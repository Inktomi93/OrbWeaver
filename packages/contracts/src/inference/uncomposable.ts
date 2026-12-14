// A turn no route can compose, as the wire states it beside the `uncomposable` failure kind: the route a pin holds, the
// route `auto` would carry the turn on, and the conflict rows that collided. A client words each row itself; the
// planner's reason is operator copy and never crosses. The detail is flat scalars (`DomainOperationDetail`), so the
// rows ride as one joined string, and this module both writes and reads it.
import type { ChatApi } from "./apis.ts";

/** The planner's conflict rows: each one illegal combination of a turn's axes on a route. */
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

export const CONFLICTS_SEPARATOR = ",";
