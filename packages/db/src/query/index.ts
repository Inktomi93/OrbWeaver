// @orb/db/query — db-layer primitives that need drizzle types (so NOT @orb/kit-pure). Front door for the
// batch tuple bridge, the unified constraint classifier, the owner-scoped fetch, the member-visible chat
// scope + recency clock, the retained-chat stats scope, the asset kind membership reads, the bound-variable chunkers, the LIKE-term escape, the JSON read-seam parsers,
// and the guard that keeps a stored JSON column holding text that is not JSON out of SQLite's json functions.

export { assetUsedAs, loadAssetKinds } from "./asset-kinds.ts";
export type { AwaitableBatchStmt, BatchStmt, RowsAffectedStmt } from "./batch.ts";
export { batchLed, batchMany, batchStmt } from "./batch.ts";
export { chatRecencyExpr, memberVisibleChatScope } from "./chat-visibility.ts";
export { isConstraintViolation, isDatabaseFailure } from "./db-errors.ts";
export { fetchOwned } from "./fetch-owned.ts";
export { immutableCollection, ROW_TUPLE_ALIAS, rowTuple } from "./immutable-rows.ts";
export { chunkBoundValues, chunkInsertRows } from "./insert-chunk.ts";
export { insertRowsAsJson } from "./insert-json.ts";
export { escapeLikeTerm } from "./like.ts";
export { parseRecord, parseStringArray, parseStringArrayColumn } from "./parsers.ts";
export { readableJson } from "./readable-json.ts";
export type { RetainedChatOwnersQuery } from "./retained-chat-scope.ts";
export {
  characterHoldsRetainedSeat,
  chatOwnerIds,
  ownerChatIds,
  RETAINED_CHAT_MEMBERSHIP_ALIAS,
  retainedCharacterSeatPredicate,
  retainedChatOwners,
} from "./retained-chat-scope.ts";
