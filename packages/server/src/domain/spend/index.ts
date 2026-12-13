// FRONT DOOR: the spend ledger, the base-tier domain every producing domain writes through: the batched delta, canon
// version and spend writes, and the ledger's backup halves. It reads no other domain's table.

export type { SpendLedgerPortabilityService } from "./contract/portability.ts";
export type { SpendBatchWiring } from "./contract/wiring.ts";
export { createSpendLedgerBackup } from "./service.ts";
export { createSpendBatchWiring } from "./write/wiring.ts";
