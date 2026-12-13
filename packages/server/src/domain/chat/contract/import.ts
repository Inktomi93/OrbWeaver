// domain/chat/contract/import — the `ChatImportContext` DI bundle for the bulk-import WRITE op
// (`createBulkImportChats`, Option B). A PURPOSE-BUILT context (NOT the full `ChatContext`): the bulk-import
// path needs the db handle, the injected clock, the chat id minters and the room host gate — no bus/assembly.
// Homed under `contract/` (the `types-in-contract`/`no-context-returntype` gate forbids an exported type in a
// conventional `context.ts` slot); an explicit `interface`, never `ReturnType<typeof …>`.
//
// The bulk-import op is `import`'s injected write seam: `import` translates ST → the canonical
// `BulkImportChatInput` (`@orb/contracts/chat`) and calls this op. Chat owns the WRITE (its own tables +
// row shapes — D26 slot/variant, the founding roster, branch resolution); it learns nothing about ST.

import type { MintSyntheticGroupCharacterOp } from "@orb/contracts/character";
import type { PermitsRoomHost } from "@orb/contracts/chat";
import type { BumpStatsCanonVersion } from "@orb/contracts/stats";
import type { Db } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import type { BatchHandle, DatabaseHandle, DbAssemblyInput } from "@orb/db/wiring";
import type {
  AssetId,
  ChatId,
  ChatInjectionId,
  ChatMemoryStrikeId,
  ChatParticipantId,
  ChatTurnId,
  MessageAssetId,
  MessageId,
  MessageVariantId,
  UserId,
} from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { ChatOwnerReads } from "./owner-reads.ts";

/** The DI bundle `createBulkImportChats` closes over (assembled at the entry composition root). All ids are
 *  minted by the INJECTED minters (determinism — no ambient `mintTypeId()` in the write). */
export interface ChatImportContext {
  readonly db: Db;
  /** The owner reads the import's seat gate, its dedup preview and its carried-background guard run. */
  readonly ownerReads: Pick<ChatOwnerReads, "seatableCharacterIds" | "characterOwnedSql" | "assetExistsSql">;
  readonly bumpStatsCanonVersion: BumpStatsCanonVersion<BatchStmt[], Db>;
  /** The injected clock (epoch-ms) — the fallback when a chat/message carries no ST date. */
  readonly now: Clock;
  readonly newChatId: () => ChatId;
  readonly newChatTurnId: () => ChatTurnId;
  readonly newMessageId: () => MessageId;
  readonly newMessageVariantId: () => MessageVariantId;
  readonly newMessageAssetId: () => MessageAssetId;
  readonly newParticipantId: () => ChatParticipantId;
  /** The imported author's-note prompt lands as a `chat_injections` row (the ONE per-chat prose door — the
   *  room-override author's note is retired), so the write mints injection ids. */
  readonly newChatInjectionId: () => ChatInjectionId;
  /** The subset of `assetIds` that EXIST for `ownerId` on the target box (owner-scoped; wired from
   *  `assets.resolveOwnedAssetRefs`). Import re-creates a `message_assets` retaining row ONLY for an inline
   *  `asset:<id>` body ref whose asset actually landed (the bundle's `assets` entity imports FIRST, so a
   *  bundled attachment resolves); a ref to a non-bundled asset degrades to plain body text (no dangling FK,
   *  matching the asset-refs "generic canon-scan" note). */
  readonly filterExistingAssetIds: (ownerId: UserId, assetIds: readonly AssetId[]) => Promise<readonly AssetId[]>;
  /** Find-or-mint the room's synthetic `__group__<chatId>` narrator identity — the SAME injected op
   *  `verbs/turn.ts` runs for a live `output:"narrator"` round, so an imported narrator slot and a generated
   *  one are authored by the identical row. Called ONCE per imported chat that carries a narrator slot (the
   *  verb is itself find-or-mint idempotent, so a retry is free); a chat with none never calls it. */
  readonly mintSyntheticGroupCharacter: MintSyntheticGroupCharacterOp;
  /** The dedup-skip persona heal writes the room's anchor pin and its user turns only when the importer may act as
   *  the room's host; a re-import reaches the room through the importer's claim, not the host seat. */
  readonly permitsRoomHost: PermitsRoomHost;
}

export type ChatImportAssemblyContext = Omit<DbAssemblyInput<ChatImportContext>, "bumpStatsCanonVersion"> & {
  readonly bumpStatsCanonVersion: BumpStatsCanonVersion<BatchHandle, DatabaseHandle>;
};

/** What the restored-strike write (`createImportMemoryStrikes`) closes over. */
export interface ImportMemoryStrikesContext {
  readonly db: Db;
  readonly newMemoryStrikeId: () => ChatMemoryStrikeId;
  readonly permitsRoomHost: PermitsRoomHost;
}
