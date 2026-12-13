// domain/chat/persistence/participant — the chat_participants membership-lifecycle writes (the kind-shape
// parser is `substrate/participant-actor.ts`). Queries only: the shape-check/unique/atomic-upsert are db-level invariants this layer enforces;
// policy (who may join/kick/hand-off, targeting, AUTH_MODE gating) is the verbs'.
//
// The re-add upsert lives on the ONE human-membership write, `insertMemberAfterInviteClaimStatement`: a
// guarded atomic INSERT … ON CONFLICT(chatId,userId) DO UPDATE SET joinSeq=<head>, leftSeq=NULL,
// role='member' WHERE leftSeq IS NOT NULL — so a still-present member's redeem is a no-op. `role` is
// server-forced `member`; the host role is only ever minted at chat creation / handoff. `joinSeq`/`leftSeq`
// are stamped against messages.seq (the join/leave horizon), not the stream cursor, and `joinSeq` resolves
// IN-BATCH.
//
// THE SEAT ID IS STABLE ACROSS A RE-JOIN (owner-ruled, arm A). The DO UPDATE `set` does
// NOT carry `id`: a human's membership is ONE row per (chatId,userId) that outlives every leave, so the PK
// child rows point at (`message_reactions.reactor_participant_id` today) never moves under them. The
// alternative — `ON UPDATE CASCADE` on that FK — was REJECTED: it would make the id churn survivable rather
// than removing it, and every future seat-keyed child would owe the same clause. The caller's freshly-minted
// `participantId` is therefore consumed by the INSERT arm only; a re-join discards it, and both invite doors
// re-read the roster afterwards rather than trusting the id they minted.

import type { HandoffOffer, RoomClaim } from "@orb/contracts/chat";
import { HOST_ROLES } from "@orb/contracts/identity";
import type { Db } from "@orb/db";
import { chatInvites, chatParticipants, chats, messages } from "@orb/db";
import type { AwaitableBatchStmt, BatchStmt } from "@orb/db/query";
import { batchMany } from "@orb/db/query";
import type { CharacterId, ChatId, ChatInviteId, ChatParticipantId, PersonaId, UserId } from "@orb/kit/ids";
import type { AnyColumn, SQL } from "drizzle-orm";
import { and, eq, gt, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import type { ParticipantInsertRow } from "../contract/participant-row.ts";

/** Bulk-insert participant rows (the initial host+character roster, or a host adding a character). */
export async function insertParticipants(db: Db, rows: readonly ParticipantInsertRow[], coStatements: readonly BatchStmt[] = []): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await db.batch(batchMany([db.insert(chatParticipants).values([...rows]), ...coStatements]));
}

/** The canon head the seat is stamped against, as SQL — evaluated INSIDE the claim batch.
 *
 *  `joinSeq` is a HISTORY FLOOR: `substrate/auth::isBelowHistoryFloor` withholds every message at or below it
 *  from the joining member. Reading the head with a standalone `loadMaxMessageSeq` and baking the NUMBER into
 *  these params left a window — a message committed between that read and the batch got a seq ABOVE the stored
 *  floor although it was committed BEFORE the member was seated, so history-floor readers exposed a pre-join
 *  message to the new member. The claim UPDATE is the batch's first statement and is a WRITE, so the batch
 *  already holds SQLite's write lock by the time this subquery runs: no concurrent message can land between
 *  the head read and the seat insert. (Not a SELECT statement AHEAD of the writes -- `@orb/db/query::batchMany`'s
 *  header bans that shape; this is a scalar subquery inside a write.)
 *
 *  THE OUTER REFERENCE IS QUALIFIED BY HAND, AND THAT IS THE WHOLE CORRELATION. Drizzle renders every
 *  column inside an `INSERT … SELECT` projection WITHOUT its table qualifier, so passing `chatId` as a plain
 *  column emitted `where "chat_id" = "chat_id"` — a tautology SQLite resolves entirely against the subquery's
 *  own `messages` scope. The floor a first-join seat recorded was therefore the table-wide `max(messages.seq)`,
 *  every OTHER room's canon head included: a `from-join` member seated in a quiet room read their whole
 *  transcript back EMPTY (the e2e D16 symptom), and a single-chat fixture cannot tell the two answers apart.
 *  Re-spelling the outer side as `<table>.<column>` survives that de-qualification; the INNER references stay
 *  plain, because unqualified there they still resolve against this subquery's own FROM. */
