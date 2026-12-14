import type { UncomposableTurn } from "@orb/contracts/inference";
import { CONFLICTS_SEPARATOR, UNCOMPOSABLE_DETAIL_KEYS } from "@orb/contracts/inference";
import type { DomainOperationDetail } from "@orb/kit/errors";

/** The turn as `data.detail`. The connection's id never rides: a member's copy of the error would carry the host's row. */
export function uncomposableDetail(turn: UncomposableTurn): DomainOperationDetail {
  return {
    ...(turn.pinned === null ? {} : { [UNCOMPOSABLE_DETAIL_KEYS.pinned]: turn.pinned }),
    ...(turn.auto === null ? {} : { [UNCOMPOSABLE_DETAIL_KEYS.auto]: turn.auto }),
    ...(turn.conflicts.length === 0 ? {} : { [UNCOMPOSABLE_DETAIL_KEYS.conflicts]: turn.conflicts.join(CONFLICTS_SEPARATOR) }),
  };
}
