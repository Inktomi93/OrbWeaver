// @subject packages/server/src/domain/buddy/substrate/reactions.ts
// @subject packages/server/src/domain/buddy/substrate/reaction-pools.ts
// The reaction pools and the pick: every pool holds enough distinct lines that a repeat is rare, every line fits the
// Den's bubble and the stored line's bound, the strongest stat picks the cell, a held mood picks its own pool, a pet
// pack's lines join, and the same event key always picks the same line.

import type { BuddyEvent, BuddyMood, BuddyPet, BuddyStat, BuddyStats } from "@orb/contracts/buddy";
import { BUDDY_EVENT_DEFS, BUDDY_EVENTS, BUDDY_MOODS, BUDDY_OWN_PET_PACK, BUDDY_PET_DEFAULT, BUDDY_REACTION_LINE_MAX, BUDDY_STATS } from "@orb/contracts/buddy";
import { ID_PREFIX } from "@orb/kit/ids";
import type { SeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { buddyPackLines } from "#server/domain/buddy/substrate/index.ts";
import { HELD_LINES, REACTION_LINES } from "#server/domain/buddy/substrate/reaction-pools.ts";
import { poolLine, reactionPool } from "#server/domain/buddy/substrate/reactions.ts";

// Fewer lines than this in one pool and a user who sees the same event a few times a day hears the same line.
const POOL_FLOOR = 6;
// A drawn pet's pack adds no lines of its own, so a pool is the host cell alone.
const plainPet = (ids: SeededIds): BuddyPet => ({ pack: BUDDY_OWN_PET_PACK, sheetAssetId: ids.typeId(ID_PREFIX.asset) });
const FLAT: BuddyStats = { lore: 1, wit: 1, warmth: 1, mischief: 1, focus: 1 };

const statsLeading = (stat: BuddyStat): BuddyStats => ({ ...FLAT, [stat]: 9 });

test("every event cell and every held-mood pool holds enough distinct lines, and each fits the bubble's bound", ({ ids }) => {
  const pools: readonly (readonly string[])[] = [
    ...BUDDY_EVENTS.flatMap((event: BuddyEvent) => BUDDY_STATS.map((stat) => REACTION_LINES[event][stat])),
    ...BUDDY_MOODS.map((mood: BuddyMood) => HELD_LINES[mood]),
  ];
  expect(pools).toHaveLength(BUDDY_EVENTS.length * BUDDY_STATS.length + BUDDY_MOODS.length);
  for (const pool of pools) {
    expect(new Set(pool).size).toBe(pool.length);
    expect(pool.length).toBeGreaterThanOrEqual(POOL_FLOOR);
    for (const line of pool) {
      expect(line.trim()).toBe(line);
      expect(line.length).toBeGreaterThan(0);
      expect(line.length).toBeLessThanOrEqual(BUDDY_REACTION_LINE_MAX);
    }
  }
  const packLines = BUDDY_EVENTS.flatMap((event) => [...buddyPackLines(BUDDY_PET_DEFAULT)[event], ...buddyPackLines(plainPet(ids))[event]]);
  expect(packLines.length).toBeGreaterThan(0);
  for (const line of packLines) {
    expect(line.length).toBeLessThanOrEqual(BUDDY_REACTION_LINE_MAX);
  }
});

test("the strongest stat picks the event's cell, a held mood picks its own pool, and the pet's pack adds its lines", ({ ids }) => {
  const pet = plainPet(ids);
  const event = "landed";
  const own = BUDDY_EVENT_DEFS[event].mood;
  expect(reactionPool({ event, mood: own, stats: statsLeading("mischief"), pet })).toStrictEqual(REACTION_LINES.landed.mischief);
  expect(reactionPool({ event, mood: own, stats: statsLeading("focus"), pet })).toStrictEqual(REACTION_LINES.landed.focus);
  // A tie goes to the stat listed first, as the voice's form does.
  expect(reactionPool({ event, mood: own, stats: FLAT, pet })).toStrictEqual(REACTION_LINES.landed[BUDDY_STATS[0]]);
  // The event's mood lost to a held one: the held mood's pool speaks.
  expect(reactionPool({ event, mood: "anxious", stats: statsLeading("focus"), pet })).toStrictEqual(HELD_LINES.anxious);
  // The default pet's pack adds its lines for the event after the cell's own.
  const packLines = buddyPackLines(BUDDY_PET_DEFAULT)[event];
  expect(packLines.length).toBeGreaterThan(0);
  expect(reactionPool({ event, mood: own, stats: statsLeading("focus"), pet: BUDDY_PET_DEFAULT })).toStrictEqual([
    ...REACTION_LINES.landed.focus,
    ...packLines,
  ]);
});

test("the same event key picks the same line every time, and different keys reach different lines", () => {
  const pool = REACTION_LINES.fed.warmth;
  const keys = Array.from({ length: 40 }, (_, index) => `fed:${String(index)}`);
  const picks = keys.map((key) => poolLine(pool, key));
  expect(keys.map((key) => poolLine(pool, key))).toStrictEqual(picks);
  for (const pick of picks) {
    expect(pool).toContain(pick);
  }
  // A pick that ignored the key, or always took one slot, would reach one line.
  expect(new Set(picks).size).toBeGreaterThan(pool.length / 2);
});