function canonHeadSeq(chatId: AnyColumn): SQL<number> {
  const outerChatId = sql`${chatId.table}.${sql.identifier(chatId.name)}`;
  return sql<number>`(select coalesce(max(${messages.seq}), 0) from ${messages} where ${messages.chatId} = ${outerChatId})`;
}

/** Invite-only conditional seat statement. It runs immediately after the conditional invite UPDATE in one
 * `db.batch`: SQLite `changes()` is 1 only when that exact preceding claim incremented a row, so a zero-row
 * claim makes this INSERT zero-row too. A seat constraint failure aborts the batch and rolls the increment
 * back. This is intentionally one connection-local primitive, not a pre-read inference. The join floor is
 * resolved in-batch too -- see {@link canonHeadSeq}. */
export function insertMemberAfterInviteClaimStatement(
  db: Db,
  params: {
    readonly participantId: ChatParticipantId;
    readonly inviteId: ChatInviteId;
    readonly userId: UserId;
    readonly now: number;
    readonly activePersonaId: PersonaId | null;
  },
): AwaitableBatchStmt<(typeof chatParticipants.$inferSelect)[]> {
  return db
    .insert(chatParticipants)
    .select(
      db
        .select({
          id: sql<ChatParticipantId>`${params.participantId}`.as("id"),
          chatId: chatInvites.chatId,
          kind: sql<"human">`'human'`.as("kind"),
          userId: sql<UserId>`${params.userId}`.as("user_id"),
          characterId: sql<null>`null`.as("character_id"),
          role: sql<"member">`'member'`.as("role"),
          activePersonaId: sql<PersonaId | null>`${params.activePersonaId}`.as("active_persona_id"),
          talkativeness: sql<number>`0.5`.as("talkativeness"),
          disabled: sql<boolean>`false`.as("disabled"),
          joinedAt: sql<number>`${params.now}`.as("joined_at"),
          joinSeq: canonHeadSeq(chatInvites.chatId).as("join_seq"),
          leftSeq: sql<null>`null`.as("left_seq"),
          joinHistoryVisibility: sql<"full">`'full'`.as("join_history_visibility"),
        })
        .from(chatInvites)
        .where(and(eq(chatInvites.id, params.inviteId), sql`changes() > 0`)),
    )
    .onConflictDoUpdate({
      target: [chatParticipants.chatId, chatParticipants.userId],
      set: {
        // NO `id` HERE. The seat KEEPS ITS IDENTITY across a re-join: `params.participantId` is a
        // freshly-minted id the INSERT arm consumes, and re-stamping it on the UPDATE arm moved a PK that
        // `message_reactions.reactor_participant_id` FKs under SQLite's default NO ACTION on update — so the
        // whole redeem batch failed ("cannot re-join") for any returning member who had ever reacted. Keeping
        // the id is also what the deleted `upsertMemberOnJoin` did, and it is the semantics every seat-keyed
        // child row already assumes: a membership is ONE row per (chatId,userId) across all its eras.
        activePersonaId: params.activePersonaId,
        joinedAt: params.now,
        // The re-add arm stamps the SAME in-batch head (`chatParticipants.chatId` is the conflicting row's
        // own chat -- the one the invite named), so a rejoin's floor is as race-free as a first join's.
        joinSeq: canonHeadSeq(chatParticipants.chatId),
        leftSeq: null,
        role: "member",
      },
      setWhere: isNotNull(chatParticipants.leftSeq),
    })
    .returning();
}

/** Marks the invite's room shared once `userId` holds a present member seat in it. It runs in the seat's batch after
 *  the seat, so a refused claim flags nothing; it reads the seat row, not `changes()`, so it may sit after any other
 *  statement. The flag is never cleared (see `chats.everShared`). */
