// @subject packages/server/src/domain/buddy/substrate/companion.ts
// The buddy's voice block, driven one companion field at a time: each member of each field writes its own line, and a
// change to one field changes that field's line and no other. The form line follows the strongest stat alone.
import type { BuddyStat, BuddyStats } from "@orb/contracts/buddy";
import { BUDDY_BOND_TIERS, BUDDY_MOODS, BUDDY_STATS, BUDDY_TEMPERAMENT_STATS, BUDDY_TEMPERAMENTS } from "@orb/contracts/buddy";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { CompanionVoice } from "#server/domain/buddy/substrate/companion.ts";
import { VOICE_FORM_OPENING, VOICE_SHOW_NOT_TELL, voiceText } from "#server/domain/buddy/substrate/companion.ts";

const BASE: CompanionVoice = {
  name: "Pip",
  personality: "Fond of maps and very fond of snacks.",
  temperament: "steady",
  bond: "stranger",
  mood: "content",
  stats: BUDDY_TEMPERAMENT_STATS.steady,
};

// The stat values a hatch and a long friendship give: below, at and above the hatch's leading values.
const STAT_VALUES = [0, 1, 3, 5, 40] as const;
// Far above every value in `STAT_VALUES`, so the stat holding it stays the strongest while another one moves.
const LEADING = 60;

const linesOf = (voice: CompanionVoice): readonly string[] => voiceText(voice).split("\n");

// The indexes of the lines `variant` writes differently from `from`.
function changedLines(variant: CompanionVoice, from: CompanionVoice = BASE): readonly number[] {
  const base = linesOf(from);
  const lines = linesOf(variant);
  expect(lines).toHaveLength(base.length);
  return lines.flatMap((line, index) => (line === base[index] ? [] : [index]));
}

// The one line every variant of a field moves, and that line's text in the base and in each variant.
function movedLine(variants: readonly CompanionVoice[], from: CompanionVoice = BASE): { readonly lines: number; readonly texts: readonly string[] } {
  const moved = new Set(variants.flatMap((variant) => changedLines(variant, from)));
  const [index = -1] = moved;
  return { lines: moved.size, texts: [from, ...variants].map((voice) => linesOf(voice)[index] ?? "") };
}

// All stats at one value but `leading`, which is far ahead of the rest.
function ledBy(leading: BuddyStat, rest = 1): BuddyStats {
  const stats: Record<BuddyStat, number> = { lore: rest, wit: rest, warmth: rest, mischief: rest, focus: rest };
  stats[leading] = LEADING;
  return stats;
}

test("each temperament, bond tier and mood writes its own line, and changes no other", () => {
  for (const variants of [
    BUDDY_TEMPERAMENTS.filter((temperament) => temperament !== BASE.temperament).map((temperament) => ({ ...BASE, temperament })),
    BUDDY_BOND_TIERS.filter((bond) => bond !== BASE.bond).map((bond) => ({ ...BASE, bond })),
    BUDDY_MOODS.filter((mood) => mood !== BASE.mood).map((mood) => ({ ...BASE, mood })),
  ]) {
    const { lines, texts } = movedLine(variants);
    expect(lines).toBe(1);
    expect(new Set(texts).size).toBe(texts.length);
  }
});

test("the name and the personality each change only their own line", () => {
  expect(changedLines({ ...BASE, name: "Zed" })).toHaveLength(1);
  expect(changedLines({ ...BASE, name: null })).toStrictEqual(changedLines({ ...BASE, name: "Zed" }));
  // A buddy with no name is told so, never named "null".
  expect(voiceText({ ...BASE, name: null })).not.toContain("null");
  const personality = changedLines({ ...BASE, personality: "Quiet, until there is cake." });
  expect(personality).toHaveLength(1);
  expect(personality).not.toStrictEqual(changedLines({ ...BASE, name: "Zed" }));
});

test("a row with no personality reads its temperament's canned one, a line of its own for each temperament", () => {
  const canned = BUDDY_TEMPERAMENTS.map((temperament) => ({ ...BASE, temperament, personality: null }));
  const personalityLine = changedLines({ ...BASE, personality: "Quiet, until there is cake." })[0] ?? -1;
  const lines = canned.map((voice) => linesOf(voice)[personalityLine]);
  expect(new Set(lines).size).toBe(BUDDY_TEMPERAMENTS.length);
  // The canned line is not the stored one: a stored personality always wins.
  expect(lines).not.toContain(linesOf(BASE)[personalityLine]);
});

