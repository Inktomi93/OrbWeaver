// @subject packages/client/src/features/credentials/components/add-connection-own-server.tsx
// A Custom connection says which protocols its server answers under the dialog's More section, and the saved connection
// carries those routes. Picking what runs behind the URL fills the ticks from that server's row and saves the pick, so
// a vLLM box answers Responses and Messages without a tick by hand. The Protocol pin offers the protocols ticked, so a
// Messages tick can carry every turn. The dialog asks only the URL, "What is it?", the key and the model; everything
// else waits under the collapsed More, which opens itself when a field inside it is refused.

import type { ConnectionRoute, DeclarableApi, DeclaredCapability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, DECLARED_PROTOCOLS, providerDisplayLabel, serverTypeRowOf, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page, PlaywrightTestArgs, Response } from "@playwright/test";
import { ADD_CONNECTION_NAME, CONNECTION_PROVIDER_FIELD_NAME } from "#client/features/credentials/lib/connections-copy.ts";
import {
  API_KEY_OPTIONAL_FIELD_NAME,
  BEHAVED_AS_LABELS,
  CONNECTION_HEADERS_FIELD_NAME,
  CONNECTION_LABEL_FIELD_NAME,
  CONNECTION_LIMITS_KEEP_NAME,
  CONNECTION_SERVER_URL_FIELD_NAME,
  LIST_MODELS_NAME,
  LIST_MODELS_NEEDS_URL,
  MODEL_FIELD_NAME,
  OWN_SERVER_COPY,
  PROTOCOL_PIN_FIELD_NAME,
  protocolSwitchLabel,
  SAVED_KEY_FIELD_NAME,
} from "#client/features/credentials/lib/credentials-names.ts";
import { DIALOG_VERBS } from "#client/lib/dialog-verbs.ts";
import { CHAT_API_LABELS } from "#client/lib/provider-labels.ts";
import type { ConnectionsListStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsListStory";
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "connection.list",
  "connection.listBindings",
  "connection.setBinding",
  "credentials.list",
  "credentials.add",
  "credentials.storageStatus",
  "connection.providersAvailable",
  "connection.draftCatalogModels",
  "connection.catalogModels",
  "connection.create",
  "connection.capabilities",
  "connection.resolveExplain",
  "connection.update",
  "connection.get",
  "connection.embedSpaceChangePreview",
  "search.spaceStatus",
] as const;
const BOX_HOST = "box.example.com";
const BOX_URL = `https://${BOX_HOST}/v1`;
// A different host: a refusal of the box says nothing about it, which a path change on the same host would not show.
const OTHER_URL = "https://other.example.com/v1";
const CUSTOM = CUSTOM_OPENAI_PROVIDER_ID;
const MODEL = "box/served-model";
const MESSAGES_MODEL = "box/served-by-messages";
const ANTHROPIC_VERSION_HEADER = "anthropic-version";

/** The box: it lists {@link MODEL} to the OpenAI list and {@link MESSAGES_MODEL} to the Anthropic one, whose version
 *  header only its own reader sends, and answers nothing else. */
const boxServers: typeof fetch = (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname !== BOX_HOST || url.pathname !== "/v1/models") {
    return Promise.resolve(new Response("{}", { status: HTTP_STATUS.notFound }));
  }
  return Promise.resolve(
    request.headers.has(ANTHROPIC_VERSION_HEADER)
      ? Response.json({ data: [{ id: MESSAGES_MODEL, type: "model" }], ["has_more"]: false })
      : Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] }),
  );
};

/** A box that lists {@link MODEL} with the cards only a vLLM server sends, which is how detection names it. */
const vllmBox: typeof fetch = (input, init) => {
  const url = new URL(new Request(input, init).url);
  return Promise.resolve(
    url.hostname === BOX_HOST && url.pathname === "/v1/models"
      ? Response.json({ object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "vllm", root: null, permission: [] }] })
      : new Response("{}", { status: HTTP_STATUS.notFound }),
  );
};

/** llama-swap fronting a vLLM lane that is loaded: the proxy's own list names no server, and the server shows only through
 *  the lane's pass-through. */
