// A suggestions-only Combobox: typed text never commits on Enter or comma, a highlighted suggestion does, and a chip whose
// value needs attention carries its tone and a visible description in its own text, never colour alone.

import { computedStyle } from "@orb/testkit/browser/spec";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { SuggestionsOnlyStory } from "./_suggestions-only-stories.tsx";
import { HELD, MISSING, MISSING_NOTE } from "./suggestions-only-cases.ts";

const STORY = "tests/ui/primitives/combobox/_suggestions-only-stories/SuggestionsOnlyStory";

test("typed text does not commit, and a highlighted suggestion does", async ({ mount, page }) => {
  await mount<typeof SuggestionsOnlyStory>(STORY);
  const input = page.locator('[data-slot="combobox-input"]');
  const committed = page.getByRole("status", { name: "Committed chips" });

  await input.fill("Typo, Never");
  await input.press("Enter");
  await expect(committed).toHaveText(`${HELD}|${MISSING}`);
  await expect(page.locator('[data-slot="combobox-chip"]')).toHaveCount(2);

  // Positive control: the same field commits a suggestion the keyboard highlights.
  await input.fill("Nev");
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(committed).toHaveText(`${HELD}|${MISSING}|Never`);
});

test("a chip that needs attention says so in its text and takes its tone; a plain chip takes neither", async ({ mount, page }) => {
  await mount<typeof SuggestionsOnlyStory>(STORY);
  const chips = page.locator('[data-slot="combobox-chip"]');
  const missing = chips.filter({ hasText: MISSING });
  const held = chips.filter({ hasText: HELD });

  await expect(missing.locator('[data-slot="combobox-chip-description"]')).toHaveText(MISSING_NOTE);
  await expect(missing).toHaveAttribute("data-tone", "destructive");
  await expect(held.locator('[data-slot="combobox-chip-description"]')).toHaveCount(0);
  await expect(held).not.toHaveAttribute("data-tone");
  expect(await computedStyle(missing, "background-color")).not.toBe(await computedStyle(held, "background-color"));
});
