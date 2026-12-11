// @subject packages/client/src/features/preset/components/knob-sent-as.tsx
// A sampler slider names the field the Chat connection's server reads it under and the connection it rides to. Changing
// that field or the server's range is a fact of the server, so it is saved on the connection and the preset keeps what
// it held. A token window the server can span whole offers "Whole context", which the row shows by name, never as -1.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { DeclaredRouteKey } from "@orb/contracts/inference";
import {
  bodyKeyNameIssue,
  builtinProvider,
  DEFAULT_SAMPLER_KEYS,
  declaredRouteKeyOf,
  declaredRouteOf,
  leadingRouteKey,
  VLLM_PROVIDER_ID,
  WHOLE_CONTEXT_WINDOW,
} from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { FORBIDDEN_KEYS } from "@orb/kit/custom-parameters";
import type { PresetId, UserConnectionId } from "@orb/kit/ids";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { present } from "@orb/testkit/iso";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page, PlaywrightTestArgs } from "@playwright/test";
import { PRESET_EDITOR_VIEW_LABELS } from "#client/features/preset/lib/preset-names.ts";
import {
  SENT_AS_FIELD_LABELS,
  sentAsChangeName,
  sentAsLine,
  sentAsSaveName,
  WHOLE_CONTEXT_LABEL,
  wholeContextName,
} from "#client/features/preset/lib/sent-as-names.ts";
import { sentAsTakenText } from "#client/lib/body-key-owner-names.ts";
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
  "connection.update",
  "connection.embedSpaceChangePreview",
] as const;
const WIDTH = 1280;
const VLLM_LABEL = "vLLM box";
const KOBOLD_LABEL = "Kobold box";
const MIN_P = ADJUSTED_KNOB_NAMES.minP.label;
const WINDOW = ADJUSTED_KNOB_NAMES.repetitionPenaltyRange.label;
const SAMPLING = { temperature: { min: 0, max: 2 }, minP: { min: 0, max: 1 } };
const OWN_MIN_P_KEY = "minp";
const NOT_ONE_NAME = "options.min_p";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

/** The declared key of `id`'s leading route: the chat route a knob's sent-as name is saved on. */
function chatRouteOf(id: string): DeclaredRouteKey {
  const row = builtinProvider(id);
  if (row === undefined) {
    throw new Error(`${id} is a built-in row`);
  }
  const { wire, api, path } = leadingRouteKey(row);
  return declaredRouteKeyOf({ wire, ...(path === null ? {} : { path }) }, api);
}

const VLLM_CHAT = chatRouteOf(VLLM_PROVIDER_ID);

test.use({ viewport: { width: WIDTH, height: 900 } });

async function openParams(page: Page, mount: PlaywrightTestArgs["mount"], presetId: PresetId): Promise<void> {
  await mount<typeof PresetActionGroupsStory>(STORY, { width: WIDTH, appearance: appearanceSettingsSchema.parse({}), subject: "editor", presetId });
  await page.getByRole("tab", { name: PRESET_EDITOR_VIEW_LABELS.params, exact: true }).click();
}

async function bindChat(caller: Caller, connectionId: UserConnectionId): Promise<void> {
  await caller.connection.setBinding({ task: "chat", connectionId });
}

test("a slider names the field its server reads, and a changed field and range are saved on the connection while the preset keeps its own", async ({
  mount,
  page,
}) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 41) });
  const caller = await root.internalCallerFor(root.ownerId);
  const own = await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "witness-model",
    label: VLLM_LABEL,
    declared: { kind: "generation", generation: { sampling: SAMPLING }, server: { detectServer: false } },
  });
  const preset = await caller.preset.create({ name: "Sent as", kind: "generation" });
  const before = (await caller.preset.get({ id: preset.id })).config;
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await bindChat(caller, own.id);
  await openParams(page, mount, preset.id);

  await expect(page.getByText(sentAsLine(DEFAULT_SAMPLER_KEYS.minP, VLLM_LABEL), { exact: true })).toBeVisible();
  await page.getByRole("button", { name: sentAsChangeName(MIN_P), exact: true }).click();
  const field = page.getByRole("textbox", { name: SENT_AS_FIELD_LABELS.sentAs, exact: true });
  const save = page.getByRole("button", { name: sentAsSaveName(VLLM_LABEL), exact: true });
  // Another control's field is refused where it is typed, naming that control, and cannot be saved.
  await field.fill(DEFAULT_SAMPLER_KEYS.temperature);
  await expect(page.getByText(sentAsTakenText(DEFAULT_SAMPLER_KEYS.temperature, { kind: "knob", knob: "temperature" }), { exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
  // A name no request can carry, and a path, are refused where they are typed with the write seam's reason, and cannot
  // be saved.
  for (const key of [FORBIDDEN_KEYS[0], NOT_ONE_NAME]) {
    await field.fill(key);
    await expect(page.getByText(present(bodyKeyNameIssue(key)), { exact: true })).toBeVisible();
    await expect(save).toBeDisabled();
  }
  await field.fill(OWN_MIN_P_KEY);
  await page.getByRole("textbox", { name: SENT_AS_FIELD_LABELS.max, exact: true }).fill("0.5");
  await page.getByRole("button", { name: sentAsSaveName(VLLM_LABEL), exact: true }).click();

  const keyOnRoute = async (): Promise<string | undefined> =>
    declaredRouteOf((await caller.connection.get({ connectionId: own.id })).declared, VLLM_CHAT)?.features?.samplerKeys?.minP;
  await expect.poll(keyOnRoute).toBe(OWN_MIN_P_KEY);
  const declared = (await caller.connection.get({ connectionId: own.id })).declared;
  expect(declared?.kind === "generation" ? declared.generation?.sampling?.minP : undefined).toEqual({ min: 0, max: 0.5 });
  // The line reads the connection again once the write lands.
  await expect(page.getByText(sentAsLine(OWN_MIN_P_KEY, VLLM_LABEL), { exact: true })).toBeVisible();
  expect((await caller.preset.get({ id: preset.id })).config).toEqual(before);
});

test("a token window the server spans whole offers Whole context, which the row shows by name and the preset stores as its meaning", async ({
  mount,
  page,
}) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 43) });
  const caller = await root.internalCallerFor(root.ownerId);
  const kobold = await caller.connection.create({
    providerId: "koboldcpp",
    credentialId: null,
    baseUrl: "http://127.0.0.1:5001/v1",
    model: "witness-model",
    label: KOBOLD_LABEL,
    declared: { server: { detectServer: false } },
  });
  const preset = await caller.preset.create({ name: "Whole", kind: "generation" });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await bindChat(caller, kobold.id);
  await openParams(page, mount, preset.id);

  const slider = page.getByRole("slider", { name: WINDOW, exact: true });
  const box = page.getByRole("textbox", { name: `${WINDOW} value`, exact: true });
  await expect(slider).not.toHaveAttribute("aria-valuetext", WHOLE_CONTEXT_LABEL);
  await page.getByRole("switch", { name: wholeContextName(WINDOW), exact: true }).click();
  await expect(slider).toHaveAttribute("aria-valuetext", WHOLE_CONTEXT_LABEL);
  await expect(box).toHaveValue("");
  await expect(box).toHaveAttribute("placeholder", WHOLE_CONTEXT_LABEL);
  await expect.poll(async () => (await caller.preset.get({ id: preset.id })).config.params.repetitionPenaltyRange).toBe(WHOLE_CONTEXT_WINDOW);
});
