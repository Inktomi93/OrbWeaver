// @subject packages/client/src/features/credentials/components/connection-fact-rows.tsx
// The connection editor's own-server rows and the fact editor around them: the sampler envelope and antislop proxy are
// switches that write the connection's declared quirks and say what the server needs, the envelope is offered wherever the
// server says a route of the connection spells the sampler body (any own server's chat route, a custom one included) and
// nowhere else, a typed value that is no number is refused where it is typed and kept, a connection with no
// vector space is never held for a rebuild confirm, and Esc leaves the open editor. The own-server heading is a named group
// holding exactly the features a paid row never sends, set apart from the row above it, its switches described by what
// they need; the antislop row's pointer moves focus to the phrase form row; an unset choice opens with nothing chosen;
// an enum fact's editor offers each option by its plain name, the two replay rows say what unset means and offer their
// answers in plain words, and every fact row's value starts at one left edge across all the pane's fact lists at both
// width ends.

import { factRowId } from "@orb/client/lib";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  declaredRouteOf,
  MODEL_INFO_APIS,
  OWN_SERVER_FEATURES,
  PROVIDER_ITEM_REPLAYS,
  REASONING_ITEM_REPLAYS,
  VLLM_PROVIDER_ID,
  WIRE,
} from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import {
  CONNECTION_EDITOR_TIER_TITLES,
  CONNECTION_ROUTE_FIELD_NAME,
  DECLARED_FACTS_LABEL,
  ENDPOINT_QUIRKS_LABEL,
  FACT_CHOOSE_PLACEHOLDER,
  FACT_NAMES,
  factGoToName,
  factOverrideName,
  factSaveName,
  factYourValueName,
} from "#client/features/credentials/lib/credentials-names.ts";
import {
  ANTISLOP_NAME,
  ANTISLOP_NEEDS,
  BANNED_PHRASES_FORM_NAME,
  BANNED_PHRASES_FORM_NEEDS,
  FACT_GROUP_LABELS,
  PROVIDER_ITEM_REPLAY_LABELS,
  REASONING_ITEM_REPLAY_LABELS,
  REPLAY_UNSET,
  SAMPLER_ENVELOPE_NEEDS,
} from "#client/lib/endpoint-feature-leaves.ts";
import { declaredRouteLabel, MODEL_INFO_API_LABELS } from "#client/lib/provider-labels.ts";
import type { ConnectionActionGroupsStory } from "./_connection-action-groups-stories.tsx";

/** The route a vLLM connection resolves on, where the editor states a route fact. */
const VLLM_CHAT_ROUTE = { wire: "openai-compat", api: "chat-completions", path: null } as const;
const VLLM_RESPONSES_ROUTE = { wire: "openai-compat", api: "responses", path: null } as const;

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
] as const;
const VLLM_LABEL = "Own vLLM box";
const OLLAMA_LABEL = "Own Ollama box";
const LLAMA_CPP_LABEL = "Own llama.cpp box";
const DEADLINE_MS = 45_000;
// A row is addressed by its path in the connection's declared block, which is the contract's own key.
const ENVELOPE_ROW = factRowId(["features", "samplerEnvelope"]);
const ANTISLOP_ROW = factRowId(["features", "antislop"]);
const DEADLINE_ROW = factRowId(["features", "requestTimeoutMs"]);
const PHRASE_FORM_ROW = factRowId(["features", "bannedStringsSpelling"]);
const MODEL_INFO_ROW = factRowId(["features", "modelInfoApi"]);
const OWN_SERVER_GROUP = FACT_GROUP_LABELS["own-server"];
const SWITCH_ROWS = [
  { row: ENVELOPE_ROW, needs: SAMPLER_ENVELOPE_NEEDS },
  { row: ANTISLOP_ROW, needs: ANTISLOP_NEEDS },
] as const;
// Each control's accessible name opens with the verb its production grammar spells; the fact's own name follows.
const CUSTOM_LABEL = "Custom box";
const namePrefix = (spelled: string): RegExp => new RegExp(`^${RegExp.escape(spelled.trim())}`, "u");
const nameSuffix = (spelled: string): RegExp => new RegExp(`${RegExp.escape(spelled.trim())}$`, "u");

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const rowAt = (page: Page, path: string): Locator => page.locator(`[data-fact="${path}"]`);
// Whole row inside the visible viewport: a row can hold focus while the pane's scroll leaves it off screen.
const inViewport = (row: Locator): Promise<boolean> =>
  row.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return top >= 0 && bottom <= window.innerHeight;
  });
