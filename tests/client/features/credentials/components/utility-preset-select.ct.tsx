// @subject packages/client/src/features/credentials/components/utility-preset-select.tsx
// The Utility role's preset through the real Model roles section: the shared picker stores `seeds.summarizePreset`
// as the same three-state choice a chat role stores, including a preset the list no longer offers falling back to
// this surface's own Task defaults. The role's picker is the shared composite; this suite proves the surface's
// wiring and the exact stored value the user's caller reads back.
// Red: unwiring the surface leaves the stored field untouched; dropping the shared fallback leaves a deleted
// preset's id in the trigger.
import { createShellAmbientReads, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { CorpusPlayback } from "@orb/testkit/iso";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import {
  UTILITY_PRESET_DEFAULTS_LABEL,
  UTILITY_PRESET_LABEL,
  UTILITY_PRESET_SAME_AS_CHAT_LABEL,
} from "#client/features/credentials/components/utility-preset-select.tsx";
import type { UtilityPresetStory } from "./_utility-preset-stories.tsx";

const STORY = "tests/client/features/credentials/components/_utility-preset-stories/UtilityPresetStory";
// The picker's visible label is drawn as a sibling and names the field through `aria-label`, so the test reads the
// production string it passes; the Utility row owns this copy.
const UTILITY_PRESET = UTILITY_PRESET_LABEL;
const TASK_DEFAULTS = UTILITY_PRESET_DEFAULTS_LABEL;
const SAME_AS_CHAT = UTILITY_PRESET_SAME_AS_CHAT_LABEL;
const NAMED = "Terse";
const DELETED = "Gone";
const READS = [
  "sessions.me",
  "search.spaceStatus",
  "workloads.list",
  "connection.list",
  "connection.listBindings",
  "connection.providersAvailable",
  "preset.list",
  "settings.getUserSettings",
  "settings.updateUserSettingsSection",
] as const;

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

async function serveRoles(page: Page, corpus: CorpusPlayback, root: ServerTestHarness, caller: Caller): Promise<void> {
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    // The shell reads a captured settings document; this surface must read and write the live account's choice.
    ...serveCorpusProcedures(caller, READS),
  });
}

/** Pick `option` from the Utility preset picker: the list is scoped to its own trigger's name, and the pick waits
 *  for the list to close, so a closed popup still in its exit cannot answer the next pick. */
async function pick(page: Page, option: string): Promise<void> {
  const list = page.getByRole("listbox", { name: UTILITY_PRESET, exact: true });
  await page.getByRole("combobox", { name: UTILITY_PRESET, exact: true }).click();
  await expect(list).toBeVisible();
  await list.getByRole("option", { name: option, exact: true }).click();
  await expect(list).toHaveCount(0);
}

const trigger = (page: Page): ReturnType<Page["getByRole"]> => page.getByRole("combobox", { name: UTILITY_PRESET, exact: true });

test.use({ viewport: { width: 1280, height: 900 } });

test("the Utility preset stores Same as chat, a named preset, then task defaults", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const named = await caller.preset.create({ name: NAMED, kind: "chat" });
  await serveRoles(page, corpus, root, caller);
  await mount<typeof UtilityPresetStory>(STORY, {});

  const stored = async (): Promise<unknown> => (await caller.settings.getUserSettings()).config.seeds.summarizePreset;

  // Each pick lands as the same stored shape a chat role writes: the active preset, this preset, then the task defaults.
  await pick(page, SAME_AS_CHAT);
  await expect.poll(stored).toEqual({ kind: "same-as-chat" });
  await pick(page, named.name);
  await expect.poll(stored).toEqual({ kind: "preset", presetId: named.id });
  await pick(page, TASK_DEFAULTS);
  await expect.poll(stored).toBeNull();
});

test("a deleted preset reads as this surface's task defaults, and a pick from there stores", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const doomed = await caller.preset.create({ name: DELETED, kind: "chat" });
  const live = await caller.preset.create({ name: "Still here", kind: "chat" });
  await caller.settings.updateUserSettingsSection({ section: "seeds", patch: { summarizePreset: { kind: "preset", presetId: doomed.id } } });
  await caller.preset.remove({ id: doomed.id, scriptIds: [] });
  await serveRoles(page, corpus, root, caller);
  await mount<typeof UtilityPresetStory>(STORY, {});

  // The stored choice names a preset no longer on the list, so the Utility surface says its own defaults arm.
  await expect(trigger(page)).toContainText(TASK_DEFAULTS);
  await expect(trigger(page)).not.toContainText(DELETED);

  // The fallback is a live state: a pick from it stores the new choice.
  await pick(page, live.name);
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.seeds.summarizePreset).toEqual({ kind: "preset", presetId: live.id });
});