const llamaSwapBox: typeof fetch = (input, init) => {
  const url = new URL(new Request(input, init).url);
  const answers: Readonly<Record<string, unknown>> = {
    "/v1/models": { object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "llama-swap" }] },
    "/running": { running: [{ model: MODEL, state: "ready" }] },
    [`/upstream/${MODEL}/v1/models`]: { object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "vllm", root: null, permission: [] }] },
  };
  const answer = url.hostname === BOX_HOST ? answers[url.pathname] : undefined;
  return Promise.resolve(answer === undefined ? new Response("{}", { status: HTTP_STATUS.notFound }) : Response.json(answer));
};

const STOPPED_MODEL = "box/stopped-model";

/** llama-swap fronting two lanes: {@link MODEL} is a loaded vLLM whose server answers once `held` settles, and
 *  {@link STOPPED_MODEL} is not loaded, so it names no server. */
function twoLaneBox(held: Promise<void>): typeof fetch {
  return async (input, init) => {
    const url = new URL(new Request(input, init).url);
    const answers: Readonly<Record<string, unknown>> = {
      "/v1/models": {
        object: "list",
        data: [MODEL, STOPPED_MODEL].map((id) => ({ id, object: "model", ["owned_by"]: "llama-swap" })),
      },
      "/running": { running: [{ model: MODEL, state: "ready" }] },
      [`/upstream/${MODEL}/v1/models`]: { object: "list", data: [{ id: MODEL, object: "model", ["owned_by"]: "vllm", root: null, permission: [] }] },
    };
    if (url.pathname.startsWith("/upstream/")) {
      await held;
    }
    const answer = url.hostname === BOX_HOST ? answers[url.pathname] : undefined;
    return answer === undefined ? new Response("{}", { status: HTTP_STATUS.notFound }) : Response.json(answer);
  };
}

type Root = Awaited<ReturnType<typeof createServerHarness>>;

const boxResolver = (hostname: string): Promise<string[]> =>
  hostname === BOX_HOST ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`Unscripted address: ${hostname}`));

async function boxRoot(box: typeof fetch = boxServers, resolver: (hostname: string) => Promise<string[]> = boxResolver): Promise<Root> {
  return await createServerHarness({
    startJobs: false,
    providerFetch: box,
    networkExecution: {
      fetch: box,
      resolver,
    },
    secretBoxKey: Buffer.alloc(32, 29),
  });
}

/** Mounts the Connections section and opens Add connection on the Custom row with the box's URL typed. */
async function openCustomDraft(root: Root, page: Page, mount: PlaywrightTestArgs["mount"]): Promise<Locator> {
  const caller = await root.internalCallerFor(root.ownerId);
  const provider = (await caller.connection.providersAvailable()).find((entry) => entry.provider.id === CUSTOM)?.provider;
  if (provider === undefined) {
    throw new Error(`The root offers no ${CUSTOM} provider`);
  }
  await routeTrpc(page, serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...READS]));
  await mount<typeof ConnectionsListStory>(STORY, {});
  await page.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: CONNECTION_PROVIDER_FIELD_NAME, exact: true }).click();
  await page
    .getByRole("option", { name: providerDisplayLabel(provider) })
    .first()
    .click();
  await dialog.getByLabel(CONNECTION_SERVER_URL_FIELD_NAME, { exact: true }).fill(BOX_URL);
  return dialog;
}

/** The draft of {@link openCustomDraft}, listed, with the box's model picked. */
async function openCustomDialog(root: Root, page: Page, mount: PlaywrightTestArgs["mount"]): Promise<Locator> {
  const dialog = await openCustomDraft(root, page, mount);
  await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
  await dialog.getByRole("option", { name: new RegExp(MODEL, "u") }).click();
  return dialog;
}

/** The route a protocol tick saves, as the protocol table states its wire and dialect. */
function protocolRoute(api: DeclarableApi): ConnectionRoute {
  const { wire, dialect } = DECLARED_PROTOCOLS[api];
  return { wire, ...(dialect === undefined ? {} : { dialect }), apis: [api] };
}

const protocolSwitch = (dialog: Locator, api: DeclarableApi): Locator => dialog.getByRole("switch", { name: protocolSwitchLabel(api), exact: true });