export function markChatSharedAfterSeatStatement(db: Db, params: { readonly inviteId: ChatInviteId; readonly userId: UserId }): BatchStmt {
  const roomId = sql`${chats}.${sql.identifier(chats.id.name)}`;
  return db
    .update(chats)
    .set({ everShared: true })
    .where(
      and(
        sql`${roomId} = (select ${chatInvites.chatId} from ${chatInvites} where ${chatInvites.id} = ${params.inviteId})`,
        sql`exists (select 1 from ${chatParticipants} where ${chatParticipants.chatId} = ${roomId} and ${and(
          eq(chatParticipants.userId, params.userId),
          notInArray(chatParticipants.role, [...HOST_ROLES]),
          isNull(chatParticipants.leftSeq),
        )})`,
      ),
    );
}

/** Clamp every seat whose join floor sits above its own room's canon head to that head, and return the count.
 *  No message in the room carries a seq above its head, so such a floor is stale: it hides history the member
 *  was admitted to. Idempotent by its predicate; the head is the seat writer's own {@link canonHeadSeq}. */
export async function repairStaleJoinSeq(db: Db): Promise<number> {
  const head = canonHeadSeq(chatParticipants.chatId);
  const rows = await db.update(chatParticipants).set({ joinSeq: head }).where(gt(chatParticipants.joinSeq, head)).returning({ id: chatParticipants.id });
  return rows.length;
}

/** Self-leave / kick-a-human: stamp `leftSeq` on the caller's present row (atomic). Returns the row left this
 *  call, or `undefined` if already gone / not a member. */
export async function markUserLeft(db: Db, chatId: ChatId, userId: UserId, leftSeq: number): Promise<typeof chatParticipants.$inferSelect | undefined> {
  const rows = await markUserLeftStatement(db, chatId, userId, leftSeq);
  return rows.at(0);
}

/** The {@link markUserLeft} UPDATE, unexecuted — `kick` hands it to the notifications emit op so the
 *  membership transition + the `kicked` INSERT commit in one batch. */
export function markUserLeftStatement(db: Db, chatId: ChatId, userId: UserId, leftSeq: number): AwaitableBatchStmt<(typeof chatParticipants.$inferSelect)[]> {
  return db
    .update(chatParticipants)
    .set({ leftSeq })
    .where(and(eq(chatParticipants.chatId, chatId), eq(chatParticipants.userId, userId), isNull(chatParticipants.leftSeq)))
    .returning();
}

/** Kick any participant by id, unexecuted (works for a character too, which has no `userId`) — for callers
 *  that must commit the character-seat drop in one batch alongside another mutation. */
export function markParticipantLeftStatement(
  db: Db,
  participantId: ChatParticipantId,
  leftSeq: number,
): AwaitableBatchStmt<(typeof chatParticipants.$inferSelect)[]> {
  return db
    .update(chatParticipants)
    .set({ leftSeq })
    .where(and(eq(chatParticipants.id, participantId), isNull(chatParticipants.leftSeq)))
    .returning();
}

/** A present seat of the claimed room, by id: the claim's room scopes the row, so a seat id from another room matches
 *  nothing. */
function presentSeatOfClaim(claim: RoomClaim, participantId: ChatParticipantId): SQL | undefined {
  return and(eq(chatParticipants.id, participantId), eq(chatParticipants.chatId, claim.chatId), isNull(chatParticipants.leftSeq));
}

/** Stamp one present seat of the claimed room left at `leftSeq` (`removeCharacterFromChat`). */
export async function markClaimedSeatLeft(db: Db, claim: RoomClaim, participantId: ChatParticipantId, leftSeq: number): Promise<void> {
  await db.update(chatParticipants).set({ leftSeq }).where(presentSeatOfClaim(claim, participantId));
}

/** Write the AI-seat knobs a patch names onto one present seat of the claimed room (`setSeatKnobs`). Returns the
 *  stored row, or `undefined` when the seat left before the write. */
export async function updateClaimedSeatKnobs(
  db: Db,
  claim: RoomClaim,
  participantId: ChatParticipantId,
  set: { readonly talkativeness?: number; readonly disabled?: boolean },
): Promise<typeof chatParticipants.$inferSelect | undefined> {
  const rows = await db.update(chatParticipants).set(set).where(presentSeatOfClaim(claim, participantId)).returning();
  return rows.at(0);
}

