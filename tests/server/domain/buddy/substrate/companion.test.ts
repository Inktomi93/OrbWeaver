// @subject packages/server/src/domain/buddy/substrate/companion.ts
// The companion's state math, apart from the slow composed-root suites: the hatch defaults and canned souls, the mood's
// decay and hold bounds, the bond tiers' first experience, the two animation sources, sleep against the shorter timer,
// the ceiling's due instant, the strongest stat's tie-break, and the preamble's voice, facts and answered proposals.
import type { BuddyMood, BuddyPet, BuddyStats } from "@orb/contracts/buddy";
import {
  BUDDY_BOND_TIER_XP,
  BUDDY_EVENT_DEFS,
  BUDDY_OWN_PET_PACK,
  BUDDY_OWN_SHEET_POSES,
  BUDDY_PET_DEFAULT,
  BUDDY_POSES,
  BUDDY_STATS,
  BUDDY_TEMPERAMENT_DEFAULT,
  BUDDY_TEMPERAMENT_STATS,
  BUDDY_TEMPERAMENTS,
} from "@orb/contracts/buddy";
import { ID_PREFIX } from "@orb/kit/ids";
import { MS_PER_MINUTE } from "@orb/kit/time";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { CompanionVoice } from "#server/domain/buddy/substrate/companion.ts";
import {
  animationOf,
  asleepAt,
  bondOf,
  ceilingDueIn,
  companionVoice,
  dominantStat,
  hatchedCompanion,
  moodAfter,
  moodAt,
  personalityLine,
  preambleText,
  proposalAnswerLine,
  voiceNameLine,
  voicePersonalityLine,
  voiceText,
} from "#server/domain/buddy/substrate/companion.ts";
import { BUDDY_MOOD_DECAY_MS, BUDDY_MOOD_HOLD_MS, creaturePose } from "#server/domain/buddy/substrate/index.ts";

const VOICE: CompanionVoice = {
  name: "Pip",
  personality: "Fond of maps and very fond of snacks.",
  temperament: "steady",
  bond: "stranger",
  mood: "content",
  stats: BUDDY_TEMPERAMENT_STATS.steady,
};
const FLAT: BuddyStats = { lore: 1, wit: 1, warmth: 1, mischief: 1, focus: 1 };

test("a hatch takes the defaults for absent choices, and each temperament writes its own canned soul and stats", () => {
  expect(hatchedCompanion({})).toStrictEqual({
    name: null,
    personality: personalityLine({ personality: null, temperament: BUDDY_TEMPERAMENT_DEFAULT }),
    temperament: BUDDY_TEMPERAMENT_DEFAULT,
    pet: BUDDY_PET_DEFAULT,
    stats: BUDDY_TEMPERAMENT_STATS[BUDDY_TEMPERAMENT_DEFAULT],
  });
  for (const temperament of BUDDY_TEMPERAMENTS) {
    const hatched = hatchedCompanion({ name: "Pip", temperament, pet: BUDDY_PET_DEFAULT });
    expect(hatched.stats).toBe(BUDDY_TEMPERAMENT_STATS[temperament]);
    expect(hatched.personality).toBe(personalityLine({ personality: null, temperament }));
    expect(hatched.personality.length).toBeGreaterThan(0);
  }
});

test("a mood shows until its decay instant and reads content from it", () => {
  const now = 1_000_000;
  expect(moodAt({ mood: "proud", moodAt: null }, now)).toBe("content");
  expect(moodAt({ mood: "proud", moodAt: now - BUDDY_MOOD_DECAY_MS + 1 }, now)).toBe("proud");
  expect(moodAt({ mood: "proud", moodAt: now - BUDDY_MOOD_DECAY_MS }, now)).toBe("content");
});

test("a lower mood waits out the hold, an equal or higher one lands, and the hold ends exactly at its bound", () => {
  const now = 5_000_000;
  const stored = (mood: BuddyMood, ago: number | null): { readonly mood: BuddyMood; readonly moodAt: number | null } => ({
    mood,
    moodAt: ago === null ? null : now - ago,
  });
  // Not held: even a much lower priority lands.
  expect(moodAfter(stored("anxious", null), "talk", now)).toBe(BUDDY_EVENT_DEFS.talk.mood);
  // Held: a lower priority waits, an equal or higher one lands.
  expect(moodAfter(stored("anxious", 1), "talk", now)).toBeNull();
  expect(moodAfter(stored("working", 1), "talk", now)).toBe(BUDDY_EVENT_DEFS.talk.mood);
  expect(moodAfter(stored("content", 1), "talk", now)).toBe(BUDDY_EVENT_DEFS.talk.mood);
  // Exactly at the hold is past it.
  expect(moodAfter(stored("anxious", BUDDY_MOOD_HOLD_MS), "talk", now)).toBe(BUDDY_EVENT_DEFS.talk.mood);
  expect(moodAfter(stored("anxious", BUDDY_MOOD_HOLD_MS - 1), "talk", now)).toBeNull();
});

