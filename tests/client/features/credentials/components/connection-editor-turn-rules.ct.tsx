// @subject packages/client/src/features/credentials/components/connection-turns-section.tsx
// A Custom connection states its own turn rules. A shipped row for the model (Gemini's compat row takes every system row
// as sent) is a suggestion: the rule reads as the floor's guess with the shipped statement named, its editor opens with
// that value, and nothing is stored until the user saves. A rule the user stated stands over the shipped row.

import { factRowId } from "@orb/client/lib";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import {
  CONNECTION_EDITOR_TIER_TITLES,
  factOverrideName,
  factResetName,
  factSaveName,
  turnSuggestedSource,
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
] as const;
const CUSTOM_LABEL = "Custom Gemini box";
/** An id the shipped Gemini compat row describes, served here by a user's own server. */
const GEMINI_MODEL = "models/gemini-3.1-flash-lite";
const FLOOR_ROW = factRowId(["generation", "turns", "roleHandlingFloor"]);
const HISTORY_ROW = factRowId(["generation", "turns", "historySystemRows"]);

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const rowAt = (page: Page, path: string): Locator => page.locator(`[data-fact="${path}"]`);

async function openAdvanced(page: Page): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: CUSTOM_LABEL }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();
}

test("a shipped row's turn rule opens the editor as a value to change, and counts only once it is saved", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const custom = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8080/v1",
    model: GEMINI_MODEL,
    label: CUSTOM_LABEL,
    declared: { server: { detectServer: false } },
  });
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, READS),
    ...serveCorpusProcedures(caller, ["connection.update", "connection.embedSpaceChangePreview"]),
  });
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page);

  const row = rowAt(page, FLOOR_ROW);
  // Read as the floor's guess, with the shipped statement named beside it: it is not a silent fact of this server.
  await expect(row).toContainText("strict");
  await expect(row).toContainText("assumed");
  await expect(row.getByText(turnSuggestedSource("none"), { exact: false })).toBeVisible();
  expect((await caller.connection.get({ connectionId: custom.id })).declared?.generation?.turns).toBeUndefined();

  // The editor opens with the shipped value in its control, and nothing is stored until the user presses Save.
  await row.getByRole("button", { name: factOverrideName("message handling"), exact: true }).click();
  await expect(row.getByRole("combobox")).toHaveText("none");
  expect((await caller.connection.get({ connectionId: custom.id })).declared?.generation?.turns).toBeUndefined();
  await row.getByRole("button", { name: factSaveName("message handling"), exact: true }).click();
  await expect.poll(async () => (await caller.connection.get({ connectionId: custom.id })).declared?.generation?.turns?.roleHandlingFloor).toBe("none");
  await expect(row.getByRole("button", { name: factResetName("message handling"), exact: true })).toBeVisible();
});

test("a turn rule the user stated stands over the shipped row that says otherwise", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8080/v1",
    model: GEMINI_MODEL,
    label: CUSTOM_LABEL,
    declared: { server: { detectServer: false }, generation: { turns: { historySystemRows: false } } },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page);

  // The Gemini compat row says yes; the connection says no, so the row reads no, stated, with a Reset and no suggestion.
  const row = rowAt(page, HISTORY_ROW);
  await expect(row).toContainText("no");
  await expect(row.getByRole("button", { name: factResetName("system notes inside the history"), exact: true })).toBeVisible();
  await expect(row.getByText(turnSuggestedSource("yes"), { exact: false })).toHaveCount(0);
  // The positive control: the rule nobody stated still carries the shipped statement beside it.
  await expect(rowAt(page, FLOOR_ROW).getByText(turnSuggestedSource("none"), { exact: false })).toBeVisible();
});
