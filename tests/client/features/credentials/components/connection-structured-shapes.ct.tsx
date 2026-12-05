// @subject packages/client/src/features/credentials/lib/connection-capability-fact-model.ts
// A route states which structured carriers it accepts, a set and not a yes or no. The editor's row reads the route's
// own shapes, and an override chooses carriers through a multiple select and writes a set the server's declaration
// schema takes. A row the resolver explains names the source the explain block names, and an unstated row opens on
// no answer.

import { factRowId } from "@orb/client/lib";
import { builtinProvider, providerIdSchema, STRUCTURED_SHAPES } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import {
  CONNECTION_EDITOR_TIER_TITLES,
  CONNECTION_EXPLAIN_SOURCES,
  FACT_CHOSEN_HINT,
  FACT_NAMES,
  FACT_SET_PLACEHOLDER,
  factOverrideName,
  factSaveName,
  factYourValueName,
  STRUCTURED_SHAPE_LABELS,
  structuredShapesLabel,
} from "#client/features/credentials/lib/credentials-names.ts";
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
const LABEL = "Hosted structured row";
const MODEL = "vendor/structured-model";
// Two Claude rows on the router that the resolver decides from different sources. The curated Claude row states the schema
// carrier; the router's list outranks the curated row where it states the parameter itself.
const CLAUDE_CASES = [
  { label: "Hosted Claude curated row", model: "anthropic/claude-curated-witness", parameters: ["temperature"], decidedBy: "curated" },
  { label: "Hosted Claude listed row", model: "anthropic/claude-listed-witness", parameters: ["temperature", "structured_outputs"], decidedBy: "advertised" },
] as const;
const STRUCTURED_ROW = factRowId(["generation", "output", "structured"]);
// The router lists `structured_outputs` for this model, which its advertised tier reads as a native schema carrier.
const CARRIES_SCHEMA = ["schema"] as const;
// A route that accepts a schema and a JSON object, spelled in the order the shape tuple lists them.
const OVERRIDE_TO = ["json-object", "schema"] as const;
const OWN_LABEL = "Own structured box";
const UNSTATED_LABEL = "Own unstated box";
const namePrefix = (spelled: string): RegExp => new RegExp(`^${RegExp.escape(spelled.trim())}`, "u");

/** The router's model list: one chat row per id, stating a structured-outputs parameter only where `parameters` names it. */
function routerWire(models: readonly { readonly id: string; readonly parameters: readonly string[] }[]): typeof fetch {
  const router = builtinProvider(providerIdSchema.parse("openrouter"));
  if (router?.baseUrl === undefined) {
    throw new Error("the structured-shapes CT needs the hosted OpenRouter row");
  }
  const origin = new URL(router.baseUrl).origin;
  return (input, init) => {
    const url = new URL(new Request(input, init).url);
    const rows = models.map((model) => ({
      id: model.id,
      name: "Structured witness",
      ["context_length"]: 128_000,
      architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
      pricing: { prompt: "0.000001", completion: "0.000002" },
      ["supported_parameters"]: model.parameters,
    }));
    return Promise.resolve(Response.json({ object: "list", data: url.origin === origin && !url.searchParams.has("output_modalities") ? rows : [] }));
  };
}

const rowAt = (page: Page, path: string): Locator => page.locator(`[data-fact="${path}"]`);

async function openAdvanced(page: Page, label: string): Promise<void> {
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: label }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();
}

const WIDTHS = [
  { name: "phone at 390", width: 390, viewport: { width: 390, height: 844 }, touch: true },
  { name: "phone at 430", width: 430, viewport: { width: 430, height: 932 }, touch: true },
  { name: "desktop", width: 1280, viewport: { width: 1280, height: 800 }, touch: false },
] as const;