test("each stat's strength changes only that stat's line while another stat leads, each stat on a line of its own", () => {
  const lineOf = new Map<BuddyStat, number>();
  for (const stat of BUDDY_STATS) {
    const leader = BUDDY_STATS.find((other) => other !== stat) ?? stat;
    const from = { ...BASE, stats: ledBy(leader) };
    const { lines, texts } = movedLine(
      STAT_VALUES.map((value) => ({ ...from, stats: { ...from.stats, [stat]: value } })),
      from,
    );
    expect(lines, stat).toBe(1);
    lineOf.set(stat, changedLines({ ...from, stats: { ...from.stats, [stat]: 0 } }, { ...from, stats: { ...from.stats, [stat]: 40 } })[0] ?? -1);
    // Faint below 3, clear at 3 and 4, strong from 5, the value a hatch's leading stats start at.
    const [, zero, one, three, five, forty] = texts;
    expect([zero === one, one === three, three === five, five === forty], stat).toStrictEqual([true, false, false, true]);
    expect(new Set(texts).size, stat).toBe(3);
  }
  expect(new Set(lineOf.values()).size).toBe(BUDDY_STATS.length);
});

test("the strongest stat names the form, a form of its own per stat, and a tie goes to the stat listed first", () => {
  const formLine = (voice: CompanionVoice): string => linesOf(voice).find((line) => line.startsWith(VOICE_FORM_OPENING)) ?? "";
  const forms = BUDDY_STATS.map((stat) => formLine({ ...BASE, stats: ledBy(stat) }));
  expect(new Set(forms).size).toBe(BUDDY_STATS.length);
  expect(formLine({ ...BASE, stats: ledBy(BUDDY_STATS[0], LEADING) })).toBe(forms[0]);
  expect(formLine({ ...BASE, stats: { ...ledBy(BUDDY_STATS[1]), [BUDDY_STATS[2]]: LEADING } })).toBe(forms[1]);
});

test("the voice opens by telling the buddy to show its traits in how it talks, never to recite them", () => {
  expect(linesOf(BASE)[0]).toBe(VOICE_SHOW_NOT_TELL);
});

test("a stat's three bands are the values' own: faint below three, clear from three, strong from five", () => {
  // The voice's lines start at index 7 with the first stat, in `BUDDY_STATS` order.
  const statsStart = 7;
  const lineOfStat = (stat: BuddyStat, value: number): string => {
    const stats = { ...ledBy("lore"), [stat]: value };
    return linesOf({ ...BASE, stats })[statsStart + BUDDY_STATS.indexOf(stat)] ?? "";
  };
  // The band's own line, so a swap of two bands cannot pass by keeping the equality pattern.
  expect([lineOfStat("wit", 0), lineOfStat("wit", 3), lineOfStat("wit", 5)]).toStrictEqual(["You rarely joke.", "You joke now and then.", "You joke often."]);
  // The values between the floors read the band of the floor below them.
  expect(lineOfStat("wit", 2)).toBe(lineOfStat("wit", 0));
  expect(lineOfStat("wit", 4)).toBe(lineOfStat("wit", 3));
});

test("the form line names a title and a blurb for each leading stat", () => {
  for (const stat of BUDDY_STATS) {
    const form = linesOf({ ...BASE, stats: ledBy(stat) }).find((line) => line.startsWith(VOICE_FORM_OPENING));
    expect(form, stat).toMatch(/^Your form is the .+: .+\.$/u);
  }
});

test("every line of the voice block is non-empty for every member of every field", () => {
  const variants: readonly CompanionVoice[] = [
    BASE,
    ...BUDDY_TEMPERAMENTS.map((temperament) => ({ ...BASE, temperament })),
    ...BUDDY_BOND_TIERS.map((bond) => ({ ...BASE, bond })),
    ...BUDDY_MOODS.map((mood) => ({ ...BASE, mood })),
    ...BUDDY_STATS.flatMap((stat) => [0, 3, 5].map((value) => ({ ...BASE, stats: { ...BASE.stats, [stat]: value } }))),
    { ...BASE, name: null },
  ];
  for (const voice of variants) {
    const lines = linesOf(voice);
    expect(lines, JSON.stringify(voice)).toHaveLength(13);
    expect(
      nonEmpty(lines).filter((line) => line === ""),
      JSON.stringify(voice),
    ).toStrictEqual([]);
  }
});