async function savedDeclaration(root: Root): Promise<DeclaredCapability | null | undefined> {
  const caller = await root.internalCallerFor(root.ownerId);
  return (await caller.connection.list()).find((row) => row.providerId === CUSTOM)?.declared;
}

test("ticking Responses and Messages under More saves a connection with three routes", async ({ mount, page }) => {
  await using root = await boxRoot();
  const dialog = await openCustomDialog(root, page, mount);
  await dialog.getByRole("button", { name: OWN_SERVER_COPY.more, exact: true }).click();
  // Chat completions starts ticked; the other two start off.
  await expect(protocolSwitch(dialog, "chat-completions")).toBeChecked();
  await expect(protocolSwitch(dialog, "responses")).not.toBeChecked();
  await protocolSwitch(dialog, "responses").click();
  await protocolSwitch(dialog, "anthropic-messages").click();
  await dialog.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  await expect
    .poll(() => savedDeclaration(root))
    .toEqual({
      ownRoutes: [protocolRoute("chat-completions"), protocolRoute("responses"), protocolRoute("anthropic-messages")],
    });
});

test("picking vLLM fills its protocols and saves the pick", async ({ mount, page }) => {
  await using root = await boxRoot();
  const vllm = serverTypeRowOf(VLLM_PROVIDER_ID);
  if (vllm === undefined) {
    throw new Error("No vLLM server type");
  }
  const dialog = await openCustomDialog(root, page, mount);
  await dialog.getByRole("combobox", { name: OWN_SERVER_COPY.serverType, exact: true }).click();
  await page.getByRole("option", { name: providerDisplayLabel(vllm), exact: true }).click();
  await dialog.getByRole("button", { name: OWN_SERVER_COPY.more, exact: true }).click();
  await expect(protocolSwitch(dialog, "responses")).toBeChecked();
  await expect(protocolSwitch(dialog, "anthropic-messages")).toBeChecked();
  await dialog.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  await expect.poll(async () => (await savedDeclaration(root))?.serverType).toBe(VLLM_PROVIDER_ID);
});

test("a draft left as the row is saved with no protocol statement, and one with none ticked is refused", async ({ mount, page }) => {
  await using root = await boxRoot();
  const dialog = await openCustomDialog(root, page, mount);
  await dialog.getByRole("button", { name: OWN_SERVER_COPY.more, exact: true }).click();
  const chat = protocolSwitch(dialog, "chat-completions");
  await chat.click();
  await dialog.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  await expect(dialog.getByText(OWN_SERVER_COPY.noProtocol)).toBeVisible();

  // Positive control: chat completions alone is the row as it is, so the connection follows the row.
  await chat.click();
  await dialog.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  const caller = await root.internalCallerFor(root.ownerId);
  await expect.poll(async () => (await caller.connection.list()).filter((row) => row.providerId === CUSTOM).length).toBe(1);
  expect(await savedDeclaration(root)).toBeNull();
});

test("the Protocol pin offers the protocols ticked, and a Messages pin saves", async ({ mount, page }) => {
  await using root = await boxRoot();
  const dialog = await openCustomDialog(root, page, mount);
  const pin = dialog.getByRole("combobox", { name: PROTOCOL_PIN_FIELD_NAME, exact: true });
  // The control: chat completions alone leaves nothing to pin.
  await expect(pin).toHaveCount(0);
  await dialog.getByRole("button", { name: OWN_SERVER_COPY.more, exact: true }).click();
  await protocolSwitch(dialog, "anthropic-messages").click();
  await pin.click();
  await expect(page.getByRole("option", { name: CHAT_API_LABELS.responses, exact: true })).toHaveCount(0);
  await page.getByRole("option", { name: CHAT_API_LABELS["anthropic-messages"], exact: true }).click();
  await dialog.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  const caller = await root.internalCallerFor(root.ownerId);
  await expect.poll(async () => (await caller.connection.list()).find((row) => row.providerId === CUSTOM)?.api).toBe("anthropic-messages");
});

