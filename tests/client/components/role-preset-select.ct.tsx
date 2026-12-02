// @subject packages/client/src/components/role-preset-select.tsx
// The shared role-preset picker owns the three-state choice (`null` defaults, Same as chat, a named preset) and
// its one narrowing: a preset the list no longer offers (deleted or foreign) reads as the role's own defaults.
// This tier mounts the composite alone with a fake choice and fake presets — no feature surface — and observes
// both what the trigger names and the exact stored shape a pick hands its caller.
// Red: dropping the fallback leaves the deleted preset's id in the trigger; dropping the narrowing sends a
// different shape than the surface stores.
import type { RolePresetChoice } from "@orb/contracts/settings";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createSeededIds } from "@orb/testkit/iso";
import type { Page } from "@playwright/test";
import { ROLE_PRESET_PICKER_STORY } from "./_role-preset-select-labels.ts";
import type { RolePresetPickerStory } from "./_role-preset-select-stories.tsx";

const STORY = "tests/client/components/_role-preset-select-stories/RolePresetPickerStory";
const PICKER = ROLE_PRESET_PICKER_STORY.label;
const DEFAULTS = ROLE_PRESET_PICKER_STORY.defaults.label;
const SAME_AS_CHAT = ROLE_PRESET_PICKER_STORY.sameAsChat.label;
const NAMED = ROLE_PRESET_PICKER_STORY.named;
const DELETED = ROLE_PRESET_PICKER_STORY.deleted;

const ids = createSeededIds();
const live = ids.typeId(ID_PREFIX.preset);
const gone = ids.typeId(ID_PREFIX.preset);
const presets = [{ id: live, name: NAMED }] as const;

const picker = (page: Page): ReturnType<Page["getByRole"]> => page.getByRole("combobox", { name: PICKER, exact: true });

/** Pick `option` from the picker: the list is scoped to its own trigger's name, and the pick waits for the list to
 *  close, so a closed popup still in its exit cannot answer the next pick. */
async function pick(page: Page, option: string): Promise<void> {
  const list = page.getByRole("listbox", { name: PICKER, exact: true });
  await picker(page).click();
  await expect(list).toBeVisible();
  await list.getByRole("option", { name: option, exact: true }).click();
  await expect(list).toHaveCount(0);
}

test("the picker names the stored arm and falls back to the role's defaults for a preset the list no longer offers", async ({ mount, page }) => {
  // Every arm names its own choice and never another's: the deleted preset's id survives in the stored choice but
  // must not reach the trigger.
  const cases: readonly { readonly name: string; readonly choice: RolePresetChoice | null; readonly text: string; readonly absent: string }[] = [
    { name: "no choice", choice: null, text: DEFAULTS, absent: NAMED },
    { name: "Same as chat", choice: { kind: "same-as-chat" }, text: SAME_AS_CHAT, absent: DEFAULTS },
    { name: "a listed preset", choice: { kind: "preset", presetId: live }, text: NAMED, absent: SAME_AS_CHAT },
    { name: "a deleted preset", choice: { kind: "preset", presetId: gone }, text: DEFAULTS, absent: DELETED },
  ];

  for (const arm of cases) {
    const mounted = await mount<typeof RolePresetPickerStory>(STORY, { initialChoice: arm.choice, presets });
    const trigger = picker(page);
    await expect(trigger, arm.name).toContainText(arm.text);
    await expect(trigger, arm.name).not.toContainText(arm.absent);
    await mounted.unmount();
  }
});

test("each pick hands the surface the stored shape, and a deleted preset's fallback is a live choice", async ({ mount, page }) => {
  const mounted = await mount<typeof RolePresetPickerStory>(STORY, { initialChoice: { kind: "preset", presetId: gone }, presets });
  const trigger = picker(page);
  const chosen = page.getByTestId(ROLE_PRESET_PICKER_STORY.chosenSlot);

  // The stored choice names a preset no longer on the list, so the picker says the role's own defaults.
  await expect(trigger).toContainText(DEFAULTS);
  await expect(trigger).not.toContainText(DELETED);

  // The fallback is a live state, not a dead end: a pick from it lands as the arm the surface stores.
  await pick(page, SAME_AS_CHAT);
  await expect(trigger).toContainText(SAME_AS_CHAT);
  await expect(chosen).toHaveText(JSON.stringify({ kind: "same-as-chat" } satisfies RolePresetChoice));

  await pick(page, DEFAULTS);
  await expect(trigger).toContainText(DEFAULTS);
  await expect(chosen).toHaveText("null");

  await pick(page, NAMED);
  await expect(trigger).toContainText(NAMED);
  await expect(chosen).toHaveText(JSON.stringify({ kind: "preset", presetId: live } satisfies RolePresetChoice));

  await mounted.unmount();
});