const overrideOf = (row: Locator): Locator => row.getByRole("button", { name: namePrefix(factOverrideName("")) });
const saveOf = (row: Locator): Locator => row.getByRole("button", { name: namePrefix(factSaveName("")) });

async function seed(caller: Caller): Promise<{ readonly vllm: Awaited<ReturnType<Caller["connection"]["create"]>> }> {
  const vllm = await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: VLLM_LABEL,
  });
  await caller.connection.create({ providerId: "ollama", credentialId: null, baseUrl: "http://127.0.0.1:11434/v1", model: "own-model", label: OLLAMA_LABEL });
  return { vllm };
}

async function openAdvanced(page: Page, label: string): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: label }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();
}

test("the envelope and antislop rows are switches that write the declared quirk and say what the server needs", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const { vllm } = await seed(caller);
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, READS),
    ...serveCorpusProcedures(caller, ["connection.update", "connection.embedSpaceChangePreview"]),
  });
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, VLLM_LABEL);

  const envelope = rowAt(page, ENVELOPE_ROW).getByRole("switch");
  const antislop = rowAt(page, ANTISLOP_ROW).getByRole("switch");
  await expect(envelope).not.toBeChecked();
  await expect(antislop).not.toBeChecked();
  // Each row states what the server needs, in view without opening anything, and offers no editor beside the switch.
  for (const { row: path, needs } of SWITCH_ROWS) {
    await expect(rowAt(page, path).getByText(needs, { exact: true })).toBeVisible();
    await expect(overrideOf(rowAt(page, path))).toHaveCount(0);
  }

  await envelope.click();
  await expect(envelope).toBeChecked();
  await expect
    .poll(async () => declaredRouteOf((await caller.connection.get({ connectionId: vllm.id })).declared, VLLM_CHAT_ROUTE)?.features?.samplerEnvelope)
    .toBe("vllm-xargs");
  await antislop.click();
  await expect(antislop).toBeChecked();
  await expect
    .poll(async () => declaredRouteOf((await caller.connection.get({ connectionId: vllm.id })).declared, VLLM_CHAT_ROUTE)?.features?.antislop)
    .toBe(true);

  // Off removes the declaration instead of writing a second value, and the other switch keeps its own.
  await envelope.click();
  await expect(envelope).not.toBeChecked();
  await expect
    .poll(async () => declaredRouteOf((await caller.connection.get({ connectionId: vllm.id })).declared, VLLM_CHAT_ROUTE)?.features?.samplerEnvelope)
    .toBeUndefined();
  expect(declaredRouteOf((await caller.connection.get({ connectionId: vllm.id })).declared, VLLM_CHAT_ROUTE)?.features?.antislop).toBe(true);
});

test("a route fact is written to the route the editor names, the other route keeps its own, and each route offers what it carries", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const { vllm } = await seed(caller);
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, READS),
    ...serveCorpusProcedures(caller, ["connection.update", "connection.embedSpaceChangePreview"]),
  });
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, VLLM_LABEL);

  const picker = page.getByRole("combobox", { name: CONNECTION_ROUTE_FIELD_NAME, exact: true }).first();
  await expect(picker).toHaveText(declaredRouteLabel(VLLM_CHAT_ROUTE));
  await picker.click();
  await page.getByRole("option", { name: declaredRouteLabel(VLLM_RESPONSES_ROUTE), exact: true }).click();
  const envelope = rowAt(page, ENVELOPE_ROW).getByRole("switch");
  await envelope.click();
  await expect(envelope).toBeChecked();
  // The Responses route has no body for the antislop fields to ride, so its rows do not offer the proxy.
  await expect(rowAt(page, ANTISLOP_ROW)).toHaveCount(0);
  const stored = async (route: typeof VLLM_CHAT_ROUTE | typeof VLLM_RESPONSES_ROUTE): Promise<string | undefined> =>
    declaredRouteOf((await caller.connection.get({ connectionId: vllm.id })).declared, route)?.features?.samplerEnvelope;
  await expect.poll(() => stored(VLLM_RESPONSES_ROUTE)).toBe("vllm-xargs");
  expect(await stored(VLLM_CHAT_ROUTE)).toBeUndefined();

  // Back on the chat route the switch reads that route's own statement, which the write left alone, and the proxy is offered.
  await picker.click();
  await page.getByRole("option", { name: declaredRouteLabel(VLLM_CHAT_ROUTE), exact: true }).click();
  await expect(envelope).not.toBeChecked();
  await expect(rowAt(page, ANTISLOP_ROW).getByRole("switch")).toBeVisible();
});

