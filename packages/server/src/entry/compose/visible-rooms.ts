// entry/compose/visible-rooms — wires chat's leak-safe reverse-room read (`createResolveVisibleRooms`) with
// sessions' handle read, once, for every seam that hands it to a library domain (regex, databank, preset).

import type { DatabaseHandle } from "@orb/db/wiring";
import { createResolveVisibleRooms } from "#domain/chat";
import { selectHandlesByIds } from "#domain/sessions";
import type { ResolveVisibleRoomsOp } from "#src/ports/chat.needs.ts";
import { createChatOwnerReads } from "./chat-owner-reads.ts";

export function createVisibleRoomsReader(db: DatabaseHandle): ResolveVisibleRoomsOp {
  return createResolveVisibleRooms({ db, ownerReads: createChatOwnerReads(db) }, (userIds) => selectHandlesByIds(db, userIds));
}
