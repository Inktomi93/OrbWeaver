// @subject packages/client/src/features/credentials/components/connection-server-type.tsx
// The connection editor offers the add dialog's "What is it?" picker on a connection to the user's own server. What
// detection named is pre-selected and a pick of the user's wins; nothing is written until Save, and before it the
// editor says what the pick changes: the protocols the server stops or starts answering, the routes stated by hand it
// replaces, the statements it leaves unread, and the Protocol pin it sets back to Auto.

import type { DeclaredRoute } from "@orb/contracts/inference";
import { borrowedRoutes, CUSTOM_OPENAI_PROVIDER_ID, providerDisplayLabel, serverTypeRowOf, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import { TOKENS } from "@orb/ui/tokens";
import type { Locator, Page, PlaywrightTestArgs } from "@playwright/test";
import {
  BEHAVED_AS_LABELS,
  OWN_SERVER_COPY,
  PROTOCOL_PIN_COPY,
  PROTOCOL_PIN_FIELD_NAME,
  SERVER_TYPE_EDITOR_COPY,
  serverTypePinResetLine,
  serverTypeStaleLine,
  serverTypeStartsLine,
  serverTypeStopsLine,
} from "#client/features/credentials/lib/credentials-names.ts";
import { CHAT_API_LABELS, declaredRouteLabel } from "#client/lib/index.ts";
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
const BOX_HOST = "box.example.com";
const BOX_URL = `https://${BOX_HOST}/v1`;
const CUSTOM = CUSTOM_OPENAI_PROVIDER_ID;
const MODEL = "box/served-model";
const LABEL = "Box on a server";
const LLAMA_CPP = "llama-cpp";
const RESPONSES_KEY = { wire: "openai-compat", api: "responses", path: null } as const;
const ON_RESPONSES: DeclaredRoute = { route: RESPONSES_KEY, extras: { seed: 2 } };

/** The box: its model list is the one a vLLM server answers, which is how detection names it. */
const vllmBox: typeof fetch = (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  return Promise.resolve(
    url.hostname === BOX_HOST && url.pathname === "/v1/models"
      ? Response.json({ object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "vllm", root: null, permission: [] }] })
      : new Response("{}", { status: HTTP_STATUS.notFound }),
  );
};

type Root = Awaited<ReturnType<typeof createServerHarness>>;

async function boxRoot(): Promise<Root> {
  return await createServerHarness({
    startJobs: false,
    providerFetch: vllmBox,
    networkExecution: {
      fetch: vllmBox,
      resolver: (hostname: string): Promise<string[]> =>
        hostname === BOX_HOST ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`Unscripted address: ${hostname}`)),
    },
    secretBoxKey: Buffer.alloc(32, 31),
  });
}

/** Mounts the Connections section and opens the editor of the connection named {@link LABEL}. */
async function openEditor(root: Root, page: Page, mount: PlaywrightTestArgs["mount"]): Promise<Locator> {
  const caller = await root.internalCallerFor(root.ownerId);
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
  return page.locator('[data-slot="connection-editor"]');
}

const serverTypePicker = (editor: Locator): Locator => editor.getByRole("combobox", { name: OWN_SERVER_COPY.serverType, exact: true });

function serverRow(id: string): NonNullable<ReturnType<typeof serverTypeRowOf>> {
  const row = serverTypeRowOf(id);
  if (row === undefined) {
    throw new Error(`No ${id} server type`);
  }
  return row;
}

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("detection pre-selects the picker, the user's pick wins, and nothing is written before Save", async ({ mount, page }) => {
  await using root = await boxRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  const saved = await caller.connection.create({ providerId: CUSTOM, credentialId: null, baseUrl: BOX_URL, model: MODEL, label: LABEL });
  const editor = await openEditor(root, page, mount);
  const picker = serverTypePicker(editor);
  const vllm = serverRow(VLLM_PROVIDER_ID);
  const llamaCpp = serverRow(LLAMA_CPP);

  // Detection named vLLM, so the picker says so and the editor offers to state it.
  await expect(picker).toHaveText(providerDisplayLabel(vllm));
  await expect(editor.getByText(`${BEHAVED_AS_LABELS.detected}: ${providerDisplayLabel(vllm)}`, { exact: true })).toBeVisible();
  // The guess is body type and the provider value label type, each the resolved token and not the 10.5px micro step.
  for (const [slot, token] of [
    ["connection-editor-detected", TOKENS["text.body"].cssVar],
    ["connection-editor-provider", TOKENS["text.label"].cssVar],
  ] as const) {
    const sizes = await editor.locator(`[data-slot="${slot}"]`).evaluate((node, name) => {
      const probe = document.createElement("span");
      probe.style.fontSize = `var(${name})`;
      node.append(probe);
      const resolved = Number.parseFloat(getComputedStyle(probe).fontSize);
      probe.remove();
      return { painted: Number.parseFloat(getComputedStyle(node).fontSize), resolved };
    }, token);
    expect(sizes.painted, slot).toBe(sizes.resolved);
  }
  await expect(editor.getByText(serverTypeStartsLine("responses"), { exact: true })).toBeVisible();
  await expect(editor.getByText(serverTypeStartsLine("anthropic-messages"), { exact: true })).toBeVisible();

  // The user's pick of the row as it is wins over detection, and it changes nothing to save.
  await picker.click();
  await page.getByRole("option", { name: OWN_SERVER_COPY.basics, exact: true }).click();
  await expect(picker).toHaveText(OWN_SERVER_COPY.basics);
  await expect(editor.getByRole("button", { name: SERVER_TYPE_EDITOR_COPY.save, exact: true })).toHaveCount(0);

  // A pick of another server type waits for Save.
  await picker.click();
  await page.getByRole("option", { name: providerDisplayLabel(llamaCpp), exact: true }).click();
  await expect(editor.getByText(SERVER_TYPE_EDITOR_COPY.changesTitle, { exact: true })).toBeVisible();
  expect((await caller.connection.get({ connectionId: saved.id })).declared?.serverType).toBeUndefined();
  await editor.getByRole("button", { name: SERVER_TYPE_EDITOR_COPY.save, exact: true }).click();
  await expect.poll(async () => (await caller.connection.get({ connectionId: saved.id })).declared?.serverType).toBe(LLAMA_CPP);
  expect((await caller.connection.get({ connectionId: saved.id })).declared?.ownRoutes).toEqual(borrowedRoutes(llamaCpp));
  // Once stated the server is the user's own statement, and the editor says so.
  await expect(editor.getByText(`${BEHAVED_AS_LABELS.picked}: ${providerDisplayLabel(llamaCpp)}`, { exact: true })).toBeVisible();
  await expect(editor.getByText(`${BEHAVED_AS_LABELS.detected}: `, { exact: false })).toHaveCount(0);
});