test("a custom server's chat route is offered the envelope, which a server with the same logits processors can use", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "own-model",
    label: CUSTOM_LABEL,
    declared: { server: { detectServer: false } },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, CUSTOM_LABEL);
  await expect(rowAt(page, ENVELOPE_ROW).getByRole("switch")).toBeVisible();
  await expect(rowAt(page, ANTISLOP_ROW).getByRole("switch")).toBeVisible();
});

test("an own server pinned to the Responses protocol is offered the sampler envelope its body carries, and not the antislop proxy it cannot", async ({
  mount,
  page,
}) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: VLLM_LABEL,
    api: "responses",
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, VLLM_LABEL);
  // The positive control: the same list offers the envelope, so an absent antislop row is a decision and not an empty list.
  await expect(rowAt(page, ENVELOPE_ROW).getByRole("switch")).toBeVisible();
  await expect(rowAt(page, ANTISLOP_ROW)).toHaveCount(0);
});

// A declared tokenize endpoint says which endpoint answers counts; it neither hides the envelope from a chat route nor
// decides it.
test("a vLLM row keeps the envelope when its tokenize endpoint is declared otherwise", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "own-model",
    label: VLLM_LABEL,
    declared: {
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { tokenizeApi: "llama-cpp" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { tokenizeApi: "llama-cpp" } },
      ],
    },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, VLLM_LABEL);
  await expect(rowAt(page, ANTISLOP_ROW).getByRole("switch")).toBeVisible();
  await expect(rowAt(page, ENVELOPE_ROW).getByRole("switch")).toBeVisible();
});

test("a llama.cpp row is offered the envelope on its chat route whatever tokenize endpoint it declares", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.create({
    providerId: "llama-cpp",
    credentialId: null,
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "own-model",
    label: LLAMA_CPP_LABEL,
    declared: {
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { tokenizeApi: "vllm" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { tokenizeApi: "vllm" } },
      ],
    },
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, LLAMA_CPP_LABEL);
  await expect(rowAt(page, ANTISLOP_ROW).getByRole("switch")).toBeVisible();
  await expect(rowAt(page, ENVELOPE_ROW).getByRole("switch")).toBeVisible();
});

test("a typed value that is no number is refused where it is typed and kept, and a connection with no embedding role is never held for a rebuild confirm", async ({
  mount,
  page,
}) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const { vllm } = await seed(caller);
  const routes = await routeTrpc(page, {
    ...serveCorpusProcedures(caller, READS),
    ...serveCorpusProcedures(caller, ["connection.update", "connection.embedSpaceChangePreview"]),
  });
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, VLLM_LABEL);
  const row = rowAt(page, DEADLINE_ROW);
  await overrideOf(row).click();
  const field = row.getByRole("textbox", { name: nameSuffix(factYourValueName("")) });
  const save = saveOf(row);

  await field.fill("abc");
  await expect(row.getByRole("alert")).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(field).toHaveValue("abc");
  expect(routes.count("connection.update")).toBe(0);
  expect(routes.count("connection.embedSpaceChangePreview")).toBe(0);
  // A fraction is no whole count of milliseconds, so the schema's own refusal never has to answer it.
  await field.fill("1.5");
  await expect(row.getByRole("alert")).toBeVisible();
  await expect(save).toBeDisabled();

  await field.fill(String(DEADLINE_MS));
  await expect(row.getByRole("alert")).toHaveCount(0);
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(async () => (await caller.connection.get({ connectionId: vllm.id })).declared?.server?.requestTimeoutMs).toBe(DEADLINE_MS);
  // The server's own answer is that this connection has no vector space to rebuild, so nothing held the write.
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("Esc leaves the open editor, Override is unavailable while it is open, and Esc inside an open list closes only the list", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await seed(caller);
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, VLLM_LABEL);

  const row = rowAt(page, DEADLINE_ROW);
  const override = overrideOf(row);
  const field = row.getByRole("textbox", { name: nameSuffix(factYourValueName("")) });
  await override.click();
  await expect(field).toBeVisible();
  await expect(override).toBeDisabled();
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(override).toBeEnabled();
  await expect(override).toBeFocused();

  // A select inside the editor: its first Esc closes its own list, the next leaves the editor.
  const formRow = rowAt(page, PHRASE_FORM_ROW);
  await overrideOf(formRow).click();
  const choice = formRow.getByRole("combobox");
  await choice.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(choice).toBeVisible();
  await choice.press("Escape");
  await expect(choice).toHaveCount(0);
});