test("the bond tier turns over at its first experience, and the top tier has no next", () => {
  const cases = [
    { xp: 0, tier: "stranger", next: BUDDY_BOND_TIER_XP.acquaintance },
    { xp: BUDDY_BOND_TIER_XP.acquaintance - 1, tier: "stranger", next: BUDDY_BOND_TIER_XP.acquaintance },
    { xp: BUDDY_BOND_TIER_XP.acquaintance, tier: "acquaintance", next: BUDDY_BOND_TIER_XP.friend },
    { xp: BUDDY_BOND_TIER_XP.friend - 1, tier: "acquaintance", next: BUDDY_BOND_TIER_XP.friend },
    { xp: BUDDY_BOND_TIER_XP.friend, tier: "friend", next: BUDDY_BOND_TIER_XP.bestie },
    { xp: BUDDY_BOND_TIER_XP.bestie - 1, tier: "friend", next: BUDDY_BOND_TIER_XP.bestie },
    { xp: BUDDY_BOND_TIER_XP.bestie, tier: "bestie", next: null },
    { xp: BUDDY_BOND_TIER_XP.bestie + 500, tier: "bestie", next: null },
  ] as const;
  for (const { xp, tier, next } of cases) {
    expect(bondOf(xp)).toStrictEqual({ xp, tier, nextTierXp: next });
  }
});

test("a drawn pet plays its sheet's row, and a packed pet plays its creature's", ({ ids }) => {
  const drawn: BuddyPet = { pack: BUDDY_OWN_PET_PACK, sheetAssetId: ids.typeId(ID_PREFIX.asset) };
  for (const pose of BUDDY_POSES) {
    expect(animationOf(drawn, pose)).toBe(BUDDY_OWN_SHEET_POSES[pose]);
  }
  expect(BUDDY_OWN_SHEET_POSES["sitting-left"]).toBe(BUDDY_OWN_SHEET_POSES["sitting-right"]);
  const cow: BuddyPet = { pack: "cozy-pixel-animals", creature: "cow" };
  expect(animationOf(cow, "thinking")).toBe(creaturePose("cow", "thinking"));
  expect(animationOf(cow, "sleeping")).toBe(creaturePose("cow", "sleeping"));
});

test("the buddy sleeps past the shorter of the user's timer and the ceiling, and never while a run is live", () => {
  const lastActiveAt = 10 * MS_PER_MINUTE;
  const at = (minutes: number): { readonly running: boolean; readonly lastActiveAt: number; readonly now: number } => ({
    running: false,
    lastActiveAt,
    now: lastActiveAt + minutes * MS_PER_MINUTE,
  });
  // Exactly at the timer is not past it.
  expect(asleepAt({ ...at(5), idleMinutes: 5, ceilingMinutes: 30 })).toBe(false);
  expect(asleepAt({ ...at(5), idleMinutes: 4, ceilingMinutes: 30 })).toBe(true);
  // The shorter of the two decides; "never" leaves only the ceiling.
  expect(asleepAt({ ...at(5), idleMinutes: 60, ceilingMinutes: 5 })).toBe(false);
  expect(asleepAt({ ...at(5), idleMinutes: "never", ceilingMinutes: 5 })).toBe(false);
  expect(asleepAt({ ...at(6), idleMinutes: 60, ceilingMinutes: 5 })).toBe(true);
  expect(asleepAt({ ...at(6), idleMinutes: "never", ceilingMinutes: 5 })).toBe(true);
  expect(asleepAt({ ...at(6), running: true, idleMinutes: 5, ceilingMinutes: 5 })).toBe(false);
});

