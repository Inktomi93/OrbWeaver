// @subject packages/client/src/features/preset/components/params-deck.tsx
// The Params deck shows a control where some route of the Chat connection carries it, from the server's carriage
// (`preset.resolveEffective`): an own server's chat route carries the samplers its model states, a hosted protocol with
// no field for one omits it although the model states it, and on DeepSeek's `auto` connection the reasoning seed shows
// because its /beta route carries it.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { PresetId, UserConnectionId } from "@orb/kit/ids";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page, PlaywrightTestArgs } from "@playwright/test";
import { PRESET_EDITOR_VIEW_LABELS, PRESET_EFFORT_LABEL, PRESET_REASONING_SEED_LABEL } from "#client/features/preset/lib/preset-names.ts";
import type { PresetActionGroupsStory } from "./_preset-action-groups-stories.tsx";

const STORY = "tests/client/features/preset/components/_preset-action-groups-stories/PresetActionGroupsStory";
const PROCEDURES = [
  "settings.getUserSettings",
  "sessions.me",
  "preset.get",
  "preset.list",
  "preset.update",
  "preset.resolveEffective",
  "connection.resolveChatCapability",
  "connection.list",
] as const;
const WIDTH = 1280;
const MIN_P = `${ADJUSTED_KNOB_NAMES.minP.label} value`;
const TEMPERATURE = `${ADJUSTED_KNOB_NAMES.temperature.label} value`;
const SEED = PRESET_REASONING_SEED_LABEL;
const EFFORT = PRESET_EFFORT_LABEL;
/** The samplers both models below state; only the protocol between them differs. */
const SAMPLING = { temperature: { min: 0, max: 2 }, minP: { min: 0, max: 1 } };

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

test.use({ viewport: { width: WIDTH, height: 900 } });

async function openParams(page: Page, mount: PlaywrightTestArgs["mount"], presetId: PresetId): Promise<void> {
  await mount<typeof PresetActionGroupsStory>(STORY, { width: WIDTH, appearance: appearanceSettingsSchema.parse({}), subject: "editor", presetId });
  await page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true }).click();
}

async function bindChat(caller: Caller, connectionId: UserConnectionId): Promise<void> {
  await caller.connection.setBinding({ task: "chat", connectionId });
}

test("an own server's chat route shows Min-P, and a hosted protocol with no field for it omits it although the model states it", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 23) });
  const caller = await root.internalCallerFor(root.ownerId);
  const own = await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "witness-model",
    label: "vLLM box",
    declared: { kind: "generation", generation: { sampling: SAMPLING }, server: { detectServer: false } },
  });
  const credential = await caller.credentials.add({ provider: "anthropic", key: "synthetic-carriage-key" });
  const hosted = await caller.connection.create({
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: "claude-opus-5",
    label: "Opus",
    declared: { kind: "generation", generation: { sampling: SAMPLING } },
  });
  const preset = await caller.preset.create({ name: "Carriage", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  await bindChat(caller, own.id);
  await openParams(page, mount, preset.id);
  await expect(page.getByRole("textbox", { name: MIN_P, exact: true })).toBeVisible();

  // The same stated samplers on the Anthropic protocol: temperature rides its field, Min-P has none and is omitted.
  await bindChat(caller, hosted.id);
  await openParams(page, mount, preset.id);
  await expect(page.getByRole("textbox", { name: TEMPERATURE, exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: MIN_P, exact: true })).toHaveCount(0);
});

test("DeepSeek on auto shows the reasoning seed, which only its /beta route carries, and pinned to its Anthropic route omits it", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 29) });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: "deepseek", key: "synthetic-deepseek-key" });
  const auto = await caller.connection.create({
    providerId: "deepseek",
    credentialId: credential.id,
    baseUrl: null,
    model: "deepseek-flash",
    label: "DeepSeek",
  });
  const pinned = await caller.connection.create({
    providerId: "deepseek",
    credentialId: credential.id,
    baseUrl: null,
    model: "deepseek-flash",
    label: "DeepSeek Anthropic",
    api: "anthropic-messages",
  });
  const preset = await caller.preset.create({ name: "Seed", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  await bindChat(caller, auto.id);
  await openParams(page, mount, preset.id);
  await expect(page.getByRole("textbox", { name: SEED, exact: true })).toBeVisible();

  // The Anthropic route's curated row (packages/inference/src/capability/sources/curated/deepseek.ts) states temperature and
  // top-p but no seed, so the seed is omitted there; effort rides its `output_config.effort` (deepseek-api-surface.md).
  await bindChat(caller, pinned.id);
  await openParams(page, mount, preset.id);
  await expect(page.getByRole("combobox", { name: EFFORT, exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: TEMPERATURE, exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: SEED, exact: true })).toHaveCount(0);
});

test("Opus 4.5 reasons on a budget, and its effort select lists the levels it sends beside that budget and no higher", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 31) });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: "anthropic", key: "synthetic-budget-key" });
  const opus = await caller.connection.create({
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: "claude-opus-4-5",
    label: "Opus 4.5",
  });
  const preset = await caller.preset.create({ name: "Budget", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  await bindChat(caller, opus.id);
  await openParams(page, mount, preset.id);
  await page.getByRole("combobox", { name: EFFORT, exact: true }).click();
  await expect(page.getByRole("option")).toHaveText(["Model default", "low", "medium", "high"]);
});
