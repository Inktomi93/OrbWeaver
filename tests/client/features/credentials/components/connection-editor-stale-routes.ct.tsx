// @subject packages/client/src/features/credentials/components/connection-route-field.tsx
// A connection keeps what it stated for a route its server stopped offering: the editor names that route on its
// Advanced tier, and Remove takes the statement away. That an edit of another fact still saves with the statement
// carried is `tests/server/domain/connection/verbs/declared-routes.int.test.ts`.

import type { DeclaredRoute } from "@orb/contracts/inference";
import { adminRouteMatchOf, describeDeclaredRoute, primaryRoute, providerDefSchema } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makeProviderRow } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { CONNECTION_EDITOR_TIER_TITLES, staleRouteRemoveName } from "#client/features/credentials/lib/credentials-names.ts";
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
const LABEL = "Own two-api box";
const CHAT_ENTRY: DeclaredRoute = { route: { wire: "openai-compat", api: "chat-completions", path: null }, extras: { seed: 1 } };
const RESPONSES_ENTRY: DeclaredRoute = { route: { wire: "openai-compat", api: "responses", path: null }, extras: { seed: 2 } };
const GONE = describeDeclaredRoute(RESPONSES_ENTRY.route);

async function openAdvanced(page: Page): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();
}

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("a statement for a route the server stopped offering is named, rides other edits, and Remove takes it away", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const principal = await root.principalFor(root.ownerId);
  const box = makeProviderRow("acme-two", { label: "Acme two", apis: ["chat-completions", "responses"] });
  await root.services.connection.createAdminProvider({ principal, provider: box });
  const caller = await root.internalCallerFor(root.ownerId);
  const connection = await caller.connection.create({
    providerId: box.id,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
    declared: { kind: "generation", server: { detectServer: false }, routes: [CHAT_ENTRY, RESPONSES_ENTRY] },
  });
  await root.services.connection.updateAdminProvider({
    principal,
    providerId: box.id,
    patch: { routes: [{ match: adminRouteMatchOf(primaryRoute(providerDefSchema.parse(box))), apis: ["chat-completions"] }] },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page);

  const stale = page.locator('[data-slot="connection-stale-routes"]');
  const remove = stale.getByRole("button", { name: staleRouteRemoveName(GONE), exact: true });
  await expect(remove).toBeVisible();
  const routesOf = async (): Promise<readonly DeclaredRoute[] | undefined> => (await caller.connection.get({ connectionId: connection.id })).declared?.routes;

  await remove.click();
  await expect.poll(routesOf).toEqual([CHAT_ENTRY]);
  await expect(stale).toHaveCount(0);
});
