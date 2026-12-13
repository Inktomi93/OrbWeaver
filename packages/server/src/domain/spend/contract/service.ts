// The spend ledger's DI bundle for its own surfaces: the db handle and the id source its rows are minted from.

import type { Db } from "@orb/db";
import type { IdSource } from "@orb/kit/ids";

export interface SpendLedgerContext {
  readonly db: Db;
  readonly idSource: IdSource;
}