test("a draft that answers Messages alone lists its models through the Anthropic list before it is saved", async ({ mount, page }) => {
  await using root = await boxRoot();
  const dialog = await openCustomDraft(root, page, mount);
  await dialog.getByRole("button", { name: OWN_SERVER_COPY.more, exact: true }).click();
  await protocolSwitch(dialog, "anthropic-messages").click();
  await protocolSwitch(dialog, "chat-completions").click();
  await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
  const listed = dialog.getByRole("option", { name: new RegExp(MESSAGES_MODEL, "u") });
  await expect(listed).toBeVisible();
  await expect(dialog.getByRole("option", { name: new RegExp(`^${RegExp.escape(MODEL)}`, "u") })).toHaveCount(0);
  await listed.click();
  await dialog.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  // The draft that listed is the draft that saved, on the Messages route alone.
  await expect.poll(() => savedDeclaration(root)).toEqual({ ownRoutes: [protocolRoute("anthropic-messages")] });
});

test("ticking another protocol after the list was read retires the list", async ({ mount, page }) => {
  await using root = await boxRoot();
  const dialog = await openCustomDraft(root, page, mount);
  await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
  const option = dialog.getByRole("option", { name: new RegExp(MODEL, "u") });
  await expect(option).toBeVisible();
  await dialog.getByRole("button", { name: OWN_SERVER_COPY.more, exact: true }).click();
  await protocolSwitch(dialog, "anthropic-messages").click();
  // The list was read for the draft as it stood; a different server statement is a different draft.
  await expect(option).toHaveCount(0);
});

test("a Custom draft asks four things, and the rest waits under a collapsed More", async ({ mount, page }) => {
  await using root = await boxRoot();
  const dialog = await openCustomDraft(root, page, mount);
  await expect(dialog.getByLabel(CONNECTION_SERVER_URL_FIELD_NAME, { exact: true })).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: OWN_SERVER_COPY.serverType, exact: true })).toBeVisible();
  await expect(dialog.getByLabel(API_KEY_OPTIONAL_FIELD_NAME, { exact: true })).toBeVisible();
  await expect(dialog.getByText(MODEL_FIELD_NAME, { exact: true }).first()).toBeVisible();
  const more = dialog.getByRole("button", { name: OWN_SERVER_COPY.more, exact: true });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  const folded = [
    dialog.getByLabel(CONNECTION_HEADERS_FIELD_NAME, { exact: true }),
    dialog.getByLabel(CONNECTION_LABEL_FIELD_NAME, { exact: true }),
    protocolSwitch(dialog, "chat-completions"),
  ];
  for (const field of folded) {
    await expect(field).toBeHidden();
  }
  // The control: the same fields are there, under More.
  await more.click();
  for (const field of folded) {
    await expect(field).toBeVisible();
  }
});

test("a refusal on a field under a closed More opens More on it", async ({ mount, page }) => {
  await using root = await boxRoot();
  const dialog = await openCustomDialog(root, page, mount);
  const more = dialog.getByRole("button", { name: OWN_SERVER_COPY.more, exact: true });
  await more.click();
  await protocolSwitch(dialog, "chat-completions").click();
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await dialog.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(dialog.getByText(OWN_SERVER_COPY.noProtocol)).toBeVisible();
  await expect(protocolSwitch(dialog, "chat-completions")).not.toBeChecked();
});