test("changing the type says what it replaces and leaves, writes only on Save, and keeps the connection's own statements", async ({ mount, page }) => {
  await using root = await boxRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  const sampling = { temperature: { min: 0, max: 1.5 } };
  const saved = await caller.connection.create({
    providerId: CUSTOM,
    credentialId: null,
    baseUrl: BOX_URL,
    model: MODEL,
    label: LABEL,
    api: "responses",
    declared: { kind: "generation", server: { detectServer: false }, serverType: VLLM_PROVIDER_ID, generation: { sampling }, routes: [ON_RESPONSES] },
  });
  const editor = await openEditor(root, page, mount);
  const picker = serverTypePicker(editor);
  const save = editor.getByRole("button", { name: SERVER_TYPE_EDITOR_COPY.save, exact: true });
  // The positive control: the stated type is the picker's value, and a connection that states what it is has nothing to save.
  await expect(picker).toHaveText(providerDisplayLabel(serverRow(VLLM_PROVIDER_ID)));
  await expect(editor.getByText(`${BEHAVED_AS_LABELS.picked}: ${providerDisplayLabel(serverRow(VLLM_PROVIDER_ID))}`, { exact: true })).toBeVisible();
  await expect(save).toHaveCount(0);

  await picker.click();
  await page.getByRole("option", { name: OWN_SERVER_COPY.basics, exact: true }).click();
  for (const line of [
    serverTypeStopsLine("responses"),
    serverTypeStopsLine("anthropic-messages"),
    OWN_SERVER_COPY.replacesOwn,
    serverTypeStaleLine(declaredRouteLabel(RESPONSES_KEY)),
    serverTypePinResetLine("responses"),
    SERVER_TYPE_EDITOR_COPY.keeps,
  ]) {
    await expect(editor.getByText(line, { exact: true })).toBeVisible();
  }
  expect((await caller.connection.get({ connectionId: saved.id })).declared?.ownRoutes).toEqual(saved.declared?.ownRoutes);

  // Put back, the pick leaves the connection as it was.
  await editor.getByRole("button", { name: SERVER_TYPE_EDITOR_COPY.cancel, exact: true }).click();
  await expect(picker).toHaveText(providerDisplayLabel(serverRow(VLLM_PROVIDER_ID)));
  await expect(save).toHaveCount(0);

  await picker.click();
  await page.getByRole("option", { name: OWN_SERVER_COPY.basics, exact: true }).click();
  await save.click();
  await expect.poll(async () => (await caller.connection.get({ connectionId: saved.id })).declared?.serverType).toBeUndefined();
  const after = await caller.connection.get({ connectionId: saved.id });
  expect(after.declared?.ownRoutes).toBeUndefined();
  expect(after.api).toBe("auto");
  // What the user stated stays, the statement for the route the server no longer answers included.
  expect(after.declared?.generation?.sampling).toEqual(sampling);
  expect(after.declared?.routes).toEqual([ON_RESPONSES]);
});

test("the Protocol pin is offered in the editor, starts on Auto and a pick is written at once", async ({ mount, page }) => {
  await using root = await boxRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  const saved = await caller.connection.create({
    providerId: CUSTOM,
    credentialId: null,
    baseUrl: BOX_URL,
    model: MODEL,
    label: LABEL,
    declared: { serverType: VLLM_PROVIDER_ID },
  });
  const editor = await openEditor(root, page, mount);
  const pin = editor.getByRole("combobox", { name: PROTOCOL_PIN_FIELD_NAME, exact: true });
  await expect(pin).toHaveText(PROTOCOL_PIN_COPY.auto);

  await pin.click();
  await page.getByRole("option", { name: CHAT_API_LABELS.responses, exact: true }).click();
  await expect(pin).toHaveText(CHAT_API_LABELS.responses);
  await expect.poll(async () => (await caller.connection.get({ connectionId: saved.id })).api).toBe("responses");
});
