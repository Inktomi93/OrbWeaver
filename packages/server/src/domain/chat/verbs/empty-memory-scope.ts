// The empty-memory-scope read embeddings' memory receipt takes: the predicate that holds while a host holds no room,
// or null once one exists. Chat reads only its own tables, so the composition root builds it from the db alone, before
// the embeddings domain.

import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import type { ChatContext } from "../contract/context.ts";
import { emptyMemoryScopePredicate, loadBackfillChatIds } from "../persistence/backfill-scope.ts";

export function createEmptyMemoryScope(input: DbAssemblyInput<Pick<ChatContext, "db">>): (hostUserId: UserId) => Promise<SQL | null> {
  const db = databaseForOwner(input.db);
  return async (hostUserId) => ((await loadBackfillChatIds(db, hostUserId)).length === 0 ? emptyMemoryScopePredicate(hostUserId) : null);
}
