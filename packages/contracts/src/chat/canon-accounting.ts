// The canon-accounting ports chat declares and the stats aggregator fills at compose (D367 home until the ports tier
// exists): a room's retirement and admission, the census shift and the retained-chat settle, with the data they carry.

import type { CharacterId, ChatId, ChatParticipantId, UserId } from "@orb/kit/ids";
import type { CanonRetirement } from "#character";

/** Retained-data accounting scope and its same-batch immutable membership fence. */
export interface RetainedChatAccountingScope<Predicate> {
  readonly ownerIds: readonly UserId[];
  readonly characterOwnerId: UserId | null;
  readonly predicate: Predicate;
}

/** Stats owns the membership relation; consumers neither infer ownership from host authority nor copy SQL. */
export type ResolveRetainedChatAccountingScope<Predicate> = (
  chatId: ChatId,
  characterId: CharacterId | null,
) => Promise<RetainedChatAccountingScope<Predicate>>;

/** Private retained-room rebase input: the accepted copy plan, not a new ownership decision. */
export interface RetainedChatRekeys {
  readonly chatId: ChatId;
  readonly seats: ReadonlyMap<ChatParticipantId, CharacterId>;
  readonly characters: ReadonlyMap<CharacterId, CharacterId>;
}

/** A stats-owned immutable read snapshot. DB rows and SQL remain implementation-supplied generic types. */
export interface RetainedChatRebaseSnapshot<ChatRow, SlotRow, VariantRow, Predicate> {
  readonly chat: ChatRow;
  readonly slots: readonly SlotRow[];
  readonly variants: readonly VariantRow[];
  readonly beforeOwnerIds: readonly UserId[];
  readonly afterOwnerIds: readonly UserId[];
  readonly beforeSeatIds: readonly CharacterId[];
  readonly afterSeatIds: readonly CharacterId[];
  readonly characterOwners: ReadonlyMap<CharacterId, UserId>;
  readonly predicate: Predicate;
}

/** Canonical membership and immutable canon facts are read by stats; chat reuses its own delta builders. */
export type ResolveRetainedChatRebase<ChatRow, SlotRow, VariantRow, Predicate> = (
  rekeys: RetainedChatRekeys,
) => Promise<RetainedChatRebaseSnapshot<ChatRow, SlotRow, VariantRow, Predicate> | null>;

/** Repair only extrema and unsupported voice rows after an atomic retained-room rekey. */
export type SettleRetainedChatRebase<Batch, Database> = (
  batch: Batch,
  db: Database,
  scope: { readonly ownerIds: readonly UserId[]; readonly characterIds: readonly CharacterId[] },
) => void;

/** A room delete's scope: the room leaves every owner it counts for. */
export interface RoomCanonRetirementScope {
  readonly kind: "room";
  readonly chatId: ChatId;
}

/** Read the canon a room delete takes out of scope, through the delete's own connection, and plan its retirement. The
 *  caller has already authorized the delete; a refused plan is prepared again against the canon that moved. */
export type PrepareCanonRetirement<Batch, Db> = (db: Db, scope: RoomCanonRetirementScope) => Promise<CanonRetirement<Batch, Db>>;

/** The statements a seat places around itself when it brings a started room back into its owner's stats scope, the
 *  inverse of a character delete's retirement: the counts the rebuild folds for the room return, and the retired
 *  ledger rows of its paid samples leave, since the spend they carried is still shown and the canon holds it again.
 *  `beforeSeat` opens with the same guard; `afterSeat` re-derives the owner's extrema with the seat in place. A seat
 *  in a room its owner already counts gets no statements and no guard. */
export interface CanonAdmission<Batch, Db> {
  readonly beforeSeat: (batch: Batch, db: Db) => void;
  readonly afterSeat: (batch: Batch, db: Db) => void;
  readonly refused: (error: unknown) => Promise<boolean>;
}

/** Read the room a seat is about to bring into `ownerId`'s scope and plan its admission. The caller has already
 *  authorized the seat; a refused plan is prepared again. */
export type PrepareCanonAdmission<Batch, Db> = (db: Db, room: { readonly ownerId: UserId; readonly chatId: ChatId }) => Promise<CanonAdmission<Batch, Db>>;

/** Move the owner's character count by one when a room re-points a seat onto or off `character`: `+1` when it
 *  now holds a seat in `chatId`, `-1` when it no longer does. Stats applies it only when the character holds
 *  no seat in any other started room, so a character seated in two rooms counts once. */
export type ShiftCharacterCensus<Batch, Db> = (
  batch: Batch,
  db: Db,
  shift: { readonly ownerId: UserId; readonly characterId: CharacterId; readonly chatId: ChatId; readonly direction: 1 | -1 },
) => void;
