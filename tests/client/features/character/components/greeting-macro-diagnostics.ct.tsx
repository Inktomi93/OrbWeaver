// @subject packages/client/src/features/character/components/character-greeting-preview.tsx
// A greeting opened for editing lists what the macro engine flags in its text under the field, the same list every macro field
// shows: the macro as typed and its severity. Fixing the text removes the entry.

import { routeAuthConfig, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { GREETING_EDIT_NAME, greetingOrdinalLabel } from "#client/features/character/lib/greeting-copy.ts";
import { MACRO_DIAGNOSTIC_SLOT, MACRO_SEVERITY_WORDS } from "#client/lib/macro-diagnostic-names.ts";
import type { CharacterExampleLifetimeStory } from "./_example-lifetime-stories.tsx";

const STORY = "tests/client/features/character/components/_example-lifetime-stories/CharacterExampleLifetimeStory";
const UNKNOWN = "{{nosuchmacro}}";

test("a greeting being edited lists its unknown macro with its place, and fixing the text clears the entry", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const character = (await caller.character.list({ limit: 1 })).items[0];
  if (character === undefined) {
    throw new Error("The corpus has no character");
  }
  await caller.character.update({ characterId: character.id, input: { greetings: [{ text: `Hello ${UNKNOWN}` }] } });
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
  await mount<typeof CharacterExampleLifetimeStory>(STORY, { characterId: character.id });
  const greeting = page.locator('[data-slot="character-greeting"]');
  await greeting.getByRole("button", { name: GREETING_EDIT_NAME, exact: true }).click();
  const field = greeting.getByRole("textbox", { name: greetingOrdinalLabel(1), exact: true });
  const entries = greeting.locator(`[data-slot="${MACRO_DIAGNOSTIC_SLOT}"]`);

  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText(UNKNOWN);
  await expect(entries).toContainText(MACRO_SEVERITY_WORDS.warning);

  await field.fill("Hello {{char}}");
  await expect(entries).toHaveCount(0);
});