test("a list that detects the server as vLLM pre-selects it, with its protocols, and the model list stays usable", async ({ mount, page }) => {
  await using root = await boxRoot(vllmBox);
  const vllm = serverTypeRowOf(VLLM_PROVIDER_ID);
  if (vllm === undefined) {
    throw new Error("No vLLM server type");
  }
  const dialog = await openCustomDraft(root, page, mount);
  const serverType = dialog.getByRole("combobox", { name: OWN_SERVER_COPY.serverType, exact: true });
  // Nothing has been listed, so nothing is detected yet.
  await expect(serverType).toHaveText(OWN_SERVER_COPY.basics);
  await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
  await expect(serverType).toHaveText(providerDisplayLabel(vllm));
  await dialog.getByRole("option", { name: new RegExp(MODEL, "u") }).click();
  await dialog.getByRole("button", { name: OWN_SERVER_COPY.more, exact: true }).click();
  await expect(protocolSwitch(dialog, "responses")).toBeChecked();
  await dialog.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  // Detected, not picked: the connection states no type, and the editor reads it as detected.
  await expect.poll(async () => (await (await root.internalCallerFor(root.ownerId)).connection.list()).some((row) => row.providerId === CUSTOM)).toBe(true);
  expect((await savedDeclaration(root))?.serverType).toBeUndefined();
  const caller = await root.internalCallerFor(root.ownerId);
  const saved = (await caller.connection.list()).find((row) => row.providerId === CUSTOM);
  const read = saved === undefined ? undefined : await caller.connection.capabilities({ connectionId: saved.id, reach: "full" });
  expect(read !== undefined && "behavedAs" in read ? read.behavedAs : undefined).toMatchObject({ source: "detected", providerId: VLLM_PROVIDER_ID });
  // The editor, mounted on the saved connection, says the type was detected and names it. The limits prompt the save raises
  // is answered first.
  await page.getByRole("dialog").getByRole("button", { name: CONNECTION_LIMITS_KEEP_NAME, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: DIALOG_VERBS.close, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .locator('[data-slot="list-row-body"]')
    .filter({ hasText: /served-model/u })
    .click();
  await expect(page.locator('[data-slot="connection-editor-detected"]')).toHaveText(
    `${BEHAVED_AS_LABELS.detected}: ${providerDisplayLabel(serverRowOrThrow())}`,
  );
});

test("a server type the user picked is not replaced by the one the list detects", async ({ mount, page }) => {
  await using root = await boxRoot(vllmBox);
  const dialog = await openCustomDraft(root, page, mount);
  const serverType = dialog.getByRole("combobox", { name: OWN_SERVER_COPY.serverType, exact: true });
  await serverType.click();
  await page.getByRole("option", { name: OWN_SERVER_COPY.basics, exact: true }).click();
  await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
  // The list answered, and the model picker holds it: detection ran and the user's own pick stayed.
  await expect(dialog.getByRole("option", { name: new RegExp(MODEL, "u") })).toBeVisible();
  await expect(serverType).toHaveText(OWN_SERVER_COPY.basics);
});

test("a vLLM behind a model proxy is pre-selected once its model is picked", async ({ mount, page }) => {
  await using root = await boxRoot(llamaSwapBox);
  const vllm = serverTypeRowOf(VLLM_PROVIDER_ID);
  if (vllm === undefined) {
    throw new Error("No vLLM server type");
  }
  const dialog = await openCustomDraft(root, page, mount);
  const serverType = dialog.getByRole("combobox", { name: OWN_SERVER_COPY.serverType, exact: true });
  await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
  await dialog.getByRole("option", { name: new RegExp(MODEL, "u") }).click();
  await expect(serverType).toHaveText(providerDisplayLabel(vllm));
});

/** The browser's answer to the draft's detection read for `model`: the response itself, so a test waits on what reached the page. */
function detectionAnswer(page: Page, model: string): Promise<Response> {
  return page.waitForResponse(
    (response) => response.url().includes("connection.draftCatalogModels") && (response.request().postData() ?? "").includes(`"model":"${model}"`),
  );
}

for (const [name, lateAnswer] of [
  ["its answer is late", true],
  ["its answer is first", false],
] as const) {
  test(`the server type follows the model picked last when the first pick's detection ${name}`, async ({ mount, page }) => {
    const gate = Promise.withResolvers<void>();
    const held = lateAnswer ? gate.promise : Promise.resolve();
    await using root = await boxRoot(twoLaneBox(held));
    const dialog = await openCustomDraft(root, page, mount);
    const serverType = dialog.getByRole("combobox", { name: OWN_SERVER_COPY.serverType, exact: true });
    await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
    const loaded = detectionAnswer(page, MODEL);
    const stopped = detectionAnswer(page, STOPPED_MODEL);
    await dialog.getByRole("option", { name: new RegExp(MODEL, "u") }).click();
    await dialog.getByRole("option", { name: new RegExp(STOPPED_MODEL, "u") }).click();
    gate.resolve();
    // Both answers have reached the browser before the type is read, so the loaded lane's late answer has had its chance to win.
    const answer = await loaded;
    await stopped;
    // Positive control: the loaded lane's read finished inside the server's read deadline and named vLLM, so only the draft's
    // gate on a stale pick keeps it from setting the type.
    expect(await answer.text()).toContain(`"detectedServer":"${VLLM_PROVIDER_ID}"`);
    await page.evaluate(() => new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(settled))));
    await expect(serverType).toHaveText(OWN_SERVER_COPY.basics);
  });
}

