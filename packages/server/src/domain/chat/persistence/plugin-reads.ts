// Canon reaches guests only after the SQL history floor and server-side hidden-content strip.

import type { PluginCharacterView, PluginChatReads } from "@orb/contracts/plugin";
import { PLUGIN_READ_CONTENT_MAX_CHARS } from "@orb/contracts/plugin";
import type { Db } from "@orb/db";
import { chatParticipants, messages, messageVariants } from "@orb/db";
import { stripHiddenSpans } from "@orb/kit/content";
import type { CharacterId, ChatId } from "@orb/kit/ids";
import { and, desc, eq, gte, isNull } from "drizzle-orm";
import type { PluginMessageRow } from "../contract/views.ts";
import { assertResolvedVisibility } from "../substrate/viewer-visibility-registry.ts";

const PLUGIN_MESSAGE_DEFAULT_LIMIT = 20;
const PLUGIN_MESSAGE_MAX_LIMIT = 50;

/**
 * Recent canon projected to the REDUCED plugin view: id/role/authorDisplayName/
 * characterId/seq/content only, oldest→newest, content capped — no economics/promptSnapshot.
 *
 * `opts.visibility` is the VIEWER's whole answer from chat's `resolveViewerVisibility` for THIS `chatId`; only that
 * resolver mints one, so a non-member never reaches this function, and an answer for another room reads as this room's
 * not-found. Its history floor withholds pre-join rows in the query itself.
 * Its `readsHidden` verdict (§3.6 / D106) is `false` for a member, whose bodies lose hidden-class spans
 * (`<lie>`/`<ofilter>`) BEFORE they cross the realm boundary, so an untrusted guest realm running as a non-host
 * member never receives a GM-plane secret; the host reveal plane reads verbatim. Stripping here — not a
 * post-filter — keeps the security predicate at the read.
 */
export async function loadPluginMessages(db: Db, chatId: ChatId, opts: Parameters<PluginChatReads["listMessages"]>[1]): Promise<readonly PluginMessageRow[]> {
  assertResolvedVisibility(opts.visibility, chatId);
  const { historyFloorSeq, readsHidden } = opts.visibility;
  const limit = Math.min(opts.limit ?? PLUGIN_MESSAGE_DEFAULT_LIMIT, PLUGIN_MESSAGE_MAX_LIMIT);
  const rows = await db
    .select({
      id: messages.id,
      role: messages.role,
      characterId: messages.characterId,
      seq: messages.seq,
      content: messageVariants.content,
    })
    .from(messages)
    .innerJoin(messageVariants, eq(messageVariants.id, messages.selectedVariantId))
    .where(and(eq(messages.chatId, chatId), gte(messages.seq, historyFloorSeq)))
    .orderBy(desc(messages.seq))
    .limit(limit);
  return rows
    .map((r) => {
      // §3.6 / D106: strip hidden-class spans for a member BEFORE the cap, so the truth never reaches the guest
      // realm (identity when nothing is hidden; the host reveal plane reads verbatim).
      const body = readsHidden ? r.content : stripHiddenSpans(r.content).content;
      return {
        id: r.id,
        role: r.role,
        characterId: r.characterId,
        seq: r.seq,
        content: body.length > PLUGIN_READ_CONTENT_MAX_CHARS ? body.slice(0, PLUGIN_READ_CONTENT_MAX_CHARS) : body,
      };
    })
    .reverse();
}

/**
 * The invocation chat's PRESENT CHARACTER seats, in join order, for the reduced {@link PluginCharacterView} roster
 * (the ST `context.characters` parity arm) that `pluginCharacterViews` names: never a co-participant's full card.
 *
 * SCOPED TO THIS ROOM AND MEMBER-GATED UPSTREAM. This is a principal-free read of `chat_participants` for ONE
 * `chatId`, exactly the `loadPluginMessages` posture: the caller (`domain/plugin/substrate/bridge`) resolves the
 * installer's membership through chat's `resolveViewerVisibility` FIRST and short-circuits a non-member to `[]`,
 * so a non-member never reaches this function and a plugin can only read the roster of a room it is in. The read
 * itself carries no owner filter because a room's roster is the room's own state, member-visible — the same
 * membership verdict that admits `listMessages` admits this.
 *
 * PRESENT CHARACTER SEATS ONLY: `kind = 'character'` (human seats are participants, not characters — the ST
 * `getCharacters` surface exposes this same set) and `left_seq IS NULL` (a departed seat is not present roster).
 */
export async function loadPluginCharacterSeats(db: Db, chatId: ChatId): Promise<readonly CharacterId[]> {
  const seats = await db
    .select({ characterId: chatParticipants.characterId })
    .from(chatParticipants)
    .where(and(eq(chatParticipants.chatId, chatId), eq(chatParticipants.kind, "character"), isNull(chatParticipants.leftSeq)))
    .orderBy(chatParticipants.joinSeq);
  return seats.flatMap((seat) => (seat.characterId === null ? [] : [seat.characterId]));
}
