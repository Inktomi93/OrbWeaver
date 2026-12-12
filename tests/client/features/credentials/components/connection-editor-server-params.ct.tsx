// @subject packages/client/src/features/credentials/components/connection-params-editor.tsx
// The connection editor's Server parameters section refuses a body key that spells a knob the preset already draws, under
// any case and separator, and offers that knob's own control in its place; a key no knob models is added and stored on the
// connection, which the preset then draws. A name every object already has is refused with the reason, and a hosted
// connection shows no section at all. A door that asks for the form (the preset's "Add a this-server parameter") lands
// with the section's tier open and focus in the form.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import { CUSTOM_OPENAI_PROVIDER_ID, forbiddenBodyKeyText } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { FORBIDDEN_KEYS } from "@orb/kit/custom-parameters";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import {
  CONNECTION_EDITOR_TIER_TITLES,
  SERVER_PARAM_FIELD_NAMES,
  SERVER_PARAMS_OPEN_PARAMS_NAME,
  SERVER_PARAMS_SECTION_NAME,
  serverParamKnobRefusal,
} from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionActionGroupsStory } from "./_connection-action-groups-stories.tsx";
import type { ConnectionLimitsStory } from "./_connection-limits-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connection-action-groups-stories/ConnectionActionGroupsStory";
const REQUEST_STORY = "tests/client/features/credentials/components/_connection-limits-stories/ConnectionLimitsStory";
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
const HOSTED_LABEL = "Opus";

test.use({ viewport: { width: 900, height: 900 } });

/** Opens the editor of the connection labelled `label` at its Diagnostics tier, where the section sits. */
async function openDiagnostics(page: Page, label: string): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: label }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.diagnostics)}`, "u") }).click();
}

test("a key that spells Min-P is refused with a pointer to it, and a key no knob models is stored on the connection", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 19) });
  const caller = await root.internalCallerFor(root.ownerId);
  const row = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
    declared: { kind: "generation", server: { detectServer: false } },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 900, appearance: appearanceSettingsSchema.parse({}) });
  await openDiagnostics(page, LABEL);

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
  // The editor autosaves its declared facts, so the parameter reaches the row once its save window closes.
  await expect
    .poll(async () => (await caller.connection.get({ connectionId: row.id })).declared?.params)
    .toEqual([{ type: "slider", key: "tail_free", label: "Minimum probability", min: 0, max: 1, default: 0.5 }]);
});

test("a name every object already has is refused as a key, with the reason, and cannot be added", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 23) });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 900, appearance: appearanceSettingsSchema.parse({}) });
  await openDiagnostics(page, LABEL);

  const section = page.locator('[data-slot="connection-server-params"]');
  const add = section.getByRole("button", { name: ADD, exact: true });
  const key = section.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.key, exact: true });
  await section.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.label, exact: true }).fill("Odd name");
  await section.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.min, exact: true }).fill("0");
  await section.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.max, exact: true }).fill("1");
  await section.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.default, exact: true }).fill("0.5");
  // The control: the same draft under a free name can be added.
  await key.fill("tail_free");
  await expect(add).toBeEnabled();

  for (const forbidden of FORBIDDEN_KEYS) {
    await key.fill(forbidden);
    await expect(section.locator('[data-slot="connection-server-param-refusal"]')).toHaveText(forbiddenBodyKeyText(forbidden));
    await expect(add).toBeDisabled();
  }
});

test("a hosted connection shows no Server parameters section, and an own server beside it does", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 29) });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
  });
  const credential = await caller.credentials.add({ provider: "anthropic", key: "synthetic-params-key" });
  await caller.connection.create({ providerId: "anthropic", credentialId: credential.id, baseUrl: null, model: "claude-opus-5", label: HOSTED_LABEL });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  const section = page.locator('[data-slot="connection-server-params"]');

  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 900, appearance: appearanceSettingsSchema.parse({}) });
  await openDiagnostics(page, LABEL);
  await expect(section.getByText(SERVER_PARAMS_SECTION_NAME, { exact: true })).toBeVisible();

  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 900, appearance: appearanceSettingsSchema.parse({}) });
  await openDiagnostics(page, HOSTED_LABEL);
  // The tier is open, so an absent section is absent and not folded away.
  await expect(page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.diagnostics)}`, "u") })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(section).toHaveCount(0);
});

test("a door asking for the server parameters form lands with its tier open and focus in the form", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 43) });
  const caller = await root.internalCallerFor(root.ownerId);
  const row = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
    declared: { kind: "generation", server: { detectServer: false } },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, [...READS, "credentials.storageStatus", "search.spaceStatus"]));
  await mount<typeof ConnectionLimitsStory>(REQUEST_STORY, {
    width: 900,
    appearance: appearanceSettingsSchema.parse({}),
    requested: row.id,
    serverParams: true,
  });
  await expect(page.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.label, exact: true })).toBeFocused();
});

test("a door asking for the editor without the form leaves the server parameters tier closed", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 47) });
  const caller = await root.internalCallerFor(root.ownerId);
  const row = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: LABEL,
    declared: { kind: "generation", server: { detectServer: false } },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, [...READS, "credentials.storageStatus", "search.spaceStatus"]));
  await mount<typeof ConnectionLimitsStory>(REQUEST_STORY, { width: 900, appearance: appearanceSettingsSchema.parse({}), requested: row.id });
  await expect(page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.diagnostics)}`, "u") })).toBeVisible();
  await expect(page.getByRole("textbox", { name: SERVER_PARAM_FIELD_NAMES.label, exact: true })).toBeHidden();
});
