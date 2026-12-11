import type { PhraseBanEntry } from "@orb/kit/phrase-ban";
import { createPhraseBan, PHRASE_BAN_MARGIN } from "@orb/kit/phrase-ban";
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
  const ban = createPhraseBan([{ phrase: "ban", soft: false }], LIMITS);
  expect(ban.check("a banana split", true, 0).cut).toBeNull();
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

test("of two phrases starting at one place the longer one is the match, and a blank phrase is never listed", () => {
  const short: PhraseBanEntry = { phrase: "a testament", soft: false };
  const ban = createPhraseBan([{ phrase: "   ", soft: false }, short, BAN], LIMITS);
  expect(ban.check("It was a testament to grit", false, 0).cut?.match.entry).toBe(BAN);
});
