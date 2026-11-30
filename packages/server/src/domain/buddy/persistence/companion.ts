// domain/buddy/persistence/companion — the companion's row (D366): the hatch form's choices, the stats and bond the
// host events grow, the mood the last event set and the user's last visit. One row per agent principal, written by the
// first hatch only; it cascades with the agent row. Mood decay and sleep are never stored: they are read off `moodAt`
// and `lastSeenAt` when the companion is shown.

import type { BuddyEvent, BuddyMood, BuddyPet, BuddyStat, BuddyStats, BuddyTemperament } from "@orb/contracts/buddy";
import { BUDDY_EVENT_DEFS, BUDDY_OWN_PET_PACK, BUDDY_STAT_MAX } from "@orb/contracts/buddy";
import type { Db } from "@orb/db";
import { buddies } from "@orb/db";
import type { AssetId, UserId } from "@orb/kit/ids";
import { eq, sql } from "drizzle-orm";
import { moodAfter } from "../substrate/companion.ts";

/** The companion as stored. */
export interface CompanionRow {
  readonly name: string | null;
  /** The soul's personality line, canned or written by the buddy's model at hatch; `null` on a row from before souls. */
  readonly personality: string | null;
  readonly temperament: BuddyTemperament;
  readonly pet: BuddyPet | null;
  readonly stats: BuddyStats;
  readonly bondXp: number;
  readonly mood: BuddyMood;
  readonly moodAt: number | null;
  readonly lastSeenAt: number | null;
  readonly memoryOn: boolean;
  readonly hatchedAt: number;
}

/** The companion of `agentUserId`, or `undefined` before its first hatch wrote one. A made-your-own pet whose sheet
 *  asset is gone reads `null`, so the caller shows the default. */
export async function selectCompanion(db: Db, agentUserId: UserId): Promise<CompanionRow | undefined> {
  const rows = await db.select().from(buddies).where(eq(buddies.agentUserId, agentUserId)).limit(1);
  const row = rows[0];
  if (row === undefined) {
    return undefined;
  }
  return {
    name: row.name,
    personality: row.personality,
    temperament: row.temperament,
    pet: petOf(row),
    stats: { lore: row.lore, wit: row.wit, warmth: row.warmth, mischief: row.mischief, focus: row.focus },
    bondXp: row.bondXp,
    mood: row.mood,
    moodAt: row.moodAt,
    lastSeenAt: row.lastSeenAt,
    memoryOn: row.memoryOn,
    hatchedAt: row.hatchedAt,
  };
}

function petOf(row: typeof buddies.$inferSelect): BuddyPet | null {
  if (row.petPack === BUDDY_OWN_PET_PACK) {
    return row.petSheetAssetId === null ? null : { pack: BUDDY_OWN_PET_PACK, sheetAssetId: row.petSheetAssetId };
  }
  // A bundled pet always names its creature; only a creature with colour variants names one (every Cozy animal has none).
  if (row.petCreature === null) {
    return null;
  }
  return row.petVariant === null ? { pack: row.petPack, creature: row.petCreature } : { pack: row.petPack, creature: row.petCreature, variant: row.petVariant };
}

// The pet's columns: a pack creature and its variant, or the user's own sheet. Every column is stated, so a re-dress
// clears what the last pet set (an absent variant writes null, never skips the column).
function petColumnsOf(pet: BuddyPet): Pick<typeof buddies.$inferInsert, "petPack" | "petCreature" | "petVariant" | "petSheetAssetId"> {
  return pet.pack === BUDDY_OWN_PET_PACK
    ? { petPack: pet.pack, petCreature: null, petVariant: null, petSheetAssetId: pet.sheetAssetId satisfies AssetId }
    : { petPack: pet.pack, petCreature: pet.creature, petVariant: pet.variant ?? null, petSheetAssetId: null };
}

