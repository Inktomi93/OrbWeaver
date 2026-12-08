// @subject packages/client/src/features/preset/components/server-fact-actions.tsx
// The Params view offers "Add a sampler for this server" while the Chat connection is the user's own server: it lists
// the samplers the connection does not take, and saving one states it on the connection, never in the preset, so the
// deck draws its control. "Add a this-server parameter" asks for the connection editor's own parameter form. A hosted
// vendor's connection offers neither action.

import { CONNECTIONS_LIST_ADDRESS } from "@orb/client/lib";
import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { DeclaredCapability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { PresetId } from "@orb/kit/ids";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page, PlaywrightTestArgs } from "@playwright/test";
import { PRESET_EDITOR_VIEW_LABELS } from "#client/features/preset/lib/preset-names.ts";
import {
  ADD_SAMPLER_FIELD_LABELS,
  ADD_SAMPLER_NAME,
  ADD_SAMPLER_PICK_LABEL,
  ADD_SERVER_PARAM_NAME,
  addSamplerSaveName,
} from "#client/features/preset/lib/server-fact-actions-names.ts";
import { GUESSED_LIMITS_PROBE } from "./_guessed-limits-probe.ts";
import type { GuessedLimitsPresetStory } from "./_guessed-limits-stories.tsx";
import type { PresetActionGroupsStory } from "./_preset-action-groups-stories.tsx";

const STORY = "tests/client/features/preset/components/_preset-action-groups-stories/PresetActionGroupsStory";
const NAVIGATION_STORY = "tests/client/features/preset/components/_guessed-limits-stories/GuessedLimitsPresetStory";
const PROCEDURES = [
  "settings.getUserSettings",
  "sessions.me",
  "preset.get",
  "preset.list",
  "preset.update",
  "preset.resolveEffective",
  "connection.resolveChatCapability",
  "connection.list",
  "connection.update",
] as const;
const WIDTH = 1280;
const LOCAL_BASE = "http://127.0.0.1:8000/v1";
const BOX_LABEL = "Own box";
const TEMPERATURE = { min: 0, max: 2 };
const TOP_K = { min: 1, max: 100 };
const TEMPERATURE_ONLY: DeclaredCapability = { kind: "generation", server: { detectServer: false }, generation: { sampling: { temperature: TEMPERATURE } } };

test.use({ viewport: { width: WIDTH, height: 900 } });

async function openParams(page: Page, mount: PlaywrightTestArgs["mount"], presetId: PresetId): Promise<void> {
  await mount<typeof PresetActionGroupsStory>(STORY, { width: WIDTH, appearance: appearanceSettingsSchema.parse({}), subject: "editor", presetId });
  await page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true }).click();
}

test("adding Top K for the own server states it on the Chat connection, and the deck draws it", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 37) });
  const caller = await root.internalCallerFor(root.ownerId);
  const box = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: LOCAL_BASE,
    model: "box-model",
    label: BOX_LABEL,
    declared: TEMPERATURE_ONLY,
  });
  await caller.connection.setBinding({ task: "chat", connectionId: box.id });
  const preset = await caller.preset.create({ name: "Add a sampler", kind: "generation" });
  const before = await caller.preset.get({ id: preset.id });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await openParams(page, mount, preset.id);

  const topK = ADJUSTED_KNOB_NAMES.topK.label;
  const topKValue = page.getByRole("textbox", { name: `${topK} value`, exact: true });
  // The control: the connection does not take Top K, so the deck omits it (D68).
  await expect(topKValue).toHaveCount(0);
  await page.getByRole("button", { name: ADD_SAMPLER_NAME, exact: true }).click();
  await page.getByRole("combobox", { name: ADD_SAMPLER_PICK_LABEL, exact: true }).click();
  // A sampler the connection already takes is not offered.
  await expect(page.getByRole("option", { name: ADJUSTED_KNOB_NAMES.temperature.label, exact: true })).toHaveCount(0);
  await page.getByRole("option", { name: topK, exact: true }).click();
  const save = page.getByRole("button", { name: addSamplerSaveName(topK, BOX_LABEL), exact: true });
  // A range sampler is not taken until its range is stated.
  await expect(save).toBeDisabled();
  await page.getByRole("textbox", { name: ADD_SAMPLER_FIELD_LABELS.min, exact: true }).fill(String(TOP_K.min));
  await page.getByRole("textbox", { name: ADD_SAMPLER_FIELD_LABELS.max, exact: true }).fill(String(TOP_K.max));
  await save.click();

  await expect(topKValue).toBeVisible();
  const saved = await caller.connection.get({ connectionId: box.id });
  expect(saved.declared).toEqual({ ...TEMPERATURE_ONLY, generation: { sampling: { temperature: TEMPERATURE, topK: TOP_K } } });
  // The fact is the connection's: the preset is as it was.
  expect((await caller.preset.get({ id: preset.id })).updatedAt).toBe(before.updatedAt);
});

test("a hosted vendor's Chat connection offers no add-sampler action", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 41) });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: OPENROUTER_PROVIDER_ID, key: "sk-or-synthetic" });
  const hosted = await caller.connection.create({ providerId: OPENROUTER_PROVIDER_ID, credentialId: credential.id, baseUrl: null, model: "vendor/model" });
  await caller.connection.setBinding({ task: "chat", connectionId: hosted.id });
  const preset = await caller.preset.create({ name: "Hosted", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await openParams(page, mount, preset.id);
  // The control: the deck itself rendered.
  await expect(page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: ADD_SAMPLER_NAME, exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: ADD_SERVER_PARAM_NAME, exact: true })).toHaveCount(0);
});

test("adding a this-server parameter asks for the Chat connection's parameter form in Connections", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 53) });
  const caller = await root.internalCallerFor(root.ownerId);
  const box = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: LOCAL_BASE,
    model: "box-model",
    label: BOX_LABEL,
    declared: TEMPERATURE_ONLY,
  });
  await caller.connection.setBinding({ task: "chat", connectionId: box.id });
  const preset = await caller.preset.create({ name: "Add a parameter", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof GuessedLimitsPresetStory>(NAVIGATION_STORY, { presetId: preset.id });
  await page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true }).click();
  // The control: nothing has asked for an editor yet.
  await expect(page.getByRole("status", { name: GUESSED_LIMITS_PROBE.editor })).toHaveText("");
  await page.getByRole("button", { name: ADD_SERVER_PARAM_NAME, exact: true }).click();
  await expect(page.getByRole("status", { name: GUESSED_LIMITS_PROBE.group })).toHaveText(CONNECTIONS_LIST_ADDRESS.group);
  await expect(page.getByRole("status", { name: GUESSED_LIMITS_PROBE.editor })).toHaveText(`${box.id} false `);
  await expect(page.getByRole("status", { name: GUESSED_LIMITS_PROBE.serverParams })).toHaveText("true");
});
