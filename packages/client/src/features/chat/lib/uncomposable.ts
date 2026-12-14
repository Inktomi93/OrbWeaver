import type { ChatApi, UncomposableTurn } from "@orb/contracts/inference";
import { CHAT_APIS, CONFLICT_ROW_IDS, CONFLICTS_SEPARATOR, UNCOMPOSABLE_DETAIL_KEYS } from "@orb/contracts/inference";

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
