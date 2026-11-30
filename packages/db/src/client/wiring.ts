// Entry receives types for inert wiring values, never the owner's conversion functions.

export type { SchemaTableName } from "../tenancy/index.ts";
export type {
  AwaitableStatementToken,
  BatchHandle,
  BootDatabaseHandle,
  BuddyDatabaseHandle,
  DatabaseHandle,
  DbAssemblyInput,
  StatementToken,
} from "./wiring-capabilities.ts";
