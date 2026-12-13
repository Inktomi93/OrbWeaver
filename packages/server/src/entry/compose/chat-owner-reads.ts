import type { DatabaseHandle } from "@orb/db/wiring";
import { createAssetExistsSql, createAssetHashes } from "#domain/assets";
import { createCharacterNameLikeSql, createCharacterOwnedSql, createChatCharacterRows, createSeatableCharacterIds } from "#domain/character";
import type { ChatOwnerReads } from "#domain/chat";
import { createChatPersonaRows } from "#domain/persona";

/** The character, persona and asset rows chat reads, each built by its owner domain (Core-0 §4). */
export function createChatOwnerReads(db: DatabaseHandle): ChatOwnerReads {
  return {
    characters: createChatCharacterRows(db),
    seatableCharacterIds: createSeatableCharacterIds(db),
    characterNameLikeSql: createCharacterNameLikeSql(db),
    characterOwnedSql: createCharacterOwnedSql(db),
    personas: createChatPersonaRows(db),
    assetHashes: createAssetHashes(db),
    assetExistsSql: createAssetExistsSql(db),
  };
}
