// @subject packages/kit/src/phrase-ban/index.ts
// The owner's antislop proxy (`llm/samplers/tests/test_antislop.py`) as a reference oracle for the matcher: each case
// below ports one of its matcher cases through the kit's door, restated in this matcher's terms where they differ
// (a cut lands at the phrase, moved back over the whitespace before it, never at a token start; every letter or digit end
// of a phrase needs a word boundary, where the proxy asks it only of an entry marked so). The proxy's cases about the
// network loop run through the composed root in `tests/inference/backends/openai-compat/native-phrase-ban.int.test.ts`.
import type { PhraseBanEntry } from "@orb/kit/phrase-ban";
import { createPhraseBan, normalizePhrase } from "@orb/kit/phrase-ban";
import { expect, test } from "@orb/testkit/node";

const LIMITS = { maxCuts: 64, maxCutsPerPosition: 8 };

// Every match in a finished text, as the proxy's `_all` lists them: each one kept in turn so the next is found.
function allMatches(phrases: readonly string[], text: string, done = true): readonly (readonly [number, string])[] {
  const ban = createPhraseBan(
    phrases.map((phrase) => ({ phrase, soft: false })),
    { maxCuts: 0, maxCutsPerPosition: 0 },
  );
  return ban.check(text, done, 0).kept.map(({ match }) => [match.start, normalizePhrase(match.entry.phrase)] as const);
}

test("case, curly quotes and whitespace runs fold, a fold that changes length maps back, and offsets are the caller's", () => {
  expect(allMatches(["couldn't help but"], "She COULDN’T  help\nbut smile")).toEqual([[4, "couldn't help but"]]);
  expect(allMatches(["strasse"], "Die Straße")).toEqual([[4, "strasse"]]);
});

test("a word end needs a boundary, which the end of unfinished text has not settled yet", () => {
  expect(allMatches(["gaze"], "a gazelle")).toEqual([]);
  expect(allMatches(["gaze"], "her gaze.")).toEqual([[4, "gaze"]]);
  expect(allMatches(["gaze"], "her gaze", false)).toEqual([]);
  expect(allMatches(["gaze"], "her gaze")).toEqual([[4, "gaze"]]);
  expect(allMatches(["gaze"], "stargaze ")).toEqual([]);
});

test("held text rewritten after a partial phrase is read as written, and the phrase is found where it does appear", () => {
  const ban = createPhraseBan([{ phrase: "shiver down", soft: false }], LIMITS);
  expect(ban.check("a shiver dow", false, 0).cut).toBeNull();
  expect(ban.check("a chill down", false, 0).cut).toBeNull();
  expect(ban.check("a chill down, a shiver down", true, 0).cut?.match.start).toBe(16);
});

test("a cut lands before the phrase, a phrase the reader already has is kept, and the position guard counts cuts", () => {
  const ministrations = createPhraseBan([{ phrase: "ministrations", soft: false }], LIMITS);
  expect(ministrations.check("Her ministrations", true, 0).cut).toMatchObject({ at: 3, match: { start: 4 } });
  const released = createPhraseBan([{ phrase: "ministrations", soft: false }], LIMITS).check("Her ministrations", true, 5);
  expect(released.cut).toBeNull();
  expect(released.kept.map(({ reason }) => reason)).toEqual(["released"]);
  const guarded = createPhraseBan([{ phrase: "x", soft: false }], { maxCuts: 64, maxCutsPerPosition: 2 });
  expect(guarded.check("x", true, 0).cut).not.toBeNull();
  expect(guarded.check("x", true, 0).cut).not.toBeNull();
  expect(guarded.check("x", true, 0).kept.map(({ reason }) => reason)).toEqual(["position-cap"]);
  // A phrase that opens with a curly quote is found where the quote is, inside the word before it.
  expect(createPhraseBan([{ phrase: "’re waving", soft: false }], LIMITS).check("you’re waving", true, 0).cut?.match.start).toBe(3);
});

test("a weighted entry is pushed down once at its position, then kept when the model writes it again", () => {
  const delve: PhraseBanEntry = { phrase: "delve", soft: true };
  const ban = createPhraseBan([delve], LIMITS);
  expect(ban.check("We delve", true, 0).cut).toMatchObject({ at: 2, match: { entry: delve } });
  const again = ban.check("We delve", true, 0);
  expect(again.cut).toBeNull();
  expect(again.kept.map(({ reason }) => reason)).toEqual(["soft-once"]);
});
