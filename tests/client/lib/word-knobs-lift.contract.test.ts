// @subject packages/contracts/src/preset/index.ts
// The v9 → v10 lift (D358): a stored preset's banned phrases and word bias move into its inline extras, a banned phrase
// at the ban end of the scale and a bias entry at its own value, so a preset keeps every phrase it held and states none
// of them in the retired knobs. The write door refuses the retired knobs, so only the lift can carry them forward.

import { WORD_EXTRAS_MAX } from "@orb/client/lib";
import { DEFAULT_PROMPT_CONFIG, PROMPT_CONFIG_SCHEMA_VERSION, parsePromptConfig, promptConfigWriteSchema } from "@orb/contracts/preset";
import { WORD_EFFECT_BAN, WORD_EFFECT_MAX } from "@orb/contracts/word-lists";
import { expect, test } from "@orb/testkit/node";

const V9 = 9;

function storedAtV9(params: Record<string, unknown>): unknown {
  return { ...DEFAULT_PROMPT_CONFIG, schemaVersion: V9, params };
}

test("banned phrases become ban extras and bias entries keep their value, trimmed, with a phrase in both staying a ban", () => {
  const config = parsePromptConfig(
    storedAtV9({
      temperature: 0.8,
      bannedStrings: ["  shivers ", "Ministrations"],
      logitBias: { ministrations: -20, hello: 5, "1234": -3 },
    }),
  );
  expect(config.schemaVersion).toBe(PROMPT_CONFIG_SCHEMA_VERSION);
  expect(config.params).toStrictEqual({
    temperature: 0.8,
    // In the stored object's own key order, where an integer key comes first.
    wordExtras: [
      // A token-id key rides on as written; the expansion sends it back as an id bias.
      { phrase: "1234", effect: -3 },
      { phrase: "Ministrations", effect: WORD_EFFECT_BAN },
      { phrase: "hello", effect: 5 },
      { phrase: "shivers", effect: WORD_EFFECT_BAN },
    ],
  });
});

test("a bias past the scale is held at its end and a fraction is rounded, and an unusable entry is not carried", () => {
  const config = parsePromptConfig(storedAtV9({ logitBias: { up: 250, down: -250, half: 2.6, nan: "x", "   ": 4 }, bannedStrings: ["", 7] }));
  expect(config.params).toStrictEqual({
    wordExtras: [
      { phrase: "up", effect: WORD_EFFECT_MAX },
      { phrase: "down", effect: WORD_EFFECT_BAN },
      { phrase: "half", effect: 3 },
    ],
  });
});

test("a preset that held neither knob passes through unchanged", () => {
  const params = { temperature: 0.5, drySequenceBreakers: ["\n"] };
  expect(parsePromptConfig(storedAtV9(params)).params).toStrictEqual(params);
});

test("the write door refuses the retired knobs, and takes the extras and attached lists in their place", () => {
  const written = { ...DEFAULT_PROMPT_CONFIG, params: { bannedStrings: ["shivers"] } };
  expect(promptConfigWriteSchema.safeParse(written).success).toBe(false);
  const lifted = { ...DEFAULT_PROMPT_CONFIG, params: { wordLists: ["Slop"], wordExtras: [{ phrase: "shivers", effect: WORD_EFFECT_BAN }] } };
  expect(promptConfigWriteSchema.safeParse(lifted).success).toBe(true);
});

test("a stored bias past the editor's extras limit lifts whole: the retired knobs had no limit, so no phrase is lost", () => {
  const count = WORD_EXTRAS_MAX + 200;
  const logitBias = Object.fromEntries(Array.from({ length: count }, (_, index) => [`word${String(index)}`, -10]));
  const config = parsePromptConfig(storedAtV9({ logitBias }));
  expect(config.params.wordExtras).toHaveLength(count);
  expect(config.params.wordExtras?.at(-1)).toStrictEqual({ phrase: `word${String(count - 1)}`, effect: -10 });
});