/** The box's name resolves to a public address until `refuse.now` is set; from then, once `held` settles, it resolves to a private one,
 *  so a read dialled then is refused for the address it was asked about. */
function refusedOnceAsked(held: Promise<void>, refuse: { now: boolean }): (hostname: string) => Promise<string[]> {
  return async (hostname) => {
    if (!refuse.now) {
      return await boxResolver(hostname);
    }
    await held;
    return ["10.0.0.5"];
  };
}

for (const [name, moved, marked] of [
  ["a detection refused after the user changed the address does not mark the new address refused", true, false],
  // The control: the same refusal marks the field while the address is still the one it was asked about.
  ["a detection refused for the address still in the draft marks it refused", false, true],
] as const) {
  test(name, async ({ mount, page }) => {
    const gate = Promise.withResolvers<void>();
    const refuse = { now: false };
    await using root = await boxRoot(llamaSwapBox, refusedOnceAsked(gate.promise, refuse));
    const dialog = await openCustomDraft(root, page, mount);
    const url = dialog.getByLabel(CONNECTION_SERVER_URL_FIELD_NAME, { exact: true });
    await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
    const answered = detectionAnswer(page, MODEL);
    refuse.now = true;
    await dialog.getByRole("option", { name: new RegExp(MODEL, "u") }).click();
    if (moved) {
      await url.fill(OTHER_URL);
    }
    gate.resolve();
    await answered;
    await page.evaluate(() => new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(settled))));
    expect((await url.getAttribute("aria-invalid")) === "true").toBe(marked);
  });
}

for (const [name, moved, marked] of [
  ["a List models read refused after the user changed the address does not mark the new address refused", true, false],
  // The control: the same refusal marks the field while the address is still the one it was asked about.
  ["a List models read refused for the address still in the draft marks it refused", false, true],
] as const) {
  test(name, async ({ mount, page }) => {
    const gate = Promise.withResolvers<void>();
    const refuse = { now: true };
    await using root = await boxRoot(llamaSwapBox, refusedOnceAsked(gate.promise, refuse));
    const dialog = await openCustomDraft(root, page, mount);
    const url = dialog.getByLabel(CONNECTION_SERVER_URL_FIELD_NAME, { exact: true });
    const answered = page.waitForResponse(
      (response) => response.url().includes("connection.draftCatalogModels") && !(response.request().postData() ?? "").includes('"model":'),
    );
    await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
    if (moved) {
      await url.fill(OTHER_URL);
    }
    gate.resolve();
    await answered;
    await page.evaluate(() => new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(settled))));
    expect((await url.getAttribute("aria-invalid")) === "true").toBe(marked);
  });
}

for (const [name, moved, marked] of [
  ["a save refused after the user changed the address does not mark the new address refused", true, false],
  // The control: the same refusal marks the field while the address is still the one the save asked about.
  ["a save refused for the address still in the draft marks it refused", false, true],
] as const) {
  test(name, async ({ mount, page }) => {
    const gate = Promise.withResolvers<void>();
    const refuse = { now: false };
    await using root = await boxRoot(llamaSwapBox, refusedOnceAsked(gate.promise, refuse));
    const dialog = await openCustomDialog(root, page, mount);
    const url = dialog.getByLabel(CONNECTION_SERVER_URL_FIELD_NAME, { exact: true });
    const requested = page.waitForRequest((request) => request.url().includes("connection.create"));
    const answered = page.waitForResponse((response) => response.url().includes("connection.create"));
    refuse.now = true;
    await dialog.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
    await requested;
    if (moved) {
      await url.fill(OTHER_URL);
    }
    gate.resolve();
    await answered;
    await page.evaluate(() => new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(settled))));
    expect((await url.getAttribute("aria-invalid")) === "true").toBe(marked);
  });
}

