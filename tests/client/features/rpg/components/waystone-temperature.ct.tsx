// @subject packages/client/src/features/rpg/components/rpg-takeover-header.tsx
// The Waystone band's text names the stated temperature beside the sky. Production entry: the mounted `RpgRoomStory`
// (the real header band), read from a corpus game whose sky is written through the hand-edit verb. Layer: CT, because
// the subject is the rendered band text. Red: a band that prints the sky and leaves the temperature out.
import { contextToggleLabel } from "@orb/client/lib";
import { rpgWeatherTemperatureText } from "@orb/contracts/rpg";
import { DEFAULT_APPEARANCE_SETTINGS, DEFAULT_USER_SETTINGS } from "@orb/contracts/settings";
import { seedShellState } from "@orb/testkit/browser/spec";
import { createShellAmbientReads, ROOM_PROCEDURES, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness, seedRpgGame } from "@orb/testkit/node/composed";
import type { RpgRoomStory } from "./_own-key-panels-stories.tsx";

const STORY = "tests/client/features/rpg/components/_own-key-panels-stories/RpgRoomStory";
const SKY = { type: "rain", label: "Steady rain", temperatureC: 7 } as const;

test.use({ viewport: { width: 1280, height: 800 } });

test("the band text names the stated temperature beside the sky", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.settings.updateUserSettingsSection({ section: "appearance", patch: DEFAULT_APPEARANCE_SETTINGS });
  await caller.settings.updateUserSettingsSection({ section: "theme", patch: DEFAULT_USER_SETTINGS.theme });
  const chatId = (await caller.chat.startChat({ characterIds: [], opening: "none" })).chat.id;
  await seedRpgGame(root, { principal: await root.principalFor(root.ownerId), chatId, mode: "lite", ruleset: "d20" });
  expect(await caller.rpg.editSnapshot({ chatId, patch: { location: "The observatory", clock: { day: 4, hour: 12, minute: 30 }, weather: SKY } })).toEqual({
    ok: true,
  });
  await seedShellState(page, { activeSection: "chats", panelOverrides: { chats: { list: "collapsed" } } });
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, [
      ...SECTION_PROCEDURES,
      ...ROOM_PROCEDURES,
      "rpg.getGame",
      "rpg.getTrackerView",
      "rpg.revealHidden",
      "rpg.listTurnToolCalls",
    ]),
  });
  await mount<typeof RpgRoomStory>(STORY, { chatId });
  await page.getByRole("button", { name: contextToggleLabel(true), exact: true }).click();

  const state = page.locator('[data-slot="rpg-takeover-header"] [data-slot="rpg-band-when-state"]');
  await expect(state).toContainText(SKY.label);
  await expect(state).toContainText(rpgWeatherTemperatureText(SKY.temperatureC));
});
