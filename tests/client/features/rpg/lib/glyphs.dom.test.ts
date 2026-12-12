// A glyph lookup over a model-authored name reads only the table's own keys: an item, tracker or condition named like
// an inherited object member (`constructor`) gets the designed fallback glyph, never a function off `Object.prototype`.
// @subject packages/client/src/features/rpg/lib/glyphs.ts

import { expect, test } from "@orb/testkit/node";
import { Activity, Flame, FlaskConical } from "@orb/ui/icons";
import { ITEM_ICON_CHOICES, resolveConditionGlyph, resolveItemIcon, resolveTrackerIcon } from "#client/features/rpg/lib/glyphs.ts";

// A stored icon name is read as written. A name or type is lowercased and split into tokens first, so only
// `constructor` survives that pass as an inherited member's name.
const STORED_ICON_NAMES = ["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"];
const INHERITED_TOKEN = "constructor";

test.for(STORED_ICON_NAMES)("a stored icon named %s is no picked glyph: the item falls back to its keywords and a tracker to none", (name) => {
  expect(resolveItemIcon(name, "rope", "tool")).toBe(ITEM_ICON_CHOICES.rope);
  expect(resolveTrackerIcon(name)).toBeUndefined();
});

test("an item whose name is an inherited member resolves by its type, and one whose type is falls back to the pack glyph", () => {
  expect(resolveItemIcon(undefined, INHERITED_TOKEN, "weapon")).toBe(ITEM_ICON_CHOICES.sword);
  expect(resolveItemIcon(undefined, "mystery", INHERITED_TOKEN)).toBe(ITEM_ICON_CHOICES.pack);
});

test("a condition whose name is an inherited member gets the fallback glyph, and never outranks a real keyword beside it", () => {
  expect(resolveConditionGlyph(INHERITED_TOKEN)).toBe(Activity);
  // The inherited token is the longest, so a lookup that matched it would win the most-specific rule.
  expect(resolveConditionGlyph(`${INHERITED_TOKEN} poisoned`)).toBe(FlaskConical);
});

test("the keyword lookup still resolves the table's own keys", () => {
  expect(resolveConditionGlyph("burning")).toBe(Flame);
  expect(resolveItemIcon(undefined, "a coiled rope", "tool")).toBe(ITEM_ICON_CHOICES.rope);
});
