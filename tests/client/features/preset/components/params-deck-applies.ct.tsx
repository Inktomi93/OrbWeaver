// @subject packages/client/src/features/preset/components/params-deck.tsx
// The Params deck renders a control only on a Chat model whose descriptor takes it (D68): the same stored preset
// shows Top-K and Reply pictures on a server that takes them, and neither on gpt-4o; an undetected Custom server takes
// the OpenAI standard knobs only. A stored value the model does
// not take is kept through an edit of another knob, and shows again once the chat moves back to a model that takes it.
// An adaptive-reasoning model takes an effort level, so its Effort select renders; gpt-4o reasons not at all.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { DeclaredCapability, SamplingRangeKnob } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { PresetId, UserConnectionId } from "@orb/kit/ids";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page, PlaywrightTestArgs } from "@playwright/test";
import { APP_DEFAULT_LABEL, MODEL_DEFAULT_LABEL, PRESET_EDITOR_VIEW_LABELS, PRESET_EFFORT_LABEL } from "#client/features/preset/lib/preset-names.ts";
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
  "wordLists.list",
  "wordLists.status",
] as const;
const STORED_TOP_K = 42;
const STANDARD = ["temperature", "topP"] as const satisfies readonly SamplingRangeKnob[];
const VLLM_ONLY = ["topK", "minP", "repetitionPenalty"] as const satisfies readonly SamplingRangeKnob[];
const EDITED_TEMPERATURE = 0.5;
const WIDTH = 1280;

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

test.use({ viewport: { width: WIDTH, height: 900 } });

/** Three real Chat connections: a vLLM server whose saved declaration says it draws pictures (vLLM takes Top-K), an
 *  undetected Custom server with the same declaration, which is offered the OpenAI chat standard only, and OpenAI's
 *  gpt-4o, whose curated row takes neither Top-K nor picture output. */
async function seedConnections(
  caller: Caller,
): Promise<{ readonly takes: UserConnectionId; readonly custom: UserConnectionId; readonly lacks: UserConnectionId }> {
  const declared = {
    kind: "generation",
    generation: { output: { modalities: ["text", "image"] } },
    server: { detectServer: false },
  } satisfies DeclaredCapability;
  const local = await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "witness-model",
    label: "Local server",
    declared,
  });
  const custom = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8081/v1",
    model: "witness-model",
    label: "Custom server",
    declared,
  });
  const credential = await caller.credentials.add({ provider: OPENAI_PROVIDER_ID, key: "synthetic-applies-key" });
  const hosted = await caller.connection.create({
    providerId: OPENAI_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: "gpt-4o",
    label: "gpt-4o",
  });
  return { takes: local.id, custom: custom.id, lacks: hosted.id };
}

/** Bind the Chat role and read back the descriptor the deck will render from. */
async function bindChat(caller: Caller, connectionId: UserConnectionId): Promise<{ readonly topK: boolean; readonly pictures: boolean }> {
  await caller.connection.setBinding({ task: "chat", connectionId });
  const view = await caller.connection.resolveChatCapability();
  if (view.capability.kind !== "generation") {
    throw new Error("the Chat connection resolved no generation model");
  }
  const generation = view.capability.generation;
  return { topK: generation.sampling.topK !== undefined, pictures: generation.output.modalities.includes("image") };
}

async function openParams(page: Page, mount: PlaywrightTestArgs["mount"], presetId: PresetId): Promise<void> {
  await mount<typeof PresetActionGroupsStory>(STORY, { width: WIDTH, appearance: appearanceSettingsSchema.parse({}), subject: "editor", presetId });
  await page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true }).click();
}

