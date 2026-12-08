// @subject packages/client/src/features/credentials/components/connection-inspector.tsx
// The connection editor offers "Send a test request" only to a connection one of whose routes answers on a wire that
// implements it: a server that answers Messages first and chat completions second gets the control, and a server that
// answers Messages alone gets none.

import type { ConnectionRoute } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, DECLARED_PROTOCOLS } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { CONNECTION_EDITOR_TIER_TITLES } from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionActionGroupsStory } from "./_connection-action-groups-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connection-action-groups-stories/ConnectionActionGroupsStory";
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "settings.getAppSettingsWithOverrides",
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
const INSPECTOR = '[data-slot="connection-inspector"]';

function ownRoute(api: "chat-completions" | "anthropic-messages"): ConnectionRoute {
  const { wire, dialect } = DECLARED_PROTOCOLS[api];
  return { wire, ...(dialect === undefined ? {} : { dialect }), apis: [api] };
}

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const LABEL = "Own server";

/** A Custom connection that answers `ownRoutes`, served to the page. */
async function serveOwnServer(page: Page, root: Awaited<ReturnType<typeof createServerHarness>>, ownRoutes: ConnectionRoute[]): Promise<void> {
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: CUSTOM,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
    declared: { kind: "generation", server: { detectServer: false }, ownRoutes },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
}

/** The connection's editor, opened on the tier that holds the test request. */
async function openDiagnosticsTier(page: Page): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.diagnostics)}`, "u") }).click();
}

test("a Messages-first server that also ticks chat completions is offered the test request", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  await serveOwnServer(page, root, [ownRoute("anthropic-messages"), ownRoute("chat-completions")]);
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openDiagnosticsTier(page);
  await expect(page.locator(INSPECTOR)).toHaveCount(1);
});

test("a server that answers Messages alone is offered no test request, with the tier open", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  await serveOwnServer(page, root, [ownRoute("anthropic-messages")]);
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openDiagnosticsTier(page);
  // The positive control: the tier's shaping fields are on screen, so the missing inspector is the decision's.
  await expect(page.locator("textarea").first()).toBeVisible();
  await expect(page.locator(INSPECTOR)).toHaveCount(0);
});