/** Write the companion the first hatch chose; a later hatch keeps the one it finds. */
export async function insertCompanion(
  db: Db,
  args: {
    readonly agentUserId: UserId;
    readonly name: string | null;
    readonly personality: string;
    readonly temperament: BuddyTemperament;
    readonly pet: BuddyPet;
    readonly stats: BuddyStats;
    readonly at: number;
  },
): Promise<void> {
  const petColumns = petColumnsOf(args.pet);
  await db
    .insert(buddies)
    .values({
      agentUserId: args.agentUserId,
      name: args.name,
      personality: args.personality,
      temperament: args.temperament,
      ...petColumns,
      ...args.stats,
      hatchedAt: args.at,
    })
    .onConflictDoNothing();
}

/** Write the soul the buddy's model gave it at hatch over the canned one. Its name lands only where the user gave none. */
export async function writeSoul(db: Db, agentUserId: UserId, soul: { readonly name: string; readonly personality: string }): Promise<void> {
  await db
    .update(buddies)
    .set({ personality: soul.personality, name: sql`coalesce(${buddies.name}, ${soul.name})` })
    .where(eq(buddies.agentUserId, agentUserId));
}

/** Write a restored companion whole, as its backup carries it; a buddy that holds one keeps it. */
export async function insertRestoredCompanion(db: Db, agentUserId: UserId, row: Omit<CompanionRow, "pet"> & { readonly pet: BuddyPet }): Promise<void> {
  const { pet, stats, ...rest } = row;
  await db
    .insert(buddies)
    .values({ agentUserId, ...rest, ...petColumnsOf(pet), ...stats })
    .onConflictDoNothing();
}

// One host event's effect: a new mood when it wins, a stat grown by one up to its ceiling, and bond experience.
async function applyCompanionEvent(
  db: Db,
  agentUserId: UserId,
  effect: { readonly mood: BuddyMood | null; readonly stat: BuddyStat | null; readonly xp: number; readonly at: number },
): Promise<void> {
  const grown = effect.stat === null ? {} : { [effect.stat]: sql`min(${buddies[effect.stat]} + 1, ${BUDDY_STAT_MAX})` };
  await db
    .update(buddies)
    .set({
      ...grown,
      bondXp: sql`${buddies.bondXp} + ${effect.xp}`,
      ...(effect.mood === null ? {} : { mood: effect.mood, moodAt: effect.at }),
    })
    .where(eq(buddies.agentUserId, agentUserId));
}

/** Let the familiar's mood settle to its baseline now, ending any hold; nothing else of it moves. */
export async function settleMood(db: Db, agentUserId: UserId): Promise<void> {
  await db.update(buddies).set({ moodAt: null }).where(eq(buddies.agentUserId, agentUserId));
}

/** Stamp the user's visit, and answer the one before it. */
export async function stampSeen(db: Db, agentUserId: UserId, at: number): Promise<number | null | undefined> {
  const before = await db.select({ lastSeenAt: buddies.lastSeenAt }).from(buddies).where(eq(buddies.agentUserId, agentUserId)).limit(1);
  await db.update(buddies).set({ lastSeenAt: at }).where(eq(buddies.agentUserId, agentUserId));
  return before[0]?.lastSeenAt;
}

/** Whether the user lets the buddy remember their work together. */
export async function writeMemoryOn(db: Db, agentUserId: UserId, memoryOn: boolean): Promise<void> {
  await db.update(buddies).set({ memoryOn }).where(eq(buddies.agentUserId, agentUserId));
}

/** Apply one host event to the companion of `agentUserId`. A buddy with no row takes nothing. */
export async function recordCompanionEvent(db: Db, agentUserId: UserId, event: BuddyEvent, at: number): Promise<void> {
  const row = await selectCompanion(db, agentUserId);
  if (row === undefined) {
    return;
  }
  const { stat, xp } = BUDDY_EVENT_DEFS[event];
  await applyCompanionEvent(db, agentUserId, { mood: moodAfter(row, event, at), stat, xp, at });
}

/** Dress the buddy in a pet. */
export async function writePet(db: Db, agentUserId: UserId, pet: BuddyPet): Promise<void> {
  await db.update(buddies).set(petColumnsOf(pet)).where(eq(buddies.agentUserId, agentUserId));
}