/** Set the pending host-handoff nominee AND the property offer that qualifies them, unexecuted —
 *  `nominateHostHandoff` hands it to the notifications emit op so the nomination + the `handoff-nominated`
 *  INSERT commit in one batch. A re-nominate overwrites BOTH (the offer is a property OF this nomination, so
 *  it can never survive the nominee it was made to — re-nominating without an offer must not silently hand
 *  the new nominee the previous one's library). */
export function setPendingHostStatement(
  db: Db,
  params: { readonly chatId: ChatId; readonly nomineeUserId: UserId; readonly offer: HandoffOffer; readonly now: number },
): AwaitableBatchStmt<unknown> {
  return db
    .update(chats)
    .set({ pendingHostUserId: params.nomineeUserId, pendingHandoffOffer: params.offer, updatedAt: params.now })
    .where(eq(chats.id, params.chatId));
}

/** Clear the pending host-handoff nominee and its offer together, unexecuted. The swap clears them when the nominee
 *  accepts, and a host's self-leave clears them in the batch that stamps the leave: a nomination is the present host's
 *  offer, so it never outlives that host. */
export function clearPendingHostStatement(db: Db, params: { readonly chatId: ChatId; readonly now: number }): BatchStmt {
  return db.update(chats).set({ pendingHostUserId: null, pendingHandoffOffer: null, updatedAt: params.now }).where(eq(chats.id, params.chatId));
}

/** Re-point ONE present character seat at a different card, unexecuted — the handoff COPY's replacement for
 *  the D64 drop. IN PLACE, deliberately: the seat row keeps its `joinSeq` era, its `talkativeness`/`disabled`
 *  knobs and its identity, so the copied seated character occupies exactly the history the original did. Present-only
 *  (`leftSeq IS NULL`) — a seat that left mid-accept is not resurrected. */
export function repointCharacterSeatStatement(db: Db, participantId: ChatParticipantId, characterId: CharacterId): BatchStmt {
  return db
    .update(chatParticipants)
    .set({ characterId })
    .where(and(eq(chatParticipants.id, participantId), isNull(chatParticipants.leftSeq)));
}

function presentSeat(chatId: ChatId, userId: UserId, ...role: SQL[]): SQL {
  return sql`exists (select 1 from ${chatParticipants} where ${and(eq(chatParticipants.chatId, chatId), eq(chatParticipants.userId, userId), isNull(chatParticipants.leftSeq), ...role)})`;
}

/** The predicate that `userId` still holds the room's present host seat: a host-only batch fences on it, because a
 *  handoff swap can demote the host between the gate that read the role and the batch. */
export function presentHostSeatPredicate(params: { readonly chatId: ChatId; readonly userId: UserId }): SQL {
  return presentSeat(params.chatId, params.userId, inArray(chatParticipants.role, HOST_ROLES));
}

/** The chat-row predicate a handoff swap batch fences on: the nomination still names the nominee, the outgoing host
 *  still holds a present host seat, and the nominee is still seated. The accept gate proves these before it mints the
 *  copies; a leave or a re-nomination can land before the swap commits, so the swap re-proves them in its own batch. */
export function handoffSwapPredicate(params: { readonly chatId: ChatId; readonly nomineeUserId: UserId; readonly oldHostUserId: UserId }): SQL {
  const outgoingHost = presentHostSeatPredicate({ chatId: params.chatId, userId: params.oldHostUserId });
  return sql`(${chats.pendingHostUserId} = ${params.nomineeUserId} and ${outgoingHost} and ${presentSeat(params.chatId, params.nomineeUserId)})`;
}

/** The atomic host-handoff accept statements, unexecuted: demotes the outgoing host → `member`, promotes
 *  the nominee → `host`, and clears the chat's pending nomination (nominee AND offer together — an executed
 *  offer must never be re-executable, and a cleared nominee with a live offer would be a consent with nobody
 *  attached to it). Order is load-bearing: demote → promote → clear. The batch must open with a fence on
 *  {@link handoffSwapPredicate}. The anchor persona is untouched: a pin holds through a handoff. */
