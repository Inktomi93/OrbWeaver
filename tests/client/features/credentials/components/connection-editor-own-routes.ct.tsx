// @subject packages/client/src/features/credentials/lib/connection-route-scope.ts
// The connection editor offers the routes a connection's own server answers. A statement on an own Responses route is a
// live one: the editor names nothing stale and offers no removal, and its route picker offers that route so a fact can
// be stated there.

import type { ConnectionRoute, DeclarableApi, DeclaredRoute } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, DECLARED_PROTOCOLS } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { CONNECTION_EDITOR_TIER_TITLES, CONNECTION_ROUTE_FIELD_NAME } from "#client/features/credentials/lib/credentials-names.ts";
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
const CUSTOM = CUSTOM_OPENAI_PROVIDER_ID;
const LABEL = "Own Responses box";
const CHAT_KEY = { wire: "openai-compat", api: "chat-completions", path: null } as const;
const RESPONSES_KEY = { wire: "openai-compat", api: "responses", path: null } as const;
const ON_RESPONSES: DeclaredRoute = { route: RESPONSES_KEY, extras: { seed: 2 } };

function protocolRoute(api: DeclarableApi): ConnectionRoute {
  const { wire, dialect } = DECLARED_PROTOCOLS[api];
  return { wire, ...(dialect === undefined ? {} : { dialect }), apis: [api] };
}

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("a statement on an own Responses route is not called stale, and the route picker offers that route", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: CUSTOM,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
    declared: {
      kind: "generation",
      server: { detectServer: false },
      ownRoutes: [protocolRoute("chat-completions"), protocolRoute("responses")],
      routes: [ON_RESPONSES],
    },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();

  const picker = page.getByRole("combobox", { name: CONNECTION_ROUTE_FIELD_NAME, exact: true }).first();
  // The positive control: the tier is open on the route the connection resolved on.
  await expect(picker).toHaveText(declaredRouteLabel(CHAT_KEY));
  await expect(page.locator('[data-slot="connection-stale-routes"]')).toHaveCount(0);
  await picker.click();
  await page.getByRole("option", { name: declaredRouteLabel(RESPONSES_KEY), exact: true }).click();
  await expect(picker).toHaveText(declaredRouteLabel(RESPONSES_KEY));
});