test("the ceiling falls due at the last activity plus the ceiling", () => {
  const lastActiveAt = 1000;
  expect(ceilingDueIn({ lastActiveAt, ceilingMinutes: 5, now: lastActiveAt })).toBe(5 * MS_PER_MINUTE);
  expect(ceilingDueIn({ lastActiveAt, ceilingMinutes: 5, now: lastActiveAt + 2 * MS_PER_MINUTE })).toBe(3 * MS_PER_MINUTE);
  expect(ceilingDueIn({ lastActiveAt, ceilingMinutes: 5, now: lastActiveAt + 5 * MS_PER_MINUTE })).toBe(0);
  expect(ceilingDueIn({ lastActiveAt, ceilingMinutes: 5, now: lastActiveAt + 6 * MS_PER_MINUTE })).toBeLessThan(0);
});

test("the strongest stat wins, and a tie goes to the stat listed first", () => {
  expect(dominantStat(FLAT)).toBe(BUDDY_STATS[0]);
  for (const stat of BUDDY_STATS) {
    expect(dominantStat({ ...FLAT, [stat]: 2 })).toBe(stat);
  }
  expect(dominantStat({ ...FLAT, [BUDDY_STATS[0]]: 2, [BUDDY_STATS[1]]: 2 })).toBe(BUDDY_STATS[0]);
});

test("the stored companion reads its tier from experience and its mood as it shows at now", () => {
  const row = {
    name: "Pip",
    personality: "Fond of maps.",
    temperament: "steady" as const,
    stats: BUDDY_TEMPERAMENT_STATS.steady,
    bondXp: BUDDY_BOND_TIER_XP.friend,
    mood: "proud" as const,
    moodAt: 1000,
  };
  expect(companionVoice(row, 1000 + BUDDY_MOOD_DECAY_MS - 1)).toStrictEqual({
    name: "Pip",
    personality: "Fond of maps.",
    temperament: "steady",
    bond: "friend",
    mood: "proud",
    stats: BUDDY_TEMPERAMENT_STATS.steady,
  });
  expect(companionVoice(row, 1000 + BUDDY_MOOD_DECAY_MS).mood).toBe("content");
});

test("a stored personality wins, and each temperament's canned line is its own non-empty text", () => {
  expect(personalityLine({ personality: "Quiet.", temperament: "warm" })).toBe("Quiet.");
  const canned = BUDDY_TEMPERAMENTS.map((temperament) => personalityLine({ personality: null, temperament }));
  expect(nonEmpty(canned).every((line) => line.length > 0)).toBe(true);
  expect(new Set(canned).size).toBe(BUDDY_TEMPERAMENTS.length);
});

test("the voice's name and personality lines say what they carry, and an unnamed buddy is told so", () => {
  expect(voiceNameLine(null)).not.toBe("");
  expect(voiceNameLine("Pip")).toContain("Pip");
  expect(voiceNameLine("Pip")).not.toBe(voiceNameLine(null));
  expect(voicePersonalityLine("Fond of maps.")).toContain("Fond of maps.");
  expect(voicePersonalityLine("Fond of maps.")).not.toBe("Fond of maps.");
});

test("the preamble is empty with no companion, and otherwise joins the voice, the kept facts and the answered proposals", () => {
  expect(preambleText(undefined, [], [])).toBe("");
  expect(preambleText(VOICE, [], [])).toBe(voiceText(VOICE));

  const facts = preambleText(VOICE, [{ text: "likes tea" }, { text: "hates rain" }], []);
  expect(facts.endsWith("- likes tea\n- hates rain")).toBe(true);
  const factLines = facts.split("\n");
  const firstFact = factLines.findIndex((line) => line.startsWith("- "));
  expect(factLines[firstFact - 1]?.length).toBeGreaterThan(0);

  const answers = preambleText(
    VOICE,
    [],
    [
      { answer: "applied", paths: ["/work/a", "/work/b"] },
      { answer: "turned-down", paths: ["/work/c"] },
    ],
  );
  expect(answers.endsWith("- applied: /work/a\n- applied: /work/b\n- turned down: /work/c")).toBe(true);
  const answerLines = answers.split("\n");
  const firstAnswer = answerLines.findIndex((line) => line.startsWith("- "));
  expect(answerLines[firstAnswer - 1]?.length).toBeGreaterThan(0);
});

test("an answered proposal reads as the user's act and its path", () => {
  expect(proposalAnswerLine("applied", "/work/a")).toBe("- applied: /work/a");
  expect(proposalAnswerLine("turned-down", "/work/a")).toBe("- turned down: /work/a");
});
