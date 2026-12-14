// Canon leaving owners' stats scope: a deleted room, or the started rooms a deleted character was its owner's last seat
// in. The rebuild is the truth for counts and activity, so the live rollups lose exactly the contribution the rebuild's
// own fold gives that canon, and the settle after the delete re-derives the extrema and drops a timeline or model row left
// all zero. Paid spend never lowers: it stays on the
// owner, timeline and model rollups and moves into the owner-stamped spend ledger as `retired-canon` rows, one per paid
// sample, which the rebuild folds in place of the canon. The character grain loses the room's spend with its counts:
// the ledger is the owner's money (D23), not a character's.
// The plan is read before the delete's batch; the batch opens with a guard that rolls everything back when a live write
// moved an affected owner's canon in between, and the caller prepares again.

import type { CanonRetirement } from "@orb/contracts/character";
import type { CanonAdmission, PrepareCanonAdmission, RoomCanonRetirementScope } from "@orb/contracts/chat";
import type { RetiredSpend } from "@orb/contracts/stats";
import type { Db } from "@orb/db";
import { chunkBoundValues, isConstraintViolation, retainedCharacterSeatPredicate, retainedChatOwners } from "@orb/db/query";
import type { BatchHandle, DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { CharacterId, ChatId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { statsBucketStart } from "@orb/kit/stats-tally";
import type { Clock } from "@orb/kit/time";
import type { SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { CharacterCanonRetirementScope } from "#src/ports/character.needs.ts";
import type { Accums, BoundStatsWrites, StatsRollupWrites } from "../contract/rebuild-from-canon.ts";
import { RETAINED_CHAT_OWNERS_ALIAS } from "../contract/retained-chat-accounting.ts";
import { bindStatsWrites } from "../substrate/bound-writes.ts";
import { createOwnerAccums, foldCanonMessage, foldCanonSwipe, retiredSpendOf } from "../substrate/rebuild-rollups.ts";
import { retireCharacterCensus, shiftCharacterCensus } from "./character-census.ts";
import type { CanonSnapshot } from "./rebuild-from-canon.ts";
import { guardCanonUnchanged, ownerCanonSnapshot, scanMessages, scanSwipes } from "./rebuild-from-canon.ts";
import { settleRetainedChatRebase } from "./retained-chat-accounting.ts";
import type { Disposition } from "./rollup-grains.ts";
import { BUCKET_GRAIN, CHARACTER_GRAIN, MODEL_GRAIN, OWNER_GRAIN } from "./rollup-grains.ts";

const CHARACTER_ID = typeIdSchema(ID_PREFIX.character);

/** What a delete takes out of owners' stats scope: a room, from every owner it counts for, or a character, with every
 *  started room it was its owner's last seat in. */
export type CanonRetirementScope = RoomCanonRetirementScope | CharacterCanonRetirementScope;

// The moves that take a grain's retired columns away (`sign` -1) or bring them back (`sign` 1).
function grainMoves<K extends string>(acc: { readonly [P in K]: number }, grain: Readonly<Record<K, Disposition>>, sign: 1 | -1): Partial<Record<K, number>> {
  const moves: Partial<Record<K, number>> = {};
  for (const key of Object.keys(grain) as K[]) {
    if (grain[key] === "retire" && acc[key] !== 0) {
      moves[key] = sign * acc[key];
    }
  }
  return moves;
}

/** One owner's share of the leaving canon: its fold, the paid samples it keeps, and the rooms' library counts. */
interface OwnerRetirement {
  readonly ownerId: UserId;
  readonly snapshot: CanonSnapshot;
  readonly accums: Accums;
  readonly kept: readonly RetiredSpend[];
  readonly rooms: readonly { readonly id: ChatId; readonly createdAt: number; readonly forked: boolean }[];
  // Each owned character's seats in the leaving rooms, and whether each room is a fork.
  readonly seats: ReadonlyMap<CharacterId, readonly { readonly forked: boolean }[]>;
  // Owned characters with canon or a seat in the leaving rooms: their character rows lose that contribution.
  readonly characters: readonly CharacterId[];
}

const idList = (ids: readonly string[]): SQL =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );

// The most parameters a statement binds beside its id list: the scans' keyset cursor and page size, or the owner.
const ID_LIST_OTHER_BINDS = 2;

/** The started rooms the owner counts that lose their last owned seat with `characterId`. */
async function roomsLosingLastSeat(db: Db, ownerId: UserId, characterId: CharacterId): Promise<ChatId[]> {
  const rows = await db.all<{ chatId: ChatId }>(sql`
    SELECT DISTINCT cp.chat_id AS chatId FROM chat_participants cp JOIN chats ch ON ch.id = cp.chat_id JOIN characters c ON c.id = cp.character_id
    WHERE cp.character_id = ${characterId} AND ${retainedCharacterSeatPredicate(sql`${ownerId}`)}
      AND NOT EXISTS (SELECT 1 FROM chat_participants o JOIN characters oc ON oc.id = o.character_id
        WHERE o.chat_id = cp.chat_id AND o.kind = 'character' AND oc.owner_id = ${ownerId} AND o.character_id != ${characterId})
    ORDER BY cp.chat_id`);
  return rows.map((row) => row.chatId);
}

async function foldOwnerRetirement(db: Db, ownerId: UserId, rooms: readonly ChatId[]): Promise<OwnerRetirement> {
  const snapshot = await ownerCanonSnapshot(db, ownerId);
  const accums = createOwnerAccums();
  const kept: RetiredSpend[] = [];
  const roomRows: { id: ChatId; createdAt: number; forked: number }[] = [];
  const seatRows: { cid: CharacterId; chatId: ChatId; forked: number }[] = [];
  // A character's rooms are as many as its owner made, so each read binds them in chunks under the variable cap.
  for (const chunk of chunkBoundValues(rooms, ID_LIST_OTHER_BINDS)) {
    const list = idList(chunk);
    await scanMessages(db, list, (row) => {
      foldCanonMessage(ownerId, row, accums);
      kept.push(...retiredSpendOf(ownerId, row));
    });
    await scanSwipes(db, list, (row) => foldCanonSwipe(ownerId, row, accums));
    roomRows.push(
      ...(await db.all<{ id: ChatId; createdAt: number; forked: number }>(sql`
        SELECT id, created_at AS createdAt, parent_chat_id IS NOT NULL AS forked FROM chats WHERE id IN (${list}) ORDER BY id`)),
    );
    seatRows.push(
      ...(await db.all<{ cid: CharacterId; chatId: ChatId; forked: number }>(sql`
        SELECT DISTINCT cp.character_id AS cid, cp.chat_id AS chatId, ch.parent_chat_id IS NOT NULL AS forked
        FROM chat_participants cp JOIN chats ch ON ch.id = cp.chat_id JOIN characters c ON c.id = cp.character_id
        WHERE cp.chat_id IN (${list}) AND ${retainedCharacterSeatPredicate(sql`${ownerId}`)} ORDER BY cp.character_id, cp.chat_id`)),
    );
  }
  const seats = Map.groupBy(
    seatRows.map((row) => ({ cid: row.cid, forked: row.forked === 1 })),
    (row) => row.cid,
  );
  const authored = [...accums.charMap.keys()].map((id) => CHARACTER_ID.parse(id));
  const owned: { id: CharacterId }[] = [];
  for (const chunk of chunkBoundValues([...new Set([...authored, ...seats.keys()])], ID_LIST_OTHER_BINDS)) {
    owned.push(...(await db.all<{ id: CharacterId }>(sql`SELECT id FROM characters WHERE owner_id = ${ownerId} AND id IN (${idList(chunk)}) ORDER BY id`)));
  }
  return {
    ownerId,
    snapshot,
    accums,
    kept,
    rooms: roomRows.map((row) => ({ id: row.id, createdAt: row.createdAt, forked: row.forked === 1 })),
    seats,
    characters: owned.map((row) => row.id),
  };
}

// The rollups lose exactly the contribution the rebuild's fold gives the leaving canon, but its paid spend, which moves
// into the ledger as `retired-canon` rows.
function appendRetirement(write: BoundStatsWrites, plan: OwnerRetirement): void {
  const { ownerId, accums } = plan;
  const forks = plan.rooms.filter((room) => room.forked).length;
  const created = Map.groupBy(plan.rooms, (room) => statsBucketStart(room.createdAt));
  write.shiftStatsRollups({
    ownerId,
    owner: { ...grainMoves(accums.owner, OWNER_GRAIN, -1), chats: -plan.rooms.length, forkedChats: -forks },
    buckets: [...new Set([...accums.bucketMap.keys(), ...created.keys()])].map((bucketStart) => {
      const bucket = accums.bucketMap.get(bucketStart);
      return {
        bucketStart,
        moves: { ...(bucket === undefined ? {} : grainMoves(bucket, BUCKET_GRAIN, -1)), chatsCreated: -(created.get(bucketStart)?.length ?? 0) },
      };
    }),
    models: [...accums.modelMap.values()].map((entry) => ({ model: entry.model, provider: entry.provider, moves: grainMoves(entry.acc, MODEL_GRAIN, -1) })),
    characters: plan.characters.map((characterId) => {
      const acc = accums.charMap.get(characterId);
      const seats = plan.seats.get(characterId) ?? [];
      return {
        characterId,
        moves: {
          ...(acc === undefined ? {} : grainMoves(acc, CHARACTER_GRAIN, -1)),
          chats: -seats.length,
          forkedChats: -seats.filter((seat) => seat.forked).length,
        },
      };
    }),
  });
  write.retireCanonSpend({ ownerId, spends: plan.kept });
  write.bumpStatsCanonVersion(ownerId);
}

// Before the delete: the census guards read the seats the delete's cascade removes.
function appendCensus(
  write: BoundStatsWrites,
  scope: CanonRetirementScope,
  { ownerId, plan }: { readonly ownerId: UserId; readonly plan: OwnerRetirement | undefined },
): void {
  if (scope.kind === "character") {
    retireCharacterCensus(write, { ownerId, characterId: scope.characterId });
    return;
  }
  for (const characterId of plan?.seats.keys() ?? []) {
    shiftCharacterCensus(write, { ownerId, characterId, chatId: scope.chatId, direction: -1 });
  }
}

const snapshotMoved = (before: CanonSnapshot, now: CanonSnapshot): boolean => now.canonVersion !== before.canonVersion;

async function anyMoved(db: Db, plans: readonly OwnerRetirement[], error: unknown): Promise<boolean> {
  if (plans.length === 0 || isConstraintViolation(error)?.kind !== "not-null") {
    return false;
  }
  for (const plan of plans) {
    if (snapshotMoved(plan.snapshot, await ownerCanonSnapshot(db, plan.ownerId))) {
      return true;
    }
  }
  return false;
}

async function leavingShares(db: Db, scope: CanonRetirementScope): Promise<{ ownerId: UserId; rooms: readonly ChatId[] }[]> {
  if (scope.kind === "character") {
    return [{ ownerId: scope.ownerId, rooms: await roomsLosingLastSeat(db, scope.ownerId, scope.characterId) }];
  }
  const owners = await db
    .select()
    .from(retainedChatOwners(scope.chatId).as(RETAINED_CHAT_OWNERS_ALIAS))
    .orderBy(({ ownerId }) => ownerId);
  return owners.map((row) => ({ ownerId: row.ownerId, rooms: [scope.chatId] }));
}

/** Stats-built: the caller has already authorized the delete this plan surrounds. */
export function createPrepareCanonRetirement(
  writes: StatsRollupWrites,
): (handle: DatabaseHandle, scope: CanonRetirementScope) => Promise<CanonRetirement<BatchHandle, DatabaseHandle>> {
  return async (handle, scope) => {
    const db = databaseForOwner(handle);
    const shares = await leavingShares(db, scope);
    // A share with no leaving room moves only the census, which decides inside its own statement, so it reads no
    // canon and pays no guard: a bulk delete of unseated cards never contends with itself.
    const plans: OwnerRetirement[] = [];
    for (const share of shares.filter(({ rooms }) => rooms.length > 0)) {
      plans.push(await foldOwnerRetirement(db, share.ownerId, share.rooms));
    }
    const planOf = new Map(plans.map((plan) => [plan.ownerId, plan]));
    return {
      beforeDelete: (batch, batchDb): void => {
        const write = bindStatsWrites(writes, batch, batchDb);
        for (const plan of plans) {
          guardCanonUnchanged(write, plan.ownerId, plan.snapshot);
        }
        for (const plan of plans) {
          appendRetirement(write, plan);
        }
        for (const { ownerId } of shares) {
          appendCensus(write, scope, { ownerId, plan: planOf.get(ownerId) });
        }
      },
      afterDelete: (batch, batchDb): void => {
        if (plans.length === 0) {
          return;
        }
        const deleted = scope.kind === "character" ? scope.characterId : null;
        const characterIds = plans.flatMap((plan) => plan.characters.filter((id) => id !== deleted));
        settleRetainedChatRebase(bindStatsWrites(writes, batch, batchDb), { ownerIds: plans.map((plan) => plan.ownerId), characterIds });
      },
      refused: (error): Promise<boolean> => anyMoved(db, plans, error),
    };
  };
}

// The inverse of `appendRetirement` for one room coming back into scope. Spend is not added: the retirement kept it
// on the live rollups, and one retired ledger row per paid sample leaves instead, so canon carries it again. A room no
// owned seat holds voices no living owned character (a deleted voice reads as none), so the character grain is
// untouched; the new seat's own delta counts its character. The timeline and model rows a retirement emptied were
// deleted, so they are recreated here.
function appendAdmission(write: BoundStatsWrites, plan: OwnerRetirement, at: number): void {
  const { ownerId, accums } = plan;
  const forks = plan.rooms.filter((room) => room.forked).length;
  const created = Map.groupBy(plan.rooms, (room) => statsBucketStart(room.createdAt));
  write.shiftStatsRollups({
    ownerId,
    owner: { ...grainMoves(accums.owner, OWNER_GRAIN, 1), chats: plan.rooms.length, forkedChats: forks },
    buckets: [...new Set([...accums.bucketMap.keys(), ...created.keys()])].map((bucketStart) => {
      const bucket = accums.bucketMap.get(bucketStart);
      return {
        bucketStart,
        moves: { ...(bucket === undefined ? {} : grainMoves(bucket, BUCKET_GRAIN, 1)), chatsCreated: created.get(bucketStart)?.length ?? 0 },
      };
    }),
    models: [...accums.modelMap.values()].map((entry) => ({ model: entry.model, provider: entry.provider, moves: grainMoves(entry.acc, MODEL_GRAIN, 1) })),
    characters: [],
    recreateAt: at,
  });
  write.admitCanonSpend({ ownerId, spends: plan.kept });
  write.bumpStatsCanonVersion(ownerId);
}

const NO_ADMISSION: CanonAdmission<BatchHandle, DatabaseHandle> = {
  beforeSeat: () => undefined,
  afterSeat: () => undefined,
  refused: () => Promise.resolve(false),
};

/** Stats-built: the caller has already authorized the seat this plan surrounds. */
export function createPrepareCanonAdmission(writes: StatsRollupWrites, now: Clock): PrepareCanonAdmission<BatchHandle, DatabaseHandle> {
  return async (handle, { ownerId, chatId }) => {
    const db = databaseForOwner(handle);
    const [outOfScope] = await db.all<{ id: ChatId }>(sql`
      SELECT ch.id AS id FROM chats ch WHERE ch.id = ${chatId} AND ch.started_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM chat_participants cp JOIN characters c ON c.id = cp.character_id
          WHERE cp.chat_id = ch.id AND cp.kind = 'character' AND c.owner_id = ${ownerId})`);
    if (outOfScope === undefined) {
      return NO_ADMISSION;
    }
    const plan = await foldOwnerRetirement(db, ownerId, [chatId]);
    return {
      beforeSeat: (batch, batchDb): void => {
        const write = bindStatsWrites(writes, batch, batchDb);
        guardCanonUnchanged(write, ownerId, plan.snapshot);
        appendAdmission(write, plan, now());
      },
      afterSeat: (batch, batchDb): void => settleRetainedChatRebase(bindStatsWrites(writes, batch, batchDb), { ownerIds: [ownerId], characterIds: [] }),
      refused: (error): Promise<boolean> => anyMoved(db, [plan], error),
    };
  };
}
