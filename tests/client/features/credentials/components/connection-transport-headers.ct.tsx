// @subject packages/client/src/features/credentials/components/connection-transport-editor.tsx
// A saved own-server connection's Extra headers field refuses a line with no colon where it is typed and saves nothing, and
// the same header written as `Name: value` is saved onto the connection's transport.

import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { CONNECTION_EDITOR_TIER_TITLES, CONNECTION_HEADERS_FIELD_NAME } from "#client/features/credentials/lib/credentials-names.ts";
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
] as const;
const LABEL = "Gateway box";
const HEADER = "X-Gateway-Token";
const VALUE = "synthetic-gateway-token";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("a saved connection's header line with no colon is refused on the field and saves nothing", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const saved = await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
  });
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, READS),
    ...serveCorpusProcedures(caller, ["connection.update", "connection.embedSpaceChangePreview", "settings.getAppSettingsWithOverrides"]),
  });
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.diagnostics)}`, "u") }).click();
  const headers = page.getByLabel(CONNECTION_HEADERS_FIELD_NAME, { exact: true });
  const transportOf = async (): Promise<unknown> => (await caller.connection.get({ connectionId: saved.id })).transport;

  await headers.fill(`${HEADER} ${VALUE}`);
  await headers.blur();
  await expect(headers).toHaveAttribute("aria-invalid", "true");
  // The refused text stays in the box for the user to fix, and nothing was written.
  await expect(headers).toHaveValue(`${HEADER} ${VALUE}`);
  expect(await transportOf()).toBeNull();

  // Positive control: the same header as `Name: value` clears the refusal and is saved.
  await headers.fill(`${HEADER}: ${VALUE}`);
  await headers.blur();
  await expect(headers).not.toHaveAttribute("aria-invalid", "true");
  await expect.poll(transportOf).toEqual({ headers: { [HEADER]: VALUE } });
});
