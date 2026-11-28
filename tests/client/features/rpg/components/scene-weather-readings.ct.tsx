// @subject packages/client/src/features/rpg/components/rpg-scene-tab.tsx
// The Scene tab's weather readings, on the real tab over a real corpus game seeded through the product's verbs. A host
// sees the stated temperature and visibility, edits each in place and clears the temperature, and the write lands on the
// stored sky without disturbing its type; with no weather set the tab offers neither reading. Production entry: the
// mounted `RpgContextTabStory` (the tab and its `rpg.editSnapshot` mutation), read back through `rpg.getTrackerView`.
// Layer: CT, because the subject is the rendered field and its edit gesture. Red: a strip that has no reading fields,
// so the rest buttons never exist.

import type { ChatId } from "@orb/kit/ids";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness, seedRpgGame } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { RPG_AMBIENT_TEMPERATURE_LABEL, RPG_AMBIENT_VISIBILITY_LABEL } from "#client/features/rpg/lib/rpg-names.ts";
import { trackerValueName, trackerValueRestName } from "#client/features/rpg/lib/tracker-names.ts";
import type { RpgContextTabStory } from "./_own-key-panels-stories.tsx";

const TAB_STORY = "tests/client/features/rpg/components/_own-key-panels-stories/RpgContextTabStory";
const SKY = { type: "rain", label: "", temperatureC: 12, visibility: "mist" } as const;

type Root = Awaited<ReturnType<typeof createCorpusHarness>>;

/** A lite game whose sky is written through the hand-edit verb (`weather` is left unwritten when `sky` is null), with
 *  the reads and the edit the tab makes served to `page`. `weatherOf` reads the stored sky back through the product. */
async function seedGame(root: Root, page: Page, sky: typeof SKY | null): Promise<{ readonly chatId: ChatId; readonly weatherOf: () => Promise<unknown> }> {
  const caller = await root.internalCallerFor(root.ownerId);
  const chatId = (await caller.chat.startChat({ characterIds: [], opening: "none" })).chat.id;
  await seedRpgGame(root, { principal: await root.principalFor(root.ownerId), chatId, mode: "lite", ruleset: "d20" });
  expect(await caller.rpg.editSnapshot({ chatId, patch: { location: "The ford", ...(sky === null ? {} : { weather: sky }) } })).toEqual({ ok: true });
  await routeTrpc(
    page,
    serveCorpusProcedures(caller, [
      "sessions.me",
      "settings.getUserSettings",
      "chat.getChat",
      "chat.listMessages",
      "rpg.getGame",
      "rpg.getTrackerView",
      "rpg.revealHidden",
      "rpg.editSnapshot",
    ]),
  );
  return { chatId, weatherOf: async (): Promise<unknown> => (await caller.rpg.getTrackerView({ chatId })).ambient?.weather };
}

const temperatureField = trackerValueName(RPG_AMBIENT_TEMPERATURE_LABEL);
const visibilityField = trackerValueName(RPG_AMBIENT_VISIBILITY_LABEL);

test("a host edits the temperature and the visibility in place, and each write leaves the sky's type alone", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const { chatId, weatherOf } = await seedGame(root, page, SKY);
  await mount<typeof RpgContextTabStory>(TAB_STORY, { chatId, tab: "rpg.scene" });
  const strip = page.locator('[data-slot="ambient-strip"]');

  const shownTemperature = strip.getByRole("button", { name: trackerValueRestName(temperatureField, String(SKY.temperatureC)), exact: true });
  await expect(shownTemperature).toBeVisible();
  await expect(strip.getByRole("button", { name: trackerValueRestName(visibilityField, SKY.visibility), exact: true })).toBeVisible();

  await shownTemperature.click();
  await strip.getByRole("textbox", { name: temperatureField, exact: true }).fill("-4");
  await page.keyboard.press("Enter");
  await expect(strip.getByRole("button", { name: trackerValueRestName(temperatureField, "-4"), exact: true })).toBeVisible();
  expect(await weatherOf()).toEqual({ ...SKY, temperatureC: -4 });

  await strip.getByRole("button", { name: trackerValueRestName(visibilityField, SKY.visibility), exact: true }).click();
  await strip.getByRole("textbox", { name: visibilityField, exact: true }).fill("thick fog");
  await page.keyboard.press("Enter");
  await expect(strip.getByRole("button", { name: trackerValueRestName(visibilityField, "thick fog"), exact: true })).toBeVisible();
  expect(await weatherOf()).toEqual({ ...SKY, temperatureC: -4, visibility: "thick fog" });

  // A blank box clears the temperature to unknown; the type and the visibility stay.
  await strip.getByRole("button", { name: trackerValueRestName(temperatureField, "-4"), exact: true }).click();
  await strip.getByRole("textbox", { name: temperatureField, exact: true }).fill("");
  await page.keyboard.press("Enter");
  await expect.poll(weatherOf).toEqual({ ...SKY, temperatureC: null, visibility: "thick fog" });
});

test("a temperature that is not a number writes nothing", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const { chatId, weatherOf } = await seedGame(root, page, SKY);
  await mount<typeof RpgContextTabStory>(TAB_STORY, { chatId, tab: "rpg.scene" });
  const strip = page.locator('[data-slot="ambient-strip"]');

  await strip.getByRole("button", { name: trackerValueRestName(temperatureField, String(SKY.temperatureC)), exact: true }).click();
  await strip.getByRole("textbox", { name: temperatureField, exact: true }).fill("warm");
  await page.keyboard.press("Enter");
  await expect(strip.getByRole("button", { name: trackerValueRestName(temperatureField, String(SKY.temperatureC)), exact: true })).toBeVisible();
  expect(await weatherOf()).toEqual(SKY);
});

test("a scene with no weather offers neither reading", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const { chatId } = await seedGame(root, page, null);
  await mount<typeof RpgContextTabStory>(TAB_STORY, { chatId, tab: "rpg.scene" });
  const strip = page.locator('[data-slot="ambient-strip"]');

  await expect(strip.getByRole("button").first()).toBeVisible();
  await expect(strip.getByRole("button", { name: temperatureField, exact: false })).toHaveCount(0);
  await expect(strip.getByRole("button", { name: visibilityField, exact: false })).toHaveCount(0);
});