test("a Custom draft with no saved key asks for the key once, and List models says what it waits for until the address is typed", async ({ mount, page }) => {
  await using root = await boxRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  const provider = (await caller.connection.providersAvailable()).find((entry) => entry.provider.id === CUSTOM)?.provider;
  if (provider === undefined) {
    throw new Error(`The root offers no ${CUSTOM} provider`);
  }
  await routeTrpc(page, serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...READS]));
  await mount<typeof ConnectionsListStory>(STORY, {});
  await page.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: CONNECTION_PROVIDER_FIELD_NAME, exact: true }).click();
  await page
    .getByRole("option", { name: providerDisplayLabel(provider) })
    .first()
    .click();
  // Positive control: the key field is drawn, so the missing choice of a saved key is the form's own.
  await expect(dialog.getByLabel(/^API key/u)).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: SAVED_KEY_FIELD_NAME, exact: true })).toHaveCount(0);
  const list = dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true });
  await expect(list).toHaveAccessibleDescription(LIST_MODELS_NEEDS_URL);
  await dialog.getByLabel(CONNECTION_SERVER_URL_FIELD_NAME, { exact: true }).fill(BOX_URL);
  await expect(list).not.toHaveAccessibleDescription(LIST_MODELS_NEEDS_URL);
});

test("behind a proxy whose model is not loaded the dialog says why the server was not recognised", async ({ mount, page }) => {
  await using root = await boxRoot(twoLaneBox(Promise.resolve()));
  const dialog = await openCustomDraft(root, page, mount);
  await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
  await expect(dialog.locator('[data-slot="add-connection-model-not-loaded"]')).toHaveCount(0);
  await dialog.getByRole("option", { name: new RegExp(STOPPED_MODEL, "u") }).click();
  await expect(dialog.getByText(OWN_SERVER_COPY.modelNotLoaded, { exact: true })).toBeVisible();
});

test("a server that is not a proxy is asked about once, not again for each model picked", async ({ mount, page }) => {
  const asked: string[] = [];
  const counting: typeof fetch = (input, init) => {
    const url = new URL(new Request(input, init).url);
    if (url.pathname === "/props") {
      asked.push(url.pathname);
    }
    return vllmBox(input, init);
  };
  const reads: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("connection.draftCatalogModels")) {
      reads.push(request.url());
    }
  });
  await using root = await boxRoot(counting);
  const dialog = await openCustomDraft(root, page, mount);
  await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
  // Positive control: the listing did identify the server, so the probes ran once.
  await expect(dialog.getByRole("combobox", { name: OWN_SERVER_COPY.serverType, exact: true })).toHaveText(providerDisplayLabel(serverRowOrThrow()));
  await dialog.getByRole("option", { name: new RegExp(MODEL, "u") }).click();
  // A pick that asked again would have sent its read by the time the page has painted twice.
  await page.evaluate(() => new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(settled))));
  expect(reads).toHaveLength(1);
  expect(asked).toHaveLength(1);
});

function serverRowOrThrow(): NonNullable<ReturnType<typeof serverTypeRowOf>> {
  const row = serverTypeRowOf(VLLM_PROVIDER_ID);
  if (row === undefined) {
    throw new Error("No vLLM server type");
  }
  return row;
}

test("on a phone the dialog's close button never lies over a field the body scrolled under it", async ({ mount, page }) => {
  await page.setViewportSize({ width: 390, height: 520 });
  await using root = await boxRoot(vllmBox);
  const dialog = await openCustomDraft(root, page, mount);
  await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
  const close = dialog.getByRole("button", { name: DIALOG_VERBS.close, exact: true });
  const serverType = dialog.getByRole("combobox", { name: OWN_SERVER_COPY.serverType, exact: true });
  // Scroll the field to the very top of the body, where the close button sits.
  await serverType.evaluate((node) => node.scrollIntoView({ block: "start" }));
  const [closeBox, fieldBox] = await Promise.all([close.boundingBox(), serverType.boundingBox()]);
  if (closeBox === null || fieldBox === null) {
    throw new Error("the close button or the field is not on screen");
  }
  const apart =
    closeBox.y + closeBox.height <= fieldBox.y ||
    fieldBox.y + fieldBox.height <= closeBox.y ||
    closeBox.x + closeBox.width <= fieldBox.x ||
    fieldBox.x + fieldBox.width <= closeBox.x;
  expect(apart).toBe(true);
});
