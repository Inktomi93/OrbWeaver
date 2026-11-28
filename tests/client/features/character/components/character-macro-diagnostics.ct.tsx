// @subject packages/client/src/forms/editor/bound-fields/macro-field.tsx
// A card field a turn renders lists what the macro engine flags in its own text under the field: one list item per flagged
// macro, leading with its severity as a word and naming its line when the text has several. An unknown macro and an `{{expr}}`
// that does not parse are listed, an error marks the field invalid, a macro the active preset defines is not unknown, and
// text with nothing to flag lists nothing.

import { characterDetailSchema } from "@orb/contracts/character";
import { userMacroSchema } from "@orb/contracts/preset";
import { routeAuthConfig, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makePromptConfig } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { CHARACTER_DESCRIPTION_FACET_NAME } from "#client/features/character/lib/character-names.ts";
import { CHARACTER_FACET_LABELS } from "#client/lib/character-facet-labels.ts";
import { MACRO_DIAGNOSTIC_SLOT, MACRO_SEVERITY_WORDS, macroLineWords } from "#client/lib/macro-diagnostic-names.ts";
import type { CharacterMacroCompletionStory } from "./_macro-completion-stories.tsx";

const PRESET_MACRO = "house_rule";
const UNKNOWN = "{{nosuchmacro}}";
const BAD_EXPR = "{{expr::1 +}}";
// A parse reason names the macro once, by name; the line number says which call in the text it is.
const BAD_EXPR_NAME = "{{expr}}";

test("the description field lists an unknown macro and an expression that does not parse, each with its position", async ({ corpus, mount, page }) => {
  const character = corpus.reads["character.list"][0]?.output.items[0];
  if (character === undefined) {
    throw new Error("Committed character library must include a card");
  }
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const preset = await caller.preset.create({
    name: "House preset",
    kind: "custom",
    config: makePromptConfig({ userMacros: [userMacroSchema.parse({ name: PRESET_MACRO, description: "A house rule.", body: "Be kind." })] }),
  });
  await caller.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
  await routeAuthConfig(page, corpus.auth.signedInConfig);
  await routeTrpc(
    page,
    serveCorpusProcedures(caller, [
      "sessions.me",
      "settings.getUserSettings",
      "character.get",
      "character.update",
      "preset.get",
      "plugin.listMacros",
      "chat.listChats",
      "regex.listForCharacter",
      "tag.listPendingSuggestions",
    ]),
  );
  await mount<typeof CharacterMacroCompletionStory>("tests/client/features/character/components/_macro-completion-stories/CharacterMacroCompletionStory", {
    characterId: characterDetailSchema.shape.id.parse(character.id),
  });
  await page.getByRole("button", { name: CHARACTER_FACET_LABELS.description }).click();
  const field = page.getByRole("textbox", { name: CHARACTER_DESCRIPTION_FACET_NAME, exact: true });
  const entries = page.locator(`[data-slot="${MACRO_DIAGNOSTIC_SLOT}"]`);

  await field.fill("Hello {{house_rule}} {{char}}");
  // The positive control below proves the list is wired: only after a flagged text does an entry appear.
  await expect(entries).toHaveCount(0);

  // A warning alone does not make the field invalid.
  await field.fill(`Hello ${UNKNOWN}`);
  await expect(entries).toHaveCount(1);
  await expect(field).not.toHaveAttribute("aria-invalid", "true");

  await field.fill(`Hello ${UNKNOWN}\nthen ${BAD_EXPR} and {{house_rule}}`);
  await expect(entries).toHaveCount(2);
  // Each flagged macro is its own list item, so a screen reader reads them apart.
  await expect(page.getByRole("listitem")).toHaveCount(2);
  await expect(entries.nth(0)).toContainText(UNKNOWN);
  await expect(entries.nth(0)).toContainText(MACRO_SEVERITY_WORDS.warning);
  await expect(entries.nth(0)).toContainText(macroLineWords(1));
  await expect(entries.nth(1)).toContainText(BAD_EXPR_NAME);
  await expect(entries.nth(1)).toContainText(MACRO_SEVERITY_WORDS.error);
  await expect(entries.nth(1)).toContainText(macroLineWords(2));
  await expect(entries.nth(1)).toHaveAttribute("data-severity", "error");
  // The reason is the user's own text and a plain reading of what is wrong with it, never the parser's wrapper or a column.
  await expect(entries.nth(1)).not.toContainText(/RPAREN|column/i);
  await expect(field).toHaveAttribute("aria-invalid", "true");
});
