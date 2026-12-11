// @subject packages/client/src/features/credentials/components/model-picker.tsx
// The connection editor's model list fits its rows: a server that lists one model leaves no tall empty panel pushing the
// rest of the form down the screen.

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page, PlaywrightTestArgs } from "@playwright/test";
import { CONNECTION_NAME_FIELD_NAME } from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionActionGroupsStory } from "./_connection-action-groups-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connection-action-groups-stories/ConnectionActionGroupsStory";
const READS = [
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
const BOX_HOST = "box.example.com";
const LABEL = "Box with one model";
const VIEWPORT = { width: 390, height: 844 };

test.use({ viewport: VIEWPORT, isMobile: true, hasTouch: true });

function box(models: readonly string[]): typeof fetch {
  return (input, init) => {
    const url = new URL(new Request(input, init).url);
    return Promise.resolve(
      url.hostname === BOX_HOST && url.pathname === "/v1/models"
        ? Response.json({ object: "list", data: models.map((id) => ({ id, object: "model" })) })
        : new Response("{}", { status: HTTP_STATUS.notFound }),
    );
  };
}

async function openEditor(stack: AsyncDisposableStack, models: readonly string[], page: Page, mount: PlaywrightTestArgs["mount"]): Promise<void> {
  const served = box(models);
  const root = stack.use(
    await createServerHarness({
      startJobs: false,
      providerFetch: served,
      networkExecution: {
        fetch: served,
        resolver: (hostname: string): Promise<string[]> =>
          hostname === BOX_HOST ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`Unscripted address: ${hostname}`)),
      },
      secretBoxKey: Buffer.alloc(32, 37),
    }),
  );
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: `https://${BOX_HOST}/v1`,
    model: models[0] ?? "",
    label: LABEL,
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
}

test("an editor whose server lists one model keeps the rest of the form on the first screen", async ({ mount, page }) => {
  await using stack = new AsyncDisposableStack();
  await openEditor(stack, ["box/one"], page, mount);
  const row = page.getByRole("option", { name: /box\/one/u });
  await expect(row).toBeVisible();
  const list = await page.locator('[data-slot="command-list"]').boundingBox();
  const rowBox = await row.boundingBox();
  const name = await page.getByRole("textbox", { name: CONNECTION_NAME_FIELD_NAME, exact: true }).boundingBox();
  if (list === null || rowBox === null || name === null) {
    throw new Error("The editor drew no model list, row or Name field");
  }
  // The list is its row plus the box's own padding, not a fixed panel taller than the screen's remaining room.
  expect(list.height).toBeLessThan(rowBox.height * 2);
  expect(name.y + name.height).toBeLessThanOrEqual(VIEWPORT.height);
});
