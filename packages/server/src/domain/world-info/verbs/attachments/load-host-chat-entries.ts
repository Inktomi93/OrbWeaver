// op: loadHostChatBookEntries — the room-scope arm of chat's per-turn lore pool, the port chat declares and this
// domain fills. Principal-free: the turn already gated the room, and `hostUserId` is the host it resolved. The read is
// `listHostChatBooks`, the same one the room's book rack lists through, so the D64 host predicate has one home.

import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { WorldInfoContext } from "#src/domain/world-info/contract/service.ts";
import { listHostChatBookEntries } from "#src/domain/world-info/persistence/queries.ts";
import type { LoadHostChatBookEntries } from "#src/ports/chat.needs.ts";

export function createLoadHostChatBookEntries(input: DbAssemblyInput<Pick<WorldInfoContext, "db">>): LoadHostChatBookEntries {
  const db = databaseForOwner(input.db);
  return ({ chatId, hostUserId }) => listHostChatBookEntries(db, chatId, hostUserId);
}
