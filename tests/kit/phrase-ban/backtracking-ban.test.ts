import type { PhraseBanEntry } from "@orb/kit/phrase-ban";
import { createPhraseBan, normalizePhrase, PHRASE_BAN_MARGIN } from "@orb/kit/phrase-ban";
import { expect, test } from "@orb/testkit/node";

const LIMITS = { maxCuts: 8, maxCutsPerPosition: 2 };
const BAN: PhraseBanEntry = { phrase: "a testament to", soft: false };
const SLOP: PhraseBanEntry = { phrase: "shivers down", soft: true };

test("a listed phrase is cut back over the whitespace before it, whatever its case or quotes", () => {
  const ban = createPhraseBan([BAN, { phrase: "don't", soft: false }], LIMITS);
  const text = "It was A Testament\tto grit.";
  const check = ban.check(text, false, 0);
  expect(check.cut).toEqual({ at: 6, match: { start: 7, end: 21, entry: BAN } });

  const quoted = createPhraseBan([{ phrase: "don't", soft: false }], LIMITS).check("I don’t know", true, 0);
  expect(quoted.cut?.match.start).toBe(2);
});

test("a phrase needs a word boundary at a letter end, and waits for one at the end of unfinished text", () => {
  // One matcher per reply: a matcher reads its calls as one reply growing.
  const entries: readonly PhraseBanEntry[] = [{ phrase: "ban", soft: false }];
  expect(createPhraseBan(entries, LIMITS).check("a banana split", true, 0).cut).toBeNull();
  const ban = createPhraseBan(entries, LIMITS);
  // "ban" at the very end may still become "banana": not settled until more text or the end.
  expect(ban.check("the ban", false, 0).cut).toBeNull();
  expect(ban.check("the ban", true, 0).cut?.match.start).toBe(4);
});

test("text that could still begin a listed phrase is held back; the end of the reply releases all of it", () => {
  const ban = createPhraseBan([BAN], LIMITS);
  const text = "x".repeat(100);
  const hold = BAN.phrase.length + PHRASE_BAN_MARGIN;
  expect(ban.check(text, false, 0).safe).toBe(100 - hold);
  expect(ban.check(text, true, 0).safe).toBe(100);
});

test("a match that starts in released text is kept, never cut", () => {
  const ban = createPhraseBan([BAN], LIMITS);
  const check = ban.check("It was a testament to grit", false, 10);
  expect(check.cut).toBeNull();
  expect(check.kept.map((kept) => kept.reason)).toEqual(["released"]);
});

test("a cut never backs into released text: it stops at the release point", () => {
  const ban = createPhraseBan([BAN], LIMITS);
  expect(ban.check("It was   a testament to grit", false, 8).cut?.at).toBe(8);
});

test("a soft entry is cut once per position and kept when the model writes it again", () => {
  const ban = createPhraseBan([SLOP], LIMITS);
  const first = ban.check("Cold shivers down her spine", false, 0);
  expect(first.cut?.at).toBe(4);
  const again = ban.check("Cold shivers down her spine", false, 0);
  expect(again.cut).toBeNull();
  expect(again.kept.map((kept) => kept.reason)).toEqual(["soft-once"]);
});

test("a hard entry is cut until its position runs out of cuts, then kept", () => {
  const ban = createPhraseBan([BAN], LIMITS);
  const text = "It was a testament to grit";
  expect(ban.check(text, false, 0).cut?.at).toBe(6);
  expect(ban.check(text, false, 0).cut?.at).toBe(6);
  const third = ban.check(text, false, 0);
  expect(third.cut).toBeNull();
  expect(third.kept.map((kept) => kept.reason)).toEqual(["position-cap"]);
  expect(ban.cuts()).toBe(2);
});

test("the reply cap keeps every later match", () => {
  const ban = createPhraseBan([BAN], { maxCuts: 1, maxCutsPerPosition: 4 });
  expect(ban.check("It was a testament to grit", false, 0).cut).not.toBeNull();
  const capped = ban.check("Then a testament to luck", false, 0);
  expect(capped.cut).toBeNull();
  expect(capped.kept.map((kept) => kept.reason)).toEqual(["reply-cap"]);
});

test("a cut forgets the cuts made past it, which belonged to discarded text", () => {
  const ban = createPhraseBan([BAN], { maxCuts: 8, maxCutsPerPosition: 1 });
  expect(ban.check("Long ago a testament to grit", false, 0).cut?.at).toBe(8);
  expect(ban.check("Long a testament to grit", false, 0).cut?.at).toBe(4);
  // The position-8 cut belonged to text the earlier cut threw away, so position 8 has its cut again.
  expect(ban.check("Long ago a testament to grit", false, 0).cut?.at).toBe(8);
});

// A reply that grows token by token, as a server streams it: each prefix is checked unfinished, the whole text finished.
function streamed(text: string): readonly { readonly text: string; readonly done: boolean }[] {
  const words = text.split(/(?<= )/u);
  return words.map((_, index) => ({ text: words.slice(0, index + 1).join(""), done: index === words.length - 1 }));
}

const SMIRK_BAN: PhraseBanEntry = { phrase: "a smirk played on her lips", soft: false };
const SMIRK_TEXT = "He looked up. A smirk played on her lips.";