test("Top-K and Reply pictures render on a model that takes them and are absent on one that does not", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const connections = await seedConnections(caller);
  const preset = await caller.preset.create({
    name: "Stored local samplers",
    kind: "generation",
    config: { ...DEFAULT_PROMPT_CONFIG, params: { topK: STORED_TOP_K } },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  expect(await bindChat(caller, connections.takes)).toEqual({ topK: true, pictures: true });
  await openParams(page, mount, preset.id);
  await expect(page.getByRole("textbox", { name: "Top-K value", exact: true })).toHaveValue(String(STORED_TOP_K));
  await expect(page.getByRole("switch", { name: ADJUSTED_KNOB_NAMES.replyMedia.label, exact: true })).toBeVisible();

  expect(await bindChat(caller, connections.lacks)).toEqual({ topK: false, pictures: false });
  await openParams(page, mount, preset.id);
  await expect(page.getByRole("textbox", { name: "Temperature value", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Top-K value", exact: true })).toHaveCount(0);
  await expect(page.getByRole("switch", { name: ADJUSTED_KNOB_NAMES.replyMedia.label, exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Reasoning display", exact: true })).toHaveCount(0);
});

test("an undetected Custom server's deck holds the OpenAI standard knobs and none of vLLM's", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const connections = await seedConnections(caller);
  const preset = await caller.preset.create({
    name: "Stored on a Custom server",
    kind: "generation",
    config: { ...DEFAULT_PROMPT_CONFIG, params: { topK: STORED_TOP_K } },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  const knobValue = (knob: SamplingRangeKnob): Locator => page.getByRole("textbox", { name: `${ADJUSTED_KNOB_NAMES[knob].label} value`, exact: true });

  // The control: a vLLM connection with the same stored preset renders every knob the Custom one lacks.
  await bindChat(caller, connections.takes);
  await openParams(page, mount, preset.id);
  for (const knob of VLLM_ONLY) {
    await expect(knobValue(knob)).toBeVisible();
  }

  expect(await bindChat(caller, connections.custom)).toEqual({ topK: false, pictures: true });
  await openParams(page, mount, preset.id);
  for (const knob of STANDARD) {
    await expect(knobValue(knob)).toBeVisible();
  }
  for (const knob of VLLM_ONLY) {
    await expect(knobValue(knob)).toHaveCount(0);
  }
});

test("a stored knob the model does not take survives an edit of another knob and shows again on a model that takes it", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const connections = await seedConnections(caller);
  const preset = await caller.preset.create({
    name: "Stored across models",
    kind: "generation",
    config: { ...DEFAULT_PROMPT_CONFIG, params: { topK: STORED_TOP_K } },
  });
  const calls = await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  expect(await bindChat(caller, connections.lacks)).toEqual({ topK: false, pictures: false });
  await openParams(page, mount, preset.id);
  await expect(page.getByRole("textbox", { name: "Top-K value", exact: true })).toHaveCount(0);
  const temperature = page.getByRole("textbox", { name: "Temperature value", exact: true });
  await temperature.fill(String(EDITED_TEMPERATURE));
  await temperature.press("Tab");
  await expect.poll(() => calls.count("preset.update")).toBeGreaterThan(0);
  await expect
    .poll(async () => (await caller.preset.get({ id: preset.id })).config.params)
    .toMatchObject({
      temperature: EDITED_TEMPERATURE,
      topK: STORED_TOP_K,
    });

  expect(await bindChat(caller, connections.takes)).toEqual({ topK: true, pictures: true });
  await openParams(page, mount, preset.id);
  await expect(page.getByRole("textbox", { name: "Top-K value", exact: true })).toHaveValue(String(STORED_TOP_K));
});

test("an adaptive-reasoning model offers its effort levels and a model that does not reason offers none", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const connections = await seedConnections(caller);
  const credential = await caller.credentials.add({ provider: "anthropic", key: "synthetic-adaptive-key" });
  const adaptive = await caller.connection.create({
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: "claude-opus-5",
    label: "Opus",
  });
  const preset = await caller.preset.create({ name: "Effort", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  await caller.connection.setBinding({ task: "chat", connectionId: adaptive.id });
  const view = await caller.connection.resolveChatCapability();
  expect(view.capability.kind === "generation" ? view.capability.generation.reasoning.mode : null).toBe("adaptive");
  await openParams(page, mount, preset.id);
  await expect(page.getByRole("combobox", { name: PRESET_EFFORT_LABEL, exact: true })).toBeVisible();

  await bindChat(caller, connections.lacks);
  await openParams(page, mount, preset.id);
  await expect(page.getByRole("textbox", { name: "Temperature value", exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: PRESET_EFFORT_LABEL, exact: true })).toHaveCount(0);
});

test("a model that takes its own earlier thinking back offers Reasoning carry, and the chosen rung is stored", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const connections = await seedConnections(caller);
  const credential = await caller.credentials.add({ provider: "anthropic", key: "synthetic-carry-key" });
  const signed = await caller.connection.create({ providerId: "anthropic", credentialId: credential.id, baseUrl: null, model: "claude-opus-5", label: "Opus" });
  const preset = await caller.preset.create({ name: "Carry", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  const carry = page.getByRole("combobox", { name: ADJUSTED_KNOB_NAMES.carryReasoning.label, exact: true });

  await caller.connection.setBinding({ task: "chat", connectionId: signed.id });
  await openParams(page, mount, preset.id);
  await expect(carry).toBeVisible();
  await carry.click();
  await page.getByRole("option", { name: "Conversation", exact: true }).click();
  await expect.poll(async () => (await caller.preset.get({ id: preset.id })).config.params).toMatchObject({ carryReasoning: "conversation" });

  await bindChat(caller, connections.lacks);
  await openParams(page, mount, preset.id);
  await expect(page.getByRole("textbox", { name: "Temperature value", exact: true })).toBeVisible();
  await expect(carry).toHaveCount(0);
});

test("each reasoning picker goes back to its default, which stores no value", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: "anthropic", key: "synthetic-default-key" });
  const opus = await caller.connection.create({ providerId: "anthropic", credentialId: credential.id, baseUrl: null, model: "claude-opus-5", label: "Opus" });
  const preset = await caller.preset.create({ name: "Defaults", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await caller.connection.setBinding({ task: "chat", connectionId: opus.id });
  await openParams(page, mount, preset.id);
  const stored = async (): Promise<Record<string, unknown>> => (await caller.preset.get({ id: preset.id })).config.params;
  const pickers = [
    { name: PRESET_EFFORT_LABEL, key: "effort", value: "high", clear: MODEL_DEFAULT_LABEL },
    { name: "Reasoning display", key: "thinkingDisplay", value: "Don't show reasoning", clear: MODEL_DEFAULT_LABEL },
    // Carry's default is the app's own rung, not a model's.
    { name: ADJUSTED_KNOB_NAMES.carryReasoning.label, key: "carryReasoning", value: "Conversation", clear: APP_DEFAULT_LABEL },
  ] as const;
  for (const picker of pickers) {
    const select = page.getByRole("combobox", { name: picker.name, exact: true });
    await select.click();
    await page.getByRole("option", { name: picker.value, exact: true }).click();
    await expect.poll(async () => Object.keys(await stored()), picker.key).toContain(picker.key);
    await select.click();
    await page.getByRole("option", { name: picker.clear, exact: true }).click();
    await expect.poll(async () => Object.keys(await stored()), picker.key).not.toContain(picker.key);
  }
});

test("an unset display and carry select show the value they run at, not the clear item", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: "anthropic", key: "synthetic-ghost-key" });
  const opus = await caller.connection.create({ providerId: "anthropic", credentialId: credential.id, baseUrl: null, model: "claude-opus-5", label: "Opus" });
  const preset = await caller.preset.create({ name: "Ghosts", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await caller.connection.setBinding({ task: "chat", connectionId: opus.id });
  await openParams(page, mount, preset.id);
  await expect(page.getByRole("combobox", { name: "Reasoning display", exact: true })).toHaveText("Show a summary");
  await expect(page.getByRole("combobox", { name: ADJUSTED_KNOB_NAMES.carryReasoning.label, exact: true })).toHaveText("Off");
});

test("the reasoning-display choices say what each shows, and a stored mode the model lacks shows as unavailable", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: "anthropic", key: "synthetic-display-key" });
  const opus = await caller.connection.create({ providerId: "anthropic", credentialId: credential.id, baseUrl: null, model: "claude-opus-5", label: "Opus" });
  const preset = await caller.preset.create({ name: "Display", kind: "generation" });
  const current = await caller.preset.get({ id: preset.id });
  // Opus 5 writes no progress updates, so a preset carrying them from another model holds a mode it lacks.
  await caller.preset.update({ id: preset.id, config: { ...current.config, params: { ...current.config.params, thinkingDisplay: "updates" } } });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await caller.connection.setBinding({ task: "chat", connectionId: opus.id });
  await openParams(page, mount, preset.id);
  const select = page.getByRole("combobox", { name: "Reasoning display", exact: true });
  await expect(select).toHaveText(/Show progress updates/u);
  await select.click();
  await expect(page.getByRole("option", { name: /Show progress updates/u })).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("option", { name: "Show a summary", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: "Don't show reasoning", exact: true })).toBeVisible();
});

test("picking a value in a select the preset has not set raises no controlled-state error", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const connections = await seedConnections(caller);
  const preset = await caller.preset.create({ name: "Unset select", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await bindChat(caller, connections.lacks);
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  await openParams(page, mount, preset.id);
  const summarizing = page.getByRole("combobox", { name: "Summarizing", exact: true });
  await summarizing.click();
  await page.getByRole("option").first().click();
  await expect.poll(async () => (await caller.preset.get({ id: preset.id })).config.params).toHaveProperty("compaction.mode");
  expect(errors).not.toContainEqual(expect.stringContaining("changing the uncontrolled value state"));
});