test("the own-server options are a group named by its heading, holding exactly the features a paid row never sends, and each switch is described by its value and what it needs", async ({
  mount,
  page,
}) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await seed(caller);
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, VLLM_LABEL);

  // A reader who tabs into a switch hears which block it belongs to: each block is a group its visible label names.
  for (const label of [DECLARED_FACTS_LABEL, ENDPOINT_QUIRKS_LABEL]) {
    await expect(page.getByRole("group", { name: label, exact: true })).toBeVisible();
  }
  const group = page.getByRole("group", { name: OWN_SERVER_GROUP.label, exact: true });
  // The heading says a paid service never receives its rows, so it holds the features the resolver drops there and no other.
  await expect(group.locator("[data-fact]")).toHaveCount(OWN_SERVER_FEATURES.length);
  for (const field of OWN_SERVER_FEATURES) {
    await expect(group.locator(`[data-fact="${factRowId(["features", field])}"]`)).toBeVisible();
  }
  // The control: the phrase form row, which a paid row still sends, is on the list outside the heading.
  await expect(rowAt(page, PHRASE_FORM_ROW)).toBeVisible();
  await expect(group.locator(`[data-fact="${PHRASE_FORM_ROW}"]`)).toHaveCount(0);
  // The switch names itself and says its state; its value and what the server needs are its description.
  for (const { row: path, needs } of SWITCH_ROWS) {
    const toggle = group.locator(`[data-fact="${path}"]`).getByRole("switch");
    await expect(toggle).toHaveAccessibleDescription(new RegExp(`${RegExp.escape(needs)}$`, "u"));
  }
});

// By proximity a heading binds to what it is nearest; one as close to the row above as to its own rows reads as that row's line.
test("the own-server heading sits further from the row above it than rows sit from each other", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await seed(caller);
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, VLLM_LABEL);
  const group = page.getByRole("group", { name: OWN_SERVER_GROUP.label, exact: true });
  await expect(group).toBeVisible();

  const gaps = await group.evaluate((node) => {
    const list = node.previousElementSibling;
    const rows = list === null ? [] : [...list.querySelectorAll('[data-slot="connection-fact-row"]')];
    const [last, beforeLast] = [rows.at(-1), rows.at(-2)];
    if (last === undefined || beforeLast === undefined) {
      return null;
    }
    return {
      heading: node.getBoundingClientRect().top - last.getBoundingClientRect().bottom,
      row: last.getBoundingClientRect().top - beforeLast.getBoundingClientRect().bottom,
    };
  });
  expect(gaps).not.toBeNull();
  expect(gaps?.heading ?? 0).toBeGreaterThan(gaps?.row ?? Number.POSITIVE_INFINITY);
});

// The antislop proxy reads the phrases in the form the phrase form row names, which sits outside the own-server group.
test("the antislop row's pointer to the phrase form row moves focus there, and the phrase form row names the antislop row", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await seed(caller);
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, VLLM_LABEL);

  const phraseForm = rowAt(page, PHRASE_FORM_ROW);
  await expect(phraseForm).not.toBeFocused();
  const pointer = rowAt(page, ANTISLOP_ROW).getByRole("button", { name: factGoToName(BANNED_PHRASES_FORM_NAME), exact: true });
  // The explain block loads above the Advanced rows and pushes them down, so the scroll is judged once its last row has landed.
  await expect(page.locator('[data-slot="connection-explain-row"]').filter({ hasText: FACT_NAMES.tokenCounts })).toBeVisible();
  await pointer.focus();
  // Landing on the row is a scroll as well as a focus move: with the pane back at the top the row is off screen, and the key press brings it in.
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await inViewport(phraseForm)).toBe(false);
  await pointer.press("Enter");
  await expect(phraseForm).toBeFocused();
  await expect.poll(() => inViewport(phraseForm)).toBe(true);
  await expect(phraseForm.getByText(BANNED_PHRASES_FORM_NEEDS, { exact: true })).toContainText(ANTISLOP_NAME);
});

