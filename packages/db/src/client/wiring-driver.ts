// Only a physical connection owner creates the handle supplied to composition.
import type { BuddyDb, Db } from "./index.ts";
import type { BuddyDatabaseHandle, DatabaseHandle } from "./wiring-capabilities.ts";
import { buddyDatabaseHandle as admitBuddyDatabase, databaseHandle as admitDatabase } from "./wiring-capabilities.ts";

/** This physical-owner door publishes admission, not the private owner conversion API. */
export function databaseHandle(db: Db): DatabaseHandle {
  return admitDatabase(db);
}

/** The buddy database's physical owner admits it the same way. */
export function buddyDatabaseHandle(db: BuddyDb): BuddyDatabaseHandle {
  return admitBuddyDatabase(db);
}
