// @subject packages/client/src/features/credentials/components/connection-params-editor.tsx
// The connection editor's Server parameters section refuses a body key that spells a knob the preset already draws, under
// any case and separator, and offers that knob's own control in its place; a key no knob models is added and stored on the
// connection, which the preset then draws.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import {
  CONNECTION_EDITOR_TIER_TITLES,
  SERVER_PARAM_FIELD_NAMES,
  SERVER_PARAMS_OPEN_PARAMS_NAME,
  serverParamKnobRefusal,
} from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionActionGroupsStory } from "./_connection-action-groups-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connection-action-groups-stories/ConnectionActionGroupsStory";
const READS = [
  "sessions.me",
  "settings.getAppSettingsWithOverrides",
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
const ADD = "Add a parameter";

test.use({ viewport: { width: 900, height: 900 } });

test("a key that spells Min-P is refused with a pointer to it, and a key no knob models is stored on the connection", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 19) });
  const caller = await root.internalCallerFor(root.ownerId);
  const row = await caller.connection.create({
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
    declared: { kind: "generation", server: { detectServer: false } },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 900, appearance: appearanceSettingsSchema.parse({}) });
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.diagnostics)}`, "u") }).click();

  const section = page.locator('[data-slot="connection-server-params"]');
  const add = section.getByRole("button", { name: ADD, exact: true });
  await section.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.label, exact: true }).fill("Minimum probability");
  await section.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.min, exact: true }).fill("0");
  await section.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.max, exact: true }).fill("1");
  await section.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.default, exact: true }).fill("0.5");

  for (const key of ["min_p", "min-p", "MinP"]) {
    await section.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.key, exact: true }).fill(key);
    await expect(section.getByText(serverParamKnobRefusal(key, ADJUSTED_KNOB_NAMES.minP.label), { exact: true })).toBeVisible();
    await expect(section.getByRole("button", { name: SERVER_PARAMS_OPEN_PARAMS_NAME, exact: true })).toBeVisible();
    await expect(add).toBeDisabled();
  }

  // The control: a key no knob models is accepted and written to the connection.
  await section.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.key, exact: true }).fill("tail_free");
  await expect(add).toBeEnabled();
  await expect(section.locator('[data-slot="connection-server-param-refusal"]')).toHaveCount(0);
  await add.click();
  await expect(section.locator('[data-slot="connection-server-param"]')).toHaveAttribute("data-param-key", "tail_free");
  const stored = await caller.connection.get({ connectionId: row.id });
  expect(stored.declared?.params).toEqual([{ type: "slider", key: "tail_free", label: "Minimum probability", min: 0, max: 1, default: 0.5 }]);
});