// A Save the user did not choose would state a fact the server never said, and a wrong fact here fails quietly.
test("an unset choice's editor opens with nothing chosen, and Save waits for a choice", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const { vllm } = await seed(caller);
  const routes = await routeTrpc(page, {
    ...serveCorpusProcedures(caller, READS),
    ...serveCorpusProcedures(caller, ["connection.update", "connection.embedSpaceChangePreview"]),
  });
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, VLLM_LABEL);

  const row = rowAt(page, MODEL_INFO_ROW);
  await overrideOf(row).click();
  const choice = row.getByRole("combobox");
  await expect(choice).toHaveText(FACT_CHOOSE_PLACEHOLDER);
  await expect(saveOf(row)).toBeDisabled();
  await choice.click();
  await expect(page.getByRole("option", { selected: true })).toHaveCount(0);
  const [first] = MODEL_INFO_APIS;
  await page.getByRole("option", { name: MODEL_INFO_API_LABELS[first], exact: true }).click();
  // The control: a choice made enables Save, and Save states what was chosen.
  await expect(saveOf(row)).toBeEnabled();
  expect(routes.count("connection.update")).toBe(0);
  await saveOf(row).click();
  await expect.poll(async () => (await caller.connection.get({ connectionId: vllm.id })).declared?.server?.modelInfoApi).toBe(first);
});

test("the model info API row reads its server by name, and its editor offers every reader by name", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  await seed(caller);
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await openAdvanced(page, OLLAMA_LABEL);

  const row = rowAt(page, MODEL_INFO_ROW);
  await expect(row.getByText(MODEL_INFO_API_LABELS.ollama, { exact: true })).toBeVisible();
  await overrideOf(row).click();
  await row.getByRole("combobox").click();
  const options = page.getByRole("option");
  await expect(options).toHaveText(MODEL_INFO_APIS.map((api) => MODEL_INFO_API_LABELS[api]));
});

const REPLAY_ROWS = [
  { row: factRowId(["features", "reasoningItemReplay"]), options: REASONING_ITEM_REPLAYS.map((answer) => REASONING_ITEM_REPLAY_LABELS[answer]) },
  { row: factRowId(["features", "providerItemReplay"]), options: PROVIDER_ITEM_REPLAYS.map((answer) => PROVIDER_ITEM_REPLAY_LABELS[answer]) },
] as const;

for (const { row: path, options } of REPLAY_ROWS) {
  test(`the ${path} row says what unset means, and its editor offers each answer in plain words`, async ({ mount, page }) => {
    await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
    const caller = await root.internalCallerFor(root.ownerId);
    await seed(caller);
    await routeTrpc(page, serveCorpusProcedures(caller, READS));
    await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
    await openAdvanced(page, VLLM_LABEL);

    const row = rowAt(page, path);
    await expect(row.getByText(REPLAY_UNSET, { exact: true })).toBeVisible();
    await overrideOf(row).click();
    await row.getByRole("combobox").click();
    await expect(page.getByRole("option")).toHaveText(options);
  });
}

/** The pane at both width ends: folded to one column, where a value starts at its row's own edge, and on the tracks. */
const EDITOR_WIDTHS = [
  { width: 390, folded: true },
  { width: 960, folded: false },
] as const;

for (const { width, folded } of EDITOR_WIDTHS) {
  test(`at ${String(width)} px every fact row's value starts at one left edge, across every fact list in the pane`, async ({ mount, page }) => {
    await using root = await createServerHarness({ startJobs: false, secretBoxKey: Buffer.alloc(32, 17) });
    const caller = await root.internalCallerFor(root.ownerId);
    await seed(caller);
    await routeTrpc(page, serveCorpusProcedures(caller, READS));
    await mount<typeof ConnectionActionGroupsStory>(STORY, { width, appearance: appearanceSettingsSchema.parse({}) });
    await openAdvanced(page, VLLM_LABEL);
    await expect(rowAt(page, ANTISLOP_ROW)).toBeVisible();

    const edges = await page.locator('[data-slot="connection-fact-row"]').evaluateAll((rows) => {
      const lists = [...document.querySelectorAll('[data-slot="connection-fact-list"]')];
      return rows.map((row) => ({
        row: row.getBoundingClientRect().left,
        value: row.querySelector('[data-slot="connection-fact-value"]')?.getBoundingClientRect().left ?? Number.NaN,
        list: lists.findIndex((list) => list.contains(row)),
      }));
    });
    // The rows come from more than one list: the declared facts, the quirks and the own-server group are separate grids.
    expect(new Set(edges.map((edge) => edge.list)).size).toBeGreaterThan(2);
    expect(new Set(edges.map((edge) => Math.round(edge.value))).size).toBe(1);
    // The control: folded, a value starts at its row's edge; on the tracks, it starts past the name beside it.
    expect(edges.map((edge) => edge.value - edge.row > 1)).toEqual(edges.map(() => !folded));
  });
}