export function acceptHostHandoffSwapStatements(
  db: Db,
  params: { readonly chatId: ChatId; readonly nomineeUserId: UserId; readonly oldHostUserId: UserId; readonly now: number },
): BatchStmt[] {
  return [
    db
      .update(chatParticipants)
      .set({ role: "member" })
      .where(
        and(
          eq(chatParticipants.chatId, params.chatId),
          eq(chatParticipants.userId, params.oldHostUserId),
          inArray(chatParticipants.role, HOST_ROLES),
          isNull(chatParticipants.leftSeq),
        ),
      ),
    db
      .update(chatParticipants)
      .set({ role: "host" })
      .where(and(eq(chatParticipants.chatId, params.chatId), eq(chatParticipants.userId, params.nomineeUserId), isNull(chatParticipants.leftSeq))),
    clearPendingHostStatement(db, params),
  ];
}

/** The `$.copyCast` → `$.copyCharacters` key rewrite over every `chats.pending_handoff_offer` blob written
 *  before the vocabulary rename (owner-ruled arm (a): rename the wire field WITH a data
 *  migration, no read-compat shim). Returns the number of rows rewritten.
 *
 *  WHY A DATA MIGRATION AND NOT A SHIM: the offer's read seam is
 *  `handoffOfferSchema.catch(NO_HANDOFF_OFFER).parse(...)` (`persistence/queries.ts#loadPendingHandoff`), so an
 *  un-migrated blob does not fail loudly — it degrades to the no-offer offer and the departing host's
 *  recorded consent to hand over their characters is silently dropped at accept. The column is plain TEXT
 *  (`pending_handoff_offer`), so this is a DATA rewrite with NO DDL: it does not touch `0000_baseline.sql`
 *  and cannot be squashed into it (Tier-1-DB §"Regime 1" covers schema, and a baseline reset would not reach
 *  an installed db anyway).
 *
 *  ONE statement, evaluated against the row under its own write lock — the `chat-metadata-write` json-path
 *  posture, never a read-merge-write:
 *   • IDEMPOTENT — the WHERE fires only on a blob that still carries `$.copyCast`, and the SET removes it, so
 *     the second and every later boot match zero rows.
 *   • VALUE-PRESERVING for the untouched half — `copyGmPreset` is never named by the statement, so its stored
 *     value survives verbatim (SQLite's json functions re-serialize the object, so KEY ORDER is not preserved;
 *     the blob is parsed by zod at every read seam and never compared as bytes).
 *   • TOTAL — every row carrying the key is rewritten, including a corrupt one. `json_extract` of a JSON
 *     boolean yields the INTEGER 0/1, which `z.boolean()` would reject, so the new value is re-minted as real
 *     JSON `true`/`false` through `json(...)` (the `theme-queries` `json('null')` precedent). A non-boolean
 *     `copyCast` therefore lands as `false` — exactly what the `.catch` seam already resolved it to.
 *   • FAIL-OPEN ON GARBAGE — a blob that is not JSON at all is left alone for the read seam's `.catch`; see
 *     the `json_valid` note on the predicate for why that guard is nested rather than a sibling AND term. */
export async function migrateHandoffOfferVocab(db: Db): Promise<number> {
  const rows = await db
    .update(chats)
    .set({
      pendingHandoffOffer: sql`json_remove(json_set(${chats.pendingHandoffOffer}, '$.copyCharacters', json(CASE WHEN json_extract(${chats.pendingHandoffOffer}, '$.copyCast') THEN 'true' ELSE 'false' END)), '$.copyCast')`,
    })
    .where(
      and(
        isNotNull(chats.pendingHandoffOffer),
        // The `json_valid` guard is INSIDE `json_type`'s first argument, not a sibling AND term: SQLite may
        // reorder AND operands, and `json_type` on a non-JSON string RAISES — which at this call site would
        // abort boot on one corrupt row. A blob that is not JSON resolves to `'{}'`, matches nothing, and is
        // left for the read seam's `.catch`.
        sql`json_type(CASE WHEN json_valid(${chats.pendingHandoffOffer}) THEN ${chats.pendingHandoffOffer} ELSE '{}' END, '$.copyCast') is not null`,
      ),
    )
    .returning({ id: chats.id });
  return rows.length;
}
