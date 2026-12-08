// @subject packages/client/src/features/credentials/components/connection-editor-unavailable.tsx
// The connection page's way back to the Connections list is a finger target: under real coarse-pointer emulation on a
// phone it reaches the touch floor on both axes, measured as the extent a press lands on and not as the painted box.

import { sectionBackName } from "@orb/client/lib";
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { hitExtent, touchFloorPx } from "@orb/testkit/browser/spec";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { MEDIA_QUERIES } from "@orb/ui/tokens";
import { CONNECTIONS_GROUP_LABEL } from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionActionGroupsStory } from "./_connection-action-groups-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connection-action-groups-stories/ConnectionActionGroupsStory";
const SERVED = [
  "sessions.me",
  "settings.getUserSettings",
  "connection.list",
  "connection.listBindings",
  "credentials.list",
  "connection.providersAvailable",
  "connection.catalogModels",
  "connection.get",
  "connection.capabilities",
  "connection.resolveExplain",
  "connection.update",
  "connection.embedSpaceChangePreview",
] as const;
const LABEL = "Own back-link box";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("the back link to Connections reaches the touch floor on both axes under a coarse pointer", async ({ mount, page }) => {
  await using root = await createServerHarness({ secretBoxKey: Buffer.alloc(32, 17), startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-back-link-model",
    label: LABEL,
    declared: { kind: "generation", server: { detectServer: false } },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, SERVED));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();

  // The emulation took: the floor below is the coarse one, and the control under it is on screen.
  expect(await page.evaluate((query) => matchMedia(query).matches, MEDIA_QUERIES["pointer-coarse"])).toBe(true);
  const back = page.getByRole("button", { name: sectionBackName(CONNECTIONS_GROUP_LABEL), exact: true });
  await expect(back).toBeVisible();
  const floor = await touchFloorPx(page);
  expect(floor).toBeGreaterThan(0);
  await expect.poll(async () => hitExtent(back, "x")).toBeGreaterThanOrEqual(floor);
  await expect.poll(async () => hitExtent(back, "y")).toBeGreaterThanOrEqual(floor);
});
