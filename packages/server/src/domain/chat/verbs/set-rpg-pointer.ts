// The opaque rpg-pointer WRITE ops (D58): merge the healed `metadata.rpg` `{gameId}` sub-blob so
// the client's takeover gate is a sync read off `ChatDetailData` (chat never dereferences it — the truth is
// `rpg_games`). Set callers: rpg's `createGame` (through `mintLiteGame`, after the game row), `updateConfig` when the
// patch flips `engaged`, and the game fork (`chat-ops/fork-game.ts`) for the new chat. Detach caller:
// `detachDanglingPointer`. STANDALONE + principal-free (each rpg caller gated host authority): the
// `getMembership`/`postNarratorMessage` injected-op precedent — compose-built factories, not `ChatService` verbs.
//
// The write touches the `$.rpg` JSON PATH ONLY (`persistence/chat-metadata-write.ts`), so the pointer never
// nukes roomOverrides/group/background AND never re-asserts a stale copy of them over a racing host knob
// (the in-memory merge this replaced was a lost-update on every sibling). A missing chat is a no-op
// (createGame FKs a real chat, so this is a racing-delete guard, not a normal path).
//
// DETACH (the dangling-pointer heal §3.3) DROPS the `metadata.rpg` sub-blob entirely (never writes `rpg: null` — the
// takeover gate reads `metadata.rpg` presence, so the healed chat must look byte-identical to a never-a-game chat).
// Siblings survive a detach for the same reason a set leaves them: `json_remove` names one path. Both ops claim (D166):
// a set because a husk that points at a game is hidden and reaped with it, a detach because it is the host's explicit
// write. The detach takes the host's admission, so it claims by type.

import type { ChatMetadata, DetachRpgPointer, RoomClaim, SetRpgPointer } from "@orb/contracts/chat";
import { chats } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import { eq } from "drizzle-orm";
import { createChatContext } from "../context.ts";
import type { ChatContext, SetRpgPointerDeps } from "../contract/context.ts";
import { CHAT_OP_CODES, ChatOperationError } from "../contract/errors.ts";
import type { ChatAssemblyContext } from "../contract/wiring.ts";
import { carriedBackgroundAvailable } from "../persistence/background-write.ts";
import { chatMetadataDropStatement, chatMetadataSetStatement } from "../persistence/chat-metadata-write.ts";
import { commitHostFencedWrite } from "../persistence/host-fenced-write.ts";
import { loadChatRow } from "../persistence/queries.ts";
import { mintRoomAdmission } from "../substrate/room-tokens.ts";

/** The metadata a DETACH leaves behind — the `rpg` sub-blob stripped so the chat reads byte-identically to a
 *  never-a-game chat (the takeover gate reads PRESENCE, never `rpg === null`). Used only to compute the
 *  background-availability guard; the durable write is a `json_remove` of that one path. */
function dropRpgPointer(metadata: ChatMetadata): ChatMetadata {
  const { rpg: _droppedGamePointer, ...rest } = metadata;
  return rest;
}

/** Commit one guarded `$.rpg` statement. The guard matched nothing either because the chat is gone (a racing delete,
 *  a no-op) or because the background the effective metadata carries is no longer available (a refusal). */
async function commitPointerWrite(ctx: ChatContext, claim: RoomClaim, statement: BatchStmt): Promise<void> {
  const [updated] = await commitHostFencedWrite(ctx, claim, [statement]);
  if (Array.isArray(updated) && updated.length > 0) {
    return;
  }
  const stillExists = await ctx.db.select({ id: chats.id }).from(chats).where(eq(chats.id, claim.chatId)).limit(1);
  if (stillExists.length > 0) {
    throw new ChatOperationError(CHAT_OP_CODES.backgroundUnavailable, `chat ${claim.chatId}: the background asset is no longer available`);
  }
}

export function createSetRpgPointer(input: ChatAssemblyContext, deps: SetRpgPointerDeps): SetRpgPointer {
  const ctx = createChatContext(input);
  const setRpgPointer: SetRpgPointer = async (chatId, pointer) => {
    const chat = await loadChatRow(ctx.db, chatId);
    if (chat === undefined) {
      return; // racing delete — nothing to point at
    }
    const claim = await deps.claimChat(mintRoomAdmission(chatId));
    // The guard reads the effective metadata because the background predicate is about what will be in force after
    // the write.
    const guard = carriedBackgroundAvailable(ctx.ownerReads.assetExistsSql, { ...chat.metadata, rpg: pointer });
    await commitPointerWrite(ctx, claim, chatMetadataSetStatement(ctx.db, { chatId, key: "rpg", value: pointer, guard, now: ctx.now() }));
  };
  return setRpgPointer;
}

export function createDetachRpgPointer(input: ChatAssemblyContext, deps: SetRpgPointerDeps): DetachRpgPointer {
  const ctx = createChatContext(input);
  return async (admission) => {
    const { chatId } = admission;
    const chat = await loadChatRow(ctx.db, chatId);
    // A racing delete, or a room that never pointed at a game: nothing to detach, and a no-op leaves a husk a husk (D166).
    if (chat?.metadata.rpg === undefined) {
      return;
    }
    const claim = await deps.claimChat(admission);
    const guard = carriedBackgroundAvailable(ctx.ownerReads.assetExistsSql, dropRpgPointer(chat.metadata));
    await commitPointerWrite(ctx, claim, chatMetadataDropStatement(ctx.db, { chatId, key: "rpg", guard, now: ctx.now() }));
  };
}
