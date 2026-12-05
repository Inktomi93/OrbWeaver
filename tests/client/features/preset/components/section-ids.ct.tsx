// @subject packages/client/src/features/preset/lib/assembly-model.ts
// @subject packages/client/src/features/preset/components/prompt-assembly/section-drill-in.tsx
import { presetSummarySchema } from "@orb/contracts/preset";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createSeededIds, FIXTURE_ID_CURSOR } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import {
  PRESET_ADD_SECTION_LABEL,
  PRESET_EDITOR_VIEW_LABELS,
  PRESET_LITERAL_TEXT_LABEL,
  PRESET_SECTION_ACTIONS_NAME,
} from "#client/features/preset/lib/preset-names.ts";
import { AUTOSAVE_SAVED_TEXT } from "#client/forms/editor/autosave-status-names.ts";
import { ROW_DUPLICATE_NAME } from "#client/lib/row-menu-names.ts";
import type { PresetListLifetimeStory } from "./_list-lifetime-stories.tsx";

test("an added section and its duplicate take their ids from the runtime's source", async ({ corpus, mount, page }) => {
  const library = corpus.libraryRelations;
  if (library === undefined) {
    throw new Error("The committed corpus omitted the preset library");
  }
  await using root = await createCorpusHarness();
  const presetId = presetSummarySchema.shape.id.parse(library.reads.presetDetail.output.id);
  const trpc = await routeTrpc(
    page,
    serveCorpusProcedures(await root.internalCallerFor(root.ownerId), [
      "settings.getUserSettings",
      "sessions.me",
      "preset.get",
      "plugin.listMacros",
      "preset.list",
      "preset.resolveEffective",
      "connection.resolveChatCapability",
      "connection.providersAvailable",
      "connection.list",
      "preset.update",
    ]),
  );
  await mount<typeof PresetListLifetimeStory>("tests/client/features/preset/components/_list-lifetime-stories/PresetListLifetimeStory", {
    presetId,
  });
  await expect(page.getByText(AUTOSAVE_SAVED_TEXT, { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.prompt, exact: true }).click();
  await page.getByRole("button", { name: PRESET_ADD_SECTION_LABEL, exact: true }).click();
  await page.getByRole("menuitem", { name: PRESET_LITERAL_TEXT_LABEL, exact: true }).click();
  await page.getByRole("button", { name: PRESET_SECTION_ACTIONS_NAME, exact: true }).click();
  await page.getByRole("menuitem", { name: ROW_DUPLICATE_NAME, exact: true }).click();

  const seeded = createSeededIds(FIXTURE_ID_CURSOR);
  const [added, duplicate] = [seeded.uuid(), seeded.uuid()];
  await expect
    .poll(() =>
      trpc
        .lastInput("preset.update")
        ?.config?.sections.map((section) => section.id)
        .filter((id) => id === added || id === duplicate),
    )
    .toEqual([added, duplicate]);
});
