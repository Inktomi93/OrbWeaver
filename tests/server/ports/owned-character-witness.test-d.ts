// The import's chat dedup takes the owner and character as one resolved pair, so a caller holding a loose owner id
// and a character id it never resolved under that owner fails to compile.

import type { CharacterId, UserId } from "@orb/kit/ids";
import type { FindImportedChatHashes } from "#server/ports/chat.ts";

type DedupArgs = Parameters<FindImportedChatHashes>[0];

declare const ownerId: UserId;
declare const characterId: CharacterId;

// @ts-expect-error -- a loose owner beside a character id is not an owner-resolved pair.
export const loose: DedupArgs = { ownerId, characterId, hashes: [] };
// @ts-expect-error -- spelling the pair by hand does not mint the witness.
export const handSpelled: DedupArgs = { owned: { ownerId, characterId }, hashes: [] };