for (const layout of WIDTHS) {
  test.describe(layout.name, () => {
    test.use({ viewport: layout.viewport, isMobile: layout.touch, hasTouch: layout.touch });

    test("the carriers are one multiple select with every option in view, and a two-carrier override saves and reads back", async ({ mount, page }) => {
      const providerFetch = routerWire([{ id: MODEL, parameters: ["structured_outputs"] }]);
      await using root = await createServerHarness({
        secretBoxKey: Buffer.alloc(32, 17),
        startJobs: false,
        providerFetch,
        networkExecution: { fetch: providerFetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
      });
      const caller = await root.internalCallerFor(root.ownerId);
      const credential = await caller.credentials.add({ provider: "openrouter", key: "synthetic-structured-key" });
      const created = await caller.connection.create({ providerId: "openrouter", credentialId: credential.id, baseUrl: null, model: MODEL, label: LABEL });
      await caller.connection.update({ connectionId: created.id, patch: { modelCheck: "listed" } });
      await routeTrpc(page, serveCorpusProcedures(caller, READS));
      await mount<typeof ConnectionActionGroupsStory>(STORY, { width: layout.width, appearance: appearanceSettingsSchema.parse({}) });
      await openAdvanced(page, LABEL);

      // The route's own shapes, in words, and not the "no" a boolean reading gave a list.
      const row = rowAt(page, STRUCTURED_ROW);
      await expect(row.getByText(structuredShapesLabel(CARRIES_SCHEMA), { exact: true })).toBeVisible();
      await expect(row).not.toContainText(structuredShapesLabel([]));

      // A stated set opens with its carrier chosen and nothing to save until it changes.
      await row.getByRole("button", { name: namePrefix(factOverrideName("")) }).click();
      const choice = row.getByRole("combobox");
      const save = row.getByRole("button", { name: namePrefix(factSaveName("")) });
      await expect(choice).toHaveText(STRUCTURED_SHAPE_LABELS.schema);
      await expect(save).toBeDisabled();
      await expect(row.getByText(FACT_CHOSEN_HINT, { exact: true })).toBeVisible();

      // Every carrier is an option, each wholly inside the viewport, and the one stated is the only one checked.
      await choice.click();
      const list = page.getByRole("listbox", { name: factYourValueName(FACT_NAMES.structuredOutput) });
      const options = list.getByRole("option");
      await expect(options).toHaveCount(STRUCTURED_SHAPES.length);
      for (const shape of STRUCTURED_SHAPES) {
        const option = list.getByRole("option", { name: STRUCTURED_SHAPE_LABELS[shape], exact: true });
        await expect(option).toBeInViewport({ ratio: 1 });
        await expect(option).toHaveAttribute("aria-selected", shape === "schema" ? "true" : "false");
      }

      // Choosing a second carrier keeps the list open, so several carriers are chosen in one visit.
      await list.getByRole("option", { name: STRUCTURED_SHAPE_LABELS["json-object"], exact: true }).click();
      await expect(options.first()).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(options).toHaveCount(0);
      await expect(choice).toHaveText(structuredShapesLabel(OVERRIDE_TO));
      await expect(save).toBeEnabled();
      await save.click();

      // The write went through `connection.update` and the stored declaration reads back as the set that was chosen.
      await expect
        .poll(async () => new Set((await caller.connection.get({ connectionId: created.id })).declared?.generation?.output?.structured))
        .toEqual(new Set(OVERRIDE_TO));
      await expect(row.getByText(structuredShapesLabel(OVERRIDE_TO), { exact: true })).toBeVisible();
      await expect(row).toHaveAttribute("data-overridden", "true");
    });
  });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("a route that accepts several carriers reads every one of them, in either order", async ({ mount, page }) => {
    await using root = await createServerHarness({ secretBoxKey: Buffer.alloc(32, 17), startJobs: false });
    const caller = await root.internalCallerFor(root.ownerId);
    await caller.connection.create({
      providerId: "vllm",
      credentialId: null,
      baseUrl: "http://127.0.0.1:8000/v1",
      model: "own-structured-model",
      label: OWN_LABEL,
      declared: { kind: "generation", features: { detectServer: false }, generation: { output: { structured: ["schema", "json-object"] } } },
    });
    await routeTrpc(page, serveCorpusProcedures(caller, READS));
    await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
    await openAdvanced(page, OWN_LABEL);

    const row = rowAt(page, STRUCTURED_ROW);
    await expect(row.getByText(structuredShapesLabel(OVERRIDE_TO), { exact: true })).toBeVisible();
    await expect(row).toHaveAttribute("data-overridden", "true");
    // Neither carrier is dropped to a yes or a no: both names are in the one reading.
    for (const shape of OVERRIDE_TO) {
      await expect(row.getByText(STRUCTURED_SHAPE_LABELS[shape])).toBeVisible();
    }
  });

  test("an unstated row opens on no answer chosen and cannot save until a carrier changes", async ({ mount, page }) => {
    await using root = await createServerHarness({ secretBoxKey: Buffer.alloc(32, 17), startJobs: false });
    const caller = await root.internalCallerFor(root.ownerId);
    const created = await caller.connection.create({
      providerId: "vllm",
      credentialId: null,
      baseUrl: "http://127.0.0.1:8000/v1",
      model: "own-unstated-model",
      label: UNSTATED_LABEL,
      declared: { kind: "generation", features: { detectServer: false } },
    });
    await routeTrpc(page, serveCorpusProcedures(caller, READS));
    await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
    await openAdvanced(page, UNSTATED_LABEL);

    const row = rowAt(page, STRUCTURED_ROW);
    await row.getByRole("button", { name: namePrefix(factOverrideName("")) }).click();
    const choice = row.getByRole("combobox");
    const save = row.getByRole("button", { name: namePrefix(factSaveName("")) });
    // Nothing is preselected: an editor opened on "no" offered a save that stated nothing new.
    await expect(choice).toHaveText(FACT_SET_PLACEHOLDER);
    await expect(save).toBeDisabled();
    await choice.click();
    await expect(page.getByRole("option", { selected: true })).toHaveCount(0);

    // A choice is a change and enables Save; taking it back returns to what the row opened on.
    const schema = page.getByRole("option", { name: STRUCTURED_SHAPE_LABELS.schema, exact: true });
    await schema.click();
    await expect(save).toBeEnabled();
    await schema.click();
    await expect(save).toBeDisabled();
    await schema.click();
    await page.keyboard.press("Escape");
    await save.click();
    await expect.poll(async () => (await caller.connection.get({ connectionId: created.id })).declared?.generation?.output?.structured).toEqual(["schema"]);
  });

  test("a structured value names the same source in the row and in the explain block, whichever source decided it", async ({ mount, page }) => {
    const providerFetch = routerWire(CLAUDE_CASES.map(({ model, parameters }) => ({ id: model, parameters })));
    await using root = await createServerHarness({
      secretBoxKey: Buffer.alloc(32, 17),
      startJobs: false,
      providerFetch,
      networkExecution: { fetch: providerFetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    });
    const caller = await root.internalCallerFor(root.ownerId);
    const credential = await caller.credentials.add({ provider: "openrouter", key: "synthetic-claude-key" });
    for (const { label, model } of CLAUDE_CASES) {
      const created = await caller.connection.create({ providerId: "openrouter", credentialId: credential.id, baseUrl: null, model, label });
      await caller.connection.update({ connectionId: created.id, patch: { modelCheck: "listed" } });
    }
    await routeTrpc(page, serveCorpusProcedures(caller, READS));

    for (const { label, decidedBy } of CLAUDE_CASES) {
      await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
      await openAdvanced(page, label);

      const explained = page.locator('[data-slot="connection-explain"]');
      const explainedSource = (fact: string): Locator => explained.locator(`[data-fact="${fact}"] [data-slot="connection-explain-source"]`);
      // The resolver's own winner, and the row naming that same source in its words.
      await expect(explainedSource("structured")).toHaveText(CONNECTION_EXPLAIN_SOURCES[decidedBy]);
      await expect(rowAt(page, STRUCTURED_ROW).getByText(CONNECTION_EXPLAIN_SOURCES[decidedBy], { exact: true })).toBeVisible();

      // Every Advanced row the block explains names the source the block names for that fact.
      const rowsOfFact = {
        window: [factRowId(["generation", "context", "window"])],
        maxOutput: [factRowId(["generation", "output", "maxTokens", "max"])],
        tools: [factRowId(["generation", "tools"])],
        structured: [STRUCTURED_ROW],
        reasoning: [factRowId(["generation", "reasoning", "enabled"]), factRowId(["generation", "reasoning", "mode"])],
      } as const;
      for (const [fact, paths] of Object.entries(rowsOfFact)) {
        const source = (await explainedSource(fact).textContent()) ?? "";
        expect(source, `the explain block names a source for ${fact}`).not.toBe("");
        for (const path of paths) {
          await expect(rowAt(page, path), `${path} names the source of ${fact}`).toContainText(source);
        }
      }
    }
  });
});
