// @subject packages/client/src/features/credentials/components/connection-sampler-grid.tsx
// A Custom connection's sampler grid holds a row for every knob `SAMPLER_KNOBS` names, so a new knob gets its row with no
// UI change, and an edited row is saved as the server's own record on the connection: the field on the chat route, the
// off spelling in the connection's sampler spellings. A hosted connection shows no grid.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { DeclaredRouteKey } from "@orb/contracts/inference";
import {
  bodyKeyNameIssue,
  builtinProvider,
  CUSTOM_OPENAI_PROVIDER_ID,
  declaredRouteKeyOf,
  declaredRouteOf,
  leadingRouteKey,
  SAMPLER_KNOBS,
  VLLM_PROVIDER_ID,
} from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { FORBIDDEN_KEYS } from "@orb/kit/custom-parameters";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { present } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { CONNECTION_EDITOR_TIER_TITLES } from "#client/features/credentials/lib/credentials-names.ts";
import { SAMPLER_FIELD_LABELS, SAMPLER_GRID_TITLE, samplerEditName } from "#client/features/credentials/lib/sampler-grid-names.ts";
import { DIALOG_VERBS } from "#client/lib/dialog-verbs.ts";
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
const WIDTH = 1280;
const CUSTOM = CUSTOM_OPENAI_PROVIDER_ID;
const CUSTOM_LABEL = "Custom box";
const VLLM_LABEL = "vLLM box";
const TOP_K = ADJUSTED_KNOB_NAMES.topK.label;
const OWN_TOP_K_KEY = "k";
const OWN_TOP_K_OFF = -1;

/** The declared key of `id`'s leading route: the chat route a knob's sent-as name is saved on. */
function chatRouteOf(id: string): DeclaredRouteKey {
  const row = builtinProvider(id);
  if (row === undefined) {
    throw new Error(`${id} is a built-in row`);
  }
  const { wire, api, path } = leadingRouteKey(row);
  return declaredRouteKeyOf({ wire, ...(path === null ? {} : { path }) }, api);
}

const CUSTOM_CHAT = chatRouteOf(CUSTOM);

test.use({ viewport: { width: WIDTH, height: 900 } });

async function openAdvanced(page: Page, label: string): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: label }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();
}

test("a custom server's grid has a row for every sampler knob, and an edited row is saved on the connection", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 47) });
  const caller = await root.internalCallerFor(root.ownerId);
  const custom = await caller.connection.create({
    providerId: CUSTOM,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "own-model",
    label: CUSTOM_LABEL,
    declared: { kind: "generation", generation: { sampling: { topK: { min: -1, max: 200 } } }, server: { detectServer: false } },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: WIDTH, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, CUSTOM_LABEL);

  const grid = page.getByRole("table", { name: SAMPLER_GRID_TITLE, exact: true });
  for (const knob of SAMPLER_KNOBS) {
    await expect(grid.getByRole("button", { name: samplerEditName(ADJUSTED_KNOB_NAMES[knob].label), exact: true })).toHaveCount(1);
  }
  await expect(grid.getByRole("button")).toHaveCount(SAMPLER_KNOBS.length);

  await grid.getByRole("button", { name: samplerEditName(TOP_K), exact: true }).click();
  const sentAs = page.getByRole("textbox", { name: SAMPLER_FIELD_LABELS.sentAs, exact: true });
  // A name no request can carry is refused where it is typed with the write seam's reason, and cannot be saved.
  await sentAs.fill(FORBIDDEN_KEYS[0]);
  await expect(page.getByText(present(bodyKeyNameIssue(FORBIDDEN_KEYS[0])), { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: DIALOG_VERBS.save, exact: true })).toBeDisabled();
  await sentAs.fill(OWN_TOP_K_KEY);
  await page.getByRole("textbox", { name: SAMPLER_FIELD_LABELS.off, exact: true }).fill(String(OWN_TOP_K_OFF));
  await page.getByRole("button", { name: DIALOG_VERBS.save, exact: true }).click();

  const read = async (): Promise<Awaited<ReturnType<typeof caller.connection.get>>["declared"]> =>
    (await caller.connection.get({ connectionId: custom.id })).declared;
  await expect.poll(async () => declaredRouteOf(await read(), CUSTOM_CHAT)?.features?.samplerKeys?.topK).toBe(OWN_TOP_K_KEY);
  const declared = await read();
  const generation = declared?.kind === "generation" ? declared.generation : undefined;
  expect(generation?.samplerSpellings?.topK).toEqual({ off: OWN_TOP_K_OFF });
  // The write states the sampler set whole, so the range the connection read stays.
  expect(generation?.sampling?.topK).toEqual({ min: -1, max: 200 });
  await expect(grid.getByRole("cell", { name: OWN_TOP_K_KEY, exact: true })).toBeVisible();
});

test("a hosted connection shows no sampler grid, and an own server beside it does", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 53) });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: VLLM_LABEL,
  });
  const credential = await caller.credentials.add({ provider: "anthropic", key: "synthetic-grid-key" });
  await caller.connection.create({ providerId: "anthropic", credentialId: credential.id, baseUrl: null, model: "claude-opus-5", label: "Opus" });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: WIDTH, appearance: appearanceSettingsSchema.parse({}) });

  await openAdvanced(page, VLLM_LABEL);
  await expect(page.getByRole("table", { name: SAMPLER_GRID_TITLE, exact: true })).toBeVisible();
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: WIDTH, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, "Opus");
  await expect(page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") })).toBeVisible();
  await expect(page.getByRole("table", { name: SAMPLER_GRID_TITLE, exact: true })).toHaveCount(0);
});
