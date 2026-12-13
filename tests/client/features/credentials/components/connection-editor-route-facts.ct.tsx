// @subject packages/client/src/features/credentials/components/connection-route-field.tsx
// A model fact stated for one route holds there alone: the Advanced tier's "applies to" field turns the fact rows to the
// picked route, an override there lands in that route's entry and leaves the fact every route shares as it was, and
// the rows read the entry back. That the fold reads an entry's capability on its own route only is
// `tests/inference/resolve/route-scoped-declared.int.test.ts`.

import { declaredRouteLabel, factRowId } from "@orb/client/lib";
import type { DeclaredCapability, DeclaredRouteKey } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import {
  CONNECTION_EDITOR_TIER_TITLES,
  CONNECTION_FACT_SCOPE_FIELD_NAME,
  FACT_NAMES,
  FACT_RESET_VERB,
  factOverrideName,
  factResetName,
  factSaveName,
  factScopeLabel,
  factYourValueName,
} from "#client/features/credentials/lib/credentials-names.ts";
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
const LABEL = "Own box";
const CHAT_ROUTE = { wire: WIRE.openaiCompat, api: "chat-completions", path: null } as const satisfies DeclaredRouteKey;
const SHARED_WINDOW = 32_000;
const ROUTE_WINDOW = { typed: "64000", stored: 64_000 } as const;
const WINDOW_KEYS = ["generation", "context", "window"] as const;

function advancedTier(page: Page): Locator {
  return page.locator(`[data-slot="connection-editor-tier"][data-tier="${CONNECTION_EDITOR_TIER_TITLES.advanced}"]`);
}

test.use({ viewport: { width: 1440, height: 1000 } });

test("a window stated for the picked route lands in that route's entry, and the window every route shares stays", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 19) });
  const caller = await root.internalCallerFor(root.ownerId);
  const connection = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
    declared: { kind: "generation", server: { detectServer: false }, generation: { context: { window: SHARED_WINDOW } } },
  });
  const declaredOf = async (): Promise<DeclaredCapability | null> => (await caller.connection.get({ connectionId: connection.id })).declared;
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();

  const advanced = advancedTier(page);
  await advanced.getByRole("combobox", { name: CONNECTION_FACT_SCOPE_FIELD_NAME, exact: true }).click();
  await page.getByRole("option", { name: factScopeLabel("route", declaredRouteLabel(CHAT_ROUTE)), exact: true }).click();
  const row = advanced.locator(`[data-fact="${factRowId(WINDOW_KEYS)}"]`);
  await row.getByRole("button", { name: factOverrideName(FACT_NAMES.contextWindow), exact: true }).click();
  await row.getByRole("textbox", { name: factYourValueName(FACT_NAMES.contextWindow), exact: true }).fill(ROUTE_WINDOW.typed);
  await row.getByRole("button", { name: factSaveName(FACT_NAMES.contextWindow), exact: true }).click();

  await expect.poll(declaredOf).toMatchObject({
    generation: { context: { window: SHARED_WINDOW } },
    routes: [{ route: CHAT_ROUTE, capability: { generation: { context: { window: ROUTE_WINDOW.stored } } } }],
  });
  // The rows read the entry back: the route's own override offers its Reset, which writes the entry away.
  await row.getByRole("button", { name: factResetName(FACT_NAMES.contextWindow), exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: FACT_RESET_VERB, exact: true }).click();
  await expect.poll(async () => (await declaredOf())?.routes).toBeUndefined();
  expect((await declaredOf())?.generation).toEqual({ context: { window: SHARED_WINDOW } });
});
