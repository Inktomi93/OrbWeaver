import type { AssetId, CharacterId, PersonaId, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

declare const ownerResolvedAsset: unique symbol;

/**
 * An owner and one of that owner's assets, as the owner-scoped asset read answered them.
 * @remarks ONE MINT: `resolveOwnedAsset` in `packages/server/src/domain/chat/substrate/owned-asset.ts`. `orb/no-unsafe-cast`
 * refuses the mark in every other file, so an owned-background write cannot pair a loose owner with an unchecked asset.
 */
export interface OwnedAsset {
  readonly ownerId: UserId;
  readonly assetId: AssetId;
  readonly [ownerResolvedAsset]: true;
}

/** The character fields chat reads: names for transcripts and rosters, the owner and synthetic flag its gates test. */
export interface ChatCharacterRow {
  readonly id: CharacterId;
  readonly ownerId: UserId;
  readonly name: string;
  readonly synthetic: boolean;
  readonly avatarAssetId: AssetId | null;
}

/** The persona fields chat reads: the name and description a transcript shows, the owner its scope rules test. */
export interface ChatPersonaRow {
  readonly id: PersonaId;
  readonly ownerId: UserId;
  readonly name: string;
  readonly description: string;
  readonly avatarAssetId: AssetId | null;
}

/**
 * The character, persona and asset rows chat reads, built by each owner domain and wired at compose, so no chat file
 * names those tables (Core-0 §4). A plain read is a value op that answers only for the ids it is given; the room scope
 * stays chat's.
 *
 * @remarks A read that must stay inside one chat statement (a conditional write's guard, a filter inside a keyset
 * query) is an SQL-fragment op instead: the owner builds the predicate from the column or value chat hands it, so the
 * statement stays atomic and the owner keeps its schema and the predicate's shape. Which owner a fragment tests is the
 * caller's argument, so a guard that tests an owner takes a witness its own-row read minted ({@link OwnedAsset}).
 */
export interface ChatOwnerReads {
  /** The row of each of `ids` that exists. */
  readonly characters: (ids: readonly CharacterId[]) => Promise<ReadonlyMap<CharacterId, ChatCharacterRow>>;
  /** The row of each of `ids` that exists. */
  readonly personas: (ids: readonly PersonaId[]) => Promise<ReadonlyMap<PersonaId, ChatPersonaRow>>;
  /** The content hash of each of `ids` that exists. */
  readonly assetHashes: (ids: readonly AssetId[]) => Promise<ReadonlyMap<AssetId, string>>;
  /** The subset of `ids` that are `ownerId`'s own non-synthetic characters. */
  readonly seatableCharacterIds: (ownerId: UserId, ids: readonly CharacterId[]) => Promise<ReadonlySet<CharacterId>>;
  /** Fragment: the character `characterId` names has a lower-cased name matching the `like` pattern `pattern`. */
  readonly characterNameLikeSql: (characterId: AnySQLiteColumn, pattern: string) => SQL;
  /** Fragment: the character `characterId` names is `ownerId`'s. */
  readonly characterOwnedSql: (characterId: AnySQLiteColumn, ownerId: UserId) => SQL;
  /** Fragment: the asset `assetId` exists, and is `ownerId`'s when one is given. */
  readonly assetExistsSql: (assetId: AssetId, ownerId?: UserId) => SQL;
}
