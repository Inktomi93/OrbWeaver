// @subject packages/client/src/features/preset/components/server-params-cluster.tsx
// The Params deck draws a control for each parameter the Chat connection declares, from the server's carriage on that
// connection: a declared slider shows while its connection is the Chat connection and is gone once another connection is,
// and the preset keeps the value it stored for it.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { DeclaredParam } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { PresetId, UserConnectionId } from "@orb/kit/ids";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page, PlaywrightTestArgs } from "@playwright/test";
import { PRESET_EDITOR_VIEW_LABELS, PRESET_SERVER_PARAMS_LABEL } from "#client/features/preset/lib/preset-names.ts";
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
const WIDTH = 1280;
const LOCAL_BASE = "http://127.0.0.1:8000/v1";
const TAIL: DeclaredParam = { type: "slider", key: "tail_free", label: "Tail free", min: 0, max: 1, default: 0.5 };
const GUIDE: DeclaredParam = { type: "toggle", key: "guided_json", label: "Guided JSON", default: false };

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

test.use({ viewport: { width: WIDTH, height: 900 } });

async function openParams(page: Page, mount: PlaywrightTestArgs["mount"], presetId: PresetId): Promise<void> {
  await mount<typeof PresetActionGroupsStory>(STORY, { width: WIDTH, appearance: appearanceSettingsSchema.parse({}), subject: "editor", presetId });
  await page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true }).click();
}

async function bindChat(caller: Caller, connectionId: UserConnectionId): Promise<void> {
  await caller.connection.setBinding({ task: "chat", connectionId });
}

test("a declared slider shows in the deck only while its connection is the Chat connection", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 31) });
  const caller = await root.internalCallerFor(root.ownerId);
  const declaring = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: LOCAL_BASE,
    model: "declaring-model",
    label: "Declaring box",
    declared: { kind: "generation", server: { detectServer: false }, params: [TAIL, GUIDE] },
  });
  const plain = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: LOCAL_BASE,
    model: "plain-model",
    label: "Plain box",
    declared: { kind: "generation", server: { detectServer: false } },
  });
  const preset = await caller.preset.create({ name: "Server params", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  await bindChat(caller, declaring.id);
  await openParams(page, mount, preset.id);
  await expect(page.getByText(PRESET_SERVER_PARAMS_LABEL, { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: `${TAIL.label} value`, exact: true })).toBeVisible();
  await expect(page.getByRole("switch", { name: GUIDE.label, exact: true })).toBeVisible();

  // The same preset on a connection that declares nothing: the cluster and both controls are gone.
  await bindChat(caller, plain.id);
  await openParams(page, mount, preset.id);
  await expect(page.getByText(PRESET_SERVER_PARAMS_LABEL, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: `${TAIL.label} value`, exact: true })).toHaveCount(0);
  await expect(page.getByRole("switch", { name: GUIDE.label, exact: true })).toHaveCount(0);
});

test("the sampling cluster and a declared slider render together on one Chat connection", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 37) });
  const caller = await root.internalCallerFor(root.ownerId);
  const both = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: LOCAL_BASE,
    model: "sampling-model",
    label: "Sampling box",
    declared: { kind: "generation", server: { detectServer: false }, generation: { sampling: { temperature: { min: 0, max: 2 } } }, params: [TAIL] },
  });
  const preset = await caller.preset.create({ name: "Both clusters", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));

  await bindChat(caller, both.id);
  await openParams(page, mount, preset.id);
  // A knob row of the sampling cluster and the declared slider side by side: a slider of ours must not take the cluster down.
  await expect(page.getByRole("textbox", { name: `${ADJUSTED_KNOB_NAMES.temperature.label} value`, exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: `${TAIL.label} value`, exact: true })).toBeVisible();
});
