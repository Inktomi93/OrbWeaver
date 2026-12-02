// @subject packages/client/src/components/role-preset-select.tsx
// One role-preset picker, two role surfaces: the familiar's Preset (`buddy.preset`) and the Utility preset
// (`seeds.summarizePreset`). Both store the same `RolePresetChoice | null` and both used to carry their own copy of
// the narrowing, so a case drives each surface through the shared composite and reads the stored choice back through
// the user's own caller: the same pick writes the same stored value from either, and a preset that has been deleted
// falls back to that surface's own defaults arm. Layer: Playwright CT over a corpus root.
// Red: dropping the shared fallback leaves a deleted preset's id in the trigger; dropping either surface's wiring
// leaves its stored field untouched.
import { configSettingLabel, configSubcategory } from "@orb/client/state";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { createShellAmbientReads, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { CorpusPlayback } from "@orb/testkit/iso";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import type { RolePresetSurfacesStory } from "./_role-preset-select-stories.tsx";

const STORY = "tests/client/components/_role-preset-select-stories/RolePresetSurfacesStory";
// The familiar's picker is named by the same catalog leaf the Den's surface reads, never a copied string.
const FAMILIAR_PRESET = configSettingLabel(configSubcategory(CONFIG_CATALOG.buddy, "model"), "preset");
const UTILITY_PRESET = "Utility preset";
const LOOP_DEFAULTS = "Loop defaults";
const TASK_DEFAULTS = "Task defaults";
const SAME_AS_CHAT = "Same as chat";
const NAMED = "Terse";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

async function serveSurfaces(page: Page, corpus: CorpusPlayback, root: ServerTestHarness, caller: Caller): Promise<void> {
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, ["preset.list", "settings.getUserSettings", "settings.updateUserSettingsSection"]),
  });
}

/** Pick `option` from the named picker: the list is scoped to its own trigger's name, and the pick waits for the
 *  list to close, so a closed popup still in its exit cannot answer the next pick. */
async function pick(page: Page, pickerName: string, option: string): Promise<void> {
  const list = page.getByRole("listbox", { name: pickerName, exact: true });
  await page.getByRole("combobox", { name: pickerName, exact: true }).click();
  await expect(list).toBeVisible();
  await list.getByRole("option", { name: option, exact: true }).click();
  await expect(list).toHaveCount(0);
}

test("the shared picker stores the same choice from either role surface", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const named = await caller.preset.create({ name: NAMED, kind: "chat" });
  await serveSurfaces(page, corpus, root, caller);
  await mount<typeof RolePresetSurfacesStory>(STORY, {});

  const stored = async (): Promise<{ readonly buddy: unknown; readonly utility: unknown }> => {
    const settings = await caller.settings.getUserSettings();
    return { buddy: settings.config.buddy.preset, utility: settings.config.seeds.summarizePreset };
  };

  // The active chat preset stores the same `{ kind: "same-as-chat" }` from either surface.
  await pick(page, FAMILIAR_PRESET, SAME_AS_CHAT);
  await expect.poll(async () => (await stored()).buddy).toEqual({ kind: "same-as-chat" });
  await pick(page, UTILITY_PRESET, SAME_AS_CHAT);
  await expect.poll(async () => (await stored()).utility).toEqual({ kind: "same-as-chat" });

  // A named preset stores the same `{ kind: "preset", presetId }` from either surface.
  await pick(page, FAMILIAR_PRESET, NAMED);
  await expect.poll(async () => (await stored()).buddy).toEqual({ kind: "preset", presetId: named.id });
  await pick(page, UTILITY_PRESET, NAMED);
  await expect.poll(async () => (await stored()).utility).toEqual({ kind: "preset", presetId: named.id });

  // Each surface's own defaults arm stores `null`, the role's read-through to its defaults.
  await pick(page, FAMILIAR_PRESET, LOOP_DEFAULTS);
  await expect.poll(async () => (await stored()).buddy).toBeNull();
  await pick(page, UTILITY_PRESET, TASK_DEFAULTS);
  await expect.poll(async () => (await stored()).utility).toBeNull();
});

test("a deleted preset reads as each surface's own defaults, and a pick from there stores", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const doomed = await caller.preset.create({ name: "Gone", kind: "chat" });
  const live = await caller.preset.create({ name: "Still here", kind: "chat" });
  const deleted = { kind: "preset", presetId: doomed.id } as const;
  await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { preset: deleted } });
  await caller.settings.updateUserSettingsSection({ section: "seeds", patch: { summarizePreset: deleted } });
  await caller.preset.remove({ id: doomed.id, scriptIds: [] });
  await serveSurfaces(page, corpus, root, caller);
  await mount<typeof RolePresetSurfacesStory>(STORY, {});

  // Both stored choices name a preset no longer on the list, so each surface says its own defaults arm, not the id.
  const familiar = page.getByRole("combobox", { name: FAMILIAR_PRESET, exact: true });
  const utility = page.getByRole("combobox", { name: UTILITY_PRESET, exact: true });
  await expect(familiar).toContainText(LOOP_DEFAULTS);
  await expect(familiar).not.toContainText(doomed.name);
  await expect(utility).toContainText(TASK_DEFAULTS);
  await expect(utility).not.toContainText(doomed.name);

  // The fallback is a live state, not a dead end: a pick from it stores the new choice.
  await pick(page, UTILITY_PRESET, live.name);
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.seeds.summarizePreset).toEqual({ kind: "preset", presetId: live.id });
  // The familiar's deleted choice is untouched by the other surface's write, and still reads its own defaults.
  await expect(familiar).toContainText(LOOP_DEFAULTS);
});
