// @subject packages/client/src/features/credentials/components/connection-route-field.tsx
// A connection keeps what it stated for a route its server stopped offering: the editor names that route and each fact
// the entry states on its Advanced tier, Remove takes the statement away and hands focus to the next entry's Remove or,
// after the last, to the tier's heading. The removal is written when its notice closes, so the notice's Undo keeps it, or at
// once when the page is hidden first, so a closed tab does not bring it back. That an edit of another fact
// still saves with the statement carried is `tests/server/domain/connection/verbs/declared-routes.int.test.ts`.

import type { DeclaredRoute } from "@orb/contracts/inference";
import { adminRouteMatchOf, declaredRouteKeySchema, providerDefSchema, WIRE } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { noticeToast, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makeProviderRow } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import {
  CONNECTION_EDITOR_TIER_TITLES,
  FACT_NAMES,
  ROUTE_EXTRAS_FACT_NAME,
  STALE_ROUTE_UNDO_LABEL,
  staleRouteNote,
  staleRouteRemovedTitle,
  staleRouteRemoveName,
} from "#client/features/credentials/lib/credentials-names.ts";
import { declaredRouteLabel } from "#client/lib/index.ts";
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
const BETA = "/beta";
const CHAT_ENTRY: DeclaredRoute = { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, extras: { seed: 1 } };
const RESPONSES_ENTRY: DeclaredRoute = {
  route: { wire: WIRE.openaiCompat, api: "responses", path: null },
  capability: { generation: { context: { window: 32_000 } } },
  extras: { seed: 2 },
};
const BETA_ENTRY: DeclaredRoute = { route: declaredRouteKeySchema.parse({ wire: "openai-compat", api: "responses", path: BETA }), extras: { seed: 3 } };
// A notice without Undo pressed closes on its own timeout, and the removal is written then.
const NOTICE_WAIT_MS = 20_000;
const GONE = declaredRouteLabel(RESPONSES_ENTRY.route);
const GONE_BETA = declaredRouteLabel(BETA_ENTRY.route);

async function openAdvanced(page: Page): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
  await advancedHeading(page).click();
}

function advancedHeading(page: Page): ReturnType<Page["getByRole"]> {
  return page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") });
}

interface StaleConnection extends AsyncDisposable {
  readonly routesOf: () => Promise<readonly DeclaredRoute[] | undefined>;
}

/** A connection stating three routes, two of which its server no longer offers, served to `page`. */
async function staleConnection(page: Page): Promise<StaleConnection> {
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) }));
  const principal = await root.principalFor(root.ownerId);
  // Two routes that both carry Responses, so dropping that api leaves two stale entries.
  const box = providerDefSchema.parse({
    ...makeProviderRow("acme-two", { label: "Acme two" }),
    routes: [
      { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions", "responses"] },
      { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions", "responses"], path: BETA },
    ],
  });
  await root.services.connection.createAdminProvider({ principal, provider: box });
  const caller = await root.internalCallerFor(root.ownerId);
  const connection = await caller.connection.create({
    providerId: box.id,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
    declared: { kind: "generation", server: { detectServer: false }, routes: [CHAT_ENTRY, RESPONSES_ENTRY, BETA_ENTRY] },
  });
  await root.services.connection.updateAdminProvider({
    principal,
    providerId: box.id,
    patch: { routes: box.routes.map((route) => ({ match: adminRouteMatchOf(route), apis: ["chat-completions"] })) },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  const owned = construction.move();
  return {
    routesOf: async () => (await caller.connection.get({ connectionId: connection.id })).declared?.routes,
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("a statement for a route the server stopped offering is named with its facts, Remove keeps focus, and its notice's Undo keeps it", async ({
  mount,
  page,
}) => {
  // Two removals wait out their notices before they are written.
  test.slow();
  await using opened = await staleConnection(page);
  const { routesOf } = opened;
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page);
  const stale = page.locator('[data-slot="connection-stale-routes"]');
  const remove = stale.getByRole("button", { name: staleRouteRemoveName(GONE), exact: true });
  const removeBeta = stale.getByRole("button", { name: staleRouteRemoveName(GONE_BETA), exact: true });
  await expect(stale.getByText(staleRouteNote(GONE, [FACT_NAMES.contextWindow, ROUTE_EXTRAS_FACT_NAME]), { exact: true })).toBeVisible();
  await expect(stale.getByText(staleRouteNote(GONE_BETA, [ROUTE_EXTRAS_FACT_NAME]), { exact: true })).toBeVisible();

  // Remove takes the entry off the list at once and hands focus to the next entry; the notice's Undo keeps it, so
  // nothing is written.
  await remove.click();
  await expect(remove).toHaveCount(0);
  await expect(removeBeta).toBeFocused();
  const removed = noticeToast(page, { title: staleRouteRemovedTitle(GONE) });
  await removed.getByRole("button", { name: STALE_ROUTE_UNDO_LABEL, exact: true }).click();
  await expect(removed).toHaveCount(0);
  await expect(remove).toBeVisible();

  // Without Undo the removal is written when its notice goes; the entry Undo kept is still stored by then. The first of
  // two hands focus to the one after it; the last hands it to the tier's heading.
  await removeBeta.click();
  await expect(remove).toBeFocused();
  await expect.poll(routesOf, { timeout: NOTICE_WAIT_MS }).toEqual([CHAT_ENTRY, RESPONSES_ENTRY]);
  await remove.click();
  await expect(stale).toHaveCount(0);
  await expect(advancedHeading(page)).toBeFocused();
  await expect.poll(routesOf, { timeout: NOTICE_WAIT_MS }).toEqual([CHAT_ENTRY]);
});

test("a removal whose notice still shows is written when the page is hidden", async ({ mount, page }) => {
  await using opened = await staleConnection(page);
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page);
  const remove = page.locator('[data-slot="connection-stale-routes"]').getByRole("button", { name: staleRouteRemoveName(GONE), exact: true });
  await remove.click();
  const removed = noticeToast(page, { title: staleRouteRemovedTitle(GONE) });
  await expect(removed).toBeVisible();

  await page.evaluate(() => globalThis.dispatchEvent(new PageTransitionEvent("pagehide")));

  // Written before its notice goes: the notice is still up when the stored block loses the entry.
  await expect.poll(opened.routesOf).toEqual([CHAT_ENTRY, BETA_ENTRY]);
  await expect(removed).toBeVisible();
});
