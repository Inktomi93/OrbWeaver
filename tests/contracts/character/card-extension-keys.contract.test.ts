// The card wire types the extension keys the export writes, so the card an export builds is validated on them and a key
// spelled wrong refuses the card instead of leaving the file. Every other extension key stays a vendor's, kept whole.
// @subject packages/contracts/src/character/index.ts

import { CHARA_CARD_V3_SPEC, characterCardV3Schema } from "@orb/contracts/character";
import { expect, test } from "@orb/testkit/node";

const VENDOR_KEY = "vendor_note";

// SillyTavern wire text is snake_case by spec, so the card is built from raw keys.
function cardWith(extensions: Record<string, unknown>): unknown {
  return {
    spec: CHARA_CARD_V3_SPEC,
    ["spec_version"]: "3.0",
    data: {
      name: "Lantern Keeper",
      description: "",
      personality: "",
      scenario: "",
      ["first_mes"]: "",
      ["mes_example"]: "",
      ["system_prompt"]: "",
      ["post_history_instructions"]: "",
      creator: "",
      ["creator_notes"]: "",
      ["character_version"]: "",
      ["alternate_greetings"]: [],
      tags: [],
      extensions,
    },
  };
}

const WELL_FORMED = {
  ["depth_prompt"]: { prompt: "Mind the tide.", depth: 4, role: "system" },
  fav: true,
  ["regex_scripts"]: [],
  [VENDOR_KEY]: { kept: true },
};

test("a card whose extension keys are spelled right parses and keeps the vendor key whole", () => {
  const parsed = characterCardV3Schema.parse(cardWith(WELL_FORMED));

  expect(parsed.data.extensions).toEqual(WELL_FORMED);
});

test("a Character's Note that names only its text parses, as a SillyTavern card writes it", () => {
  expect(characterCardV3Schema.safeParse(cardWith({ ["depth_prompt"]: { prompt: "Mind the tide." } })).success).toBe(true);
});

test.each([
  { key: "depth_prompt", value: "Mind the tide." },
  { key: "fav", value: "yes" },
  { key: "regex_scripts", value: { script: 1 } },
])("a card whose $key is spelled wrong is refused, and the same card with it spelled right is not", ({ key, value }) => {
  expect(characterCardV3Schema.safeParse(cardWith({ ...WELL_FORMED, [key]: value })).success).toBe(false);

  expect(characterCardV3Schema.safeParse(cardWith(WELL_FORMED)).success).toBe(true);
});