test("a kept entry inside a longer ban that started earlier leaves the ban to be cut once it is whole", () => {
  const smirk: PhraseBanEntry = { phrase: "smirk", soft: true };
  const ban = createPhraseBan([SMIRK_BAN, smirk], LIMITS);
  // The soft word settles first and is pushed down; the step writes it again at the same place, where it is kept.
  expect(ban.check("He looked up. A smirk ", false, 0).cut?.match.entry).toBe(smirk);
  expect(ban.check("He looked up. A smirk ", false, 0).kept.map((kept) => kept.reason)).toEqual(["soft-once"]);
  const cuts = streamed(SMIRK_TEXT).map((step) => ban.check(step.text, step.done, 0).cut);
  expect(cuts.filter((cut) => cut !== null).map((cut) => cut.match.entry)).toEqual([SMIRK_BAN]);
});

test("an inner ban kept at its position cap leaves the outer ban that holds it to be cut", () => {
  const inner: PhraseBanEntry = { phrase: "smirk", soft: false };
  const ban = createPhraseBan([SMIRK_BAN, inner], { maxCuts: 8, maxCutsPerPosition: 1 });
  expect(ban.check("He looked up. A smirk ", false, 0).cut?.match.entry).toBe(inner);
  expect(ban.check("He looked up. A smirk ", false, 0).kept.map((kept) => kept.reason)).toEqual(["position-cap"]);
  const cut = ban.check(SMIRK_TEXT, true, 0).cut;
  expect(cut?.match.entry).toBe(SMIRK_BAN);
  expect(cut?.at).toBe(13);
});

test("text after a kept match is held while a longer listed phrase that started before it can still complete", () => {
  const smirk: PhraseBanEntry = { phrase: "smirk", soft: true };
  const ban = createPhraseBan([SMIRK_BAN, smirk], LIMITS);
  ban.check("He looked up. A smirk ", false, 0);
  const kept = ban.check("He looked up. A smirk played", false, 0);
  expect(kept.cut).toBeNull();
  // The outer ban starts at 14 and is not settled: nothing from it on may leave.
  expect(kept.safe).toBeLessThanOrEqual(14);
});

test("of two phrases starting at one place the longer one is the match, and a blank phrase is never listed", () => {
  const short: PhraseBanEntry = { phrase: "a testament", soft: false };
  const ban = createPhraseBan([{ phrase: "   ", soft: false }, short, BAN], LIMITS);
  expect(ban.check("It was a testament to grit", false, 0).cut?.match.entry).toBe(BAN);
});

test("every curly, reversed and modifier quote reads as its straight quote", () => {
  const variants = [
    ["‘", "'"],
    ["’", "'"],
    ["‛", "'"],
    ["ʼ", "'"],
    ["“", '"'],
    ["”", '"'],
    ["„", '"'],
    ["‟", '"'],
  ] as const;
  for (const [variant, straight] of variants) {
    expect(normalizePhrase(`${variant}yes${variant}`), variant).toBe(`${straight}yes${straight}`);
  }
});

test("a phrase that ends on punctuation needs no word boundary after it", () => {
  const ban = createPhraseBan([{ phrase: "wait,", soft: false }], LIMITS);
  expect(ban.check("Oh wait,what", true, 0).cut?.match.start).toBe(3);
});

// A longer ban that starts before a shorter entry and completes after it, so its cut lands before the shorter one's.
const WALKED: PhraseBanEntry = { phrase: "they walked on and on forever", soft: false };
const WALKED_TEXT = "Hi. they walked on and on forever.";
const BEFORE_WALKED_ENDS = "Hi. they walked on and on f";

test("a cut forgets the push-downs made past it, so a soft entry written again there is pushed down again", () => {
  const onAndOn: PhraseBanEntry = { phrase: "on and on", soft: true };
  const ban = createPhraseBan([WALKED, onAndOn], LIMITS);
  expect(ban.check(BEFORE_WALKED_ENDS, false, 0).cut?.match.entry).toBe(onAndOn);
  expect(ban.check(WALKED_TEXT, true, 0).cut?.match.entry).toBe(WALKED);
  expect(ban.check(BEFORE_WALKED_ENDS, false, 0).cut?.match.entry).toBe(onAndOn);
});

test("a cut forgets the matches kept past it, so an entry written again there is cut again", () => {
  const onAndOn: PhraseBanEntry = { phrase: "on and on", soft: false };
  const ban = createPhraseBan([WALKED, onAndOn], { maxCuts: 8, maxCutsPerPosition: 1 });
  expect(ban.check(BEFORE_WALKED_ENDS, false, 0).cut?.match.entry).toBe(onAndOn);
  expect(ban.check(BEFORE_WALKED_ENDS, false, 0).kept.map((kept) => kept.reason)).toEqual(["position-cap"]);
  expect(ban.check(WALKED_TEXT, true, 0).cut?.match.entry).toBe(WALKED);
  expect(ban.check(BEFORE_WALKED_ENDS, false, 0).cut?.match.entry).toBe(onAndOn);
});

test("a cut at a soft entry's own position keeps its push-down there", () => {
  const onAndOn: PhraseBanEntry = { phrase: "on and on", soft: true };
  const onAndOff: PhraseBanEntry = { phrase: "on and off", soft: false };
  const ban = createPhraseBan([onAndOn, onAndOff], { maxCuts: 8, maxCutsPerPosition: 3 });
  expect(ban.check(BEFORE_WALKED_ENDS, false, 0).cut?.at).toBe(15);
  expect(ban.check("Hi. they walked on and off.", true, 0).cut).toEqual(
    expect.objectContaining({ at: 15, match: expect.objectContaining({ entry: onAndOff }) }),
  );
  const again = ban.check(BEFORE_WALKED_ENDS, false, 0);
  expect(again.cut).toBeNull();
  expect(again.kept.map((kept) => kept.reason)).toEqual(["soft-once"]);
});
