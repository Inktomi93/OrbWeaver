// retained-chat-scope — the ONE spelling of "which rooms count toward an owner's usage economics". Retained stats
// scope derives through character seats, including departed seats, never funding or human visibility; an unstarted
// room (a husk) contributes nothing, matching the live claim and the rebuild contract. Native cohort reads and
// inverse SQL projections share one session-free distinct owner/room relation.
//
// WHY IT IS NOT INSIDE A DOMAIN. The spend ledger (`domain/spend`) folds, retires and rebuilds by this scope, and the
// stats reads (`domain/stats`) answer by it; neither may import the other, and a re-spelled copy would let a rebuilt
// rollup and a live read disagree about which rooms count. db/query is the shared home, as `chat-visibility.ts` is
// for the member-visible chat scope.

import type { CharacterId, ChatId, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { SQLiteSelectQueryBuilderBase, SQLiteSelectQueryBuilderHKT, SubqueryWithSelection } from "drizzle-orm/sqlite-core";
import { QueryBuilder } from "drizzle-orm/sqlite-core";
import { characters, chatParticipants, chats } from "../schema/index.ts";

export const RETAINED_CHAT_MEMBERSHIP_ALIAS = "retained_chat_membership";

type RetainedOwnerSelection = Pick<SubqueryWithSelection<{ ownerId: typeof characters.ownerId }, typeof RETAINED_CHAT_MEMBERSHIP_ALIAS>, "ownerId">;
export type RetainedChatOwnersQuery = Omit<
  SQLiteSelectQueryBuilderBase<
    SQLiteSelectQueryBuilderHKT,
    typeof RETAINED_CHAT_MEMBERSHIP_ALIAS,
    "sync",
    void,
    RetainedOwnerSelection,
    "partial",
    Record<typeof RETAINED_CHAT_MEMBERSHIP_ALIAS, "not-null">,
    false,
    "where"
  >,
  "where"
>;

const retainedChatMembership = new QueryBuilder()
  .selectDistinct({ chatId: chatParticipants.chatId, ownerId: characters.ownerId })
  .from(chatParticipants)
  .innerJoin(characters, eq(characters.id, chatParticipants.characterId))
  .innerJoin(chats, eq(chats.id, chatParticipants.chatId))
  .where(and(eq(chatParticipants.kind, "character"), isNotNull(chats.startedAt)))
  .as(RETAINED_CHAT_MEMBERSHIP_ALIAS);

/** The owner's chat ids as a subquery fragment — `… WHERE m.chat_id IN (${ownerChatIds(ownerId)})`.
 *  Membership-derived (an owned `character` participant) and husk-excluding, per the contract above. */
export function ownerChatIds(ownerId: string | SQL): SQL {
  return new QueryBuilder()
    .select({ chatId: retainedChatMembership.chatId })
    .from(retainedChatMembership)
    .where(eq(sql`${retainedChatMembership.ownerId}`, ownerId))
    .getSQL();
}

/** The inverse of {@link ownerChatIds}, including retained departed seats. */
export function chatOwnerIds(chatId: ChatId): SQL {
  return retainedChatOwners(chatId).getSQL();
}

/** The native cohort projection also feeds immutable accounting reads without re-reading private cards. */
export const retainedChatOwners = (chatId: ChatId): RetainedChatOwnersQuery =>
  new QueryBuilder().select({ ownerId: retainedChatMembership.ownerId }).from(retainedChatMembership).where(eq(retainedChatMembership.chatId, chatId));

/** The character-seat arm shared by rebuild census and retained-voice extrema settlement. */
export function retainedCharacterSeatPredicate(ownerId: SQL): SQL {
  return sql`c.owner_id = ${ownerId} AND cp.kind = 'character' AND ch.started_at IS NOT NULL`;
}

/** Whether the owner's character holds a seat, past seats included, in a started room other than `exceptChatId`
 *  (any room when omitted): the rebuild's per-character census asked of one character, so a live write can decide
 *  inside its own statement whether the character counts. */
export function characterHoldsRetainedSeat(ownerId: UserId, characterId: CharacterId, exceptChatId?: ChatId): SQL {
  const otherRoom = exceptChatId === undefined ? sql`` : sql` AND cp.chat_id != ${exceptChatId}`;
  return sql`exists (select 1 FROM chat_participants cp JOIN chats ch ON ch.id = cp.chat_id JOIN characters c ON c.id = cp.character_id
    WHERE cp.character_id = ${characterId} AND ${retainedCharacterSeatPredicate(sql`${ownerId}`)}${otherRoom})`;
}
