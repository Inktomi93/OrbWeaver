// The present-host-seat read a restore overlay in another domain asks before it writes host-only room state. A
// standalone compose-built factory, principal-free: the import verb that reaches the overlay holds no room gate,
// because a re-import finds its room through the importer's claim on a character. The memory strike import reads the
// same `holdsHostSeat` directly, so both overlays share one predicate.

import type { HoldsHostSeat } from "@orb/contracts/chat";
import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { ChatContext } from "../contract/context.ts";
import { holdsHostSeat } from "../persistence/participants-read.ts";

export function createHoldsHostSeat(input: DbAssemblyInput<Pick<ChatContext, "db">>): HoldsHostSeat {
  const db = databaseForOwner(input.db);
  return (chatId, userId) => holdsHostSeat(db, chatId, userId);
}
