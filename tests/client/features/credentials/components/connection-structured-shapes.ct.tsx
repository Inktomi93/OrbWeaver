// @subject packages/client/src/features/credentials/lib/connection-capability-fact-model.ts
// A route states which structured carriers it accepts, a set and not a yes or no. The editor's row reads the route's
// own shapes, and an override writes a set the server's declaration schema takes: a boolean there was refused, so a
// connection could not save any answer for this row.

import { builtinProvider, providerIdSchema, STRUCTURED_SHAPES } from "@orb/contracts/inference";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import {
  CONNECTION_EDITOR_TIER_TITLES,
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
const STRUCTURED_ROW = "generation.output.structured";
// The router lists `structured_outputs` for this model, which its advertised tier reads as a native schema carrier.
const CARRIES_SCHEMA = ["schema"] as const;
// A route that accepts a schema and a JSON object, spelled in the order the shape tuple lists them.
const OVERRIDE_TO = ["json-object", "schema"] as const;
const OWN_LABEL = "Own structured box";
const namePrefix = (spelled: string): RegExp => new RegExp(`^${RegExp.escape(spelled.trim())}`, "u");

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

/** The router's model list: one chat row that states a structured-outputs parameter. */
function routerWire(): typeof fetch {
  const router = builtinProvider(providerIdSchema.parse("openrouter"));
  if (router?.baseUrl === undefined) {
    throw new Error("the structured-shapes CT needs the hosted OpenRouter row");
  }
  const origin = new URL(router.baseUrl).origin;
  return (input, init) => {
    const url = new URL(new Request(input, init).url);
    const row = {
      id: MODEL,
      name: "Structured witness",
      ["context_length"]: 128_000,
      architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
      pricing: { prompt: "0.000001", completion: "0.000002" },
      ["supported_parameters"]: ["structured_outputs"],
    };
    return Promise.resolve(Response.json({ object: "list", data: url.origin === origin && !url.searchParams.has("output_modalities") ? [row] : [] }));
  };
}

const rowAt = (page: Page, path: string): Locator => page.locator(`[data-fact="${path}"]`);

test("a schema-capable route reads its shape, and an override of the shape saves and reads back", async ({ mount, page }) => {
  const providerFetch = routerWire();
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
  await mount<typeof ConnectionActionGroupsStory>(STORY, { width: 390, appearance: appearanceSettingsSchema.parse({}) });
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();

  // The route's own shapes, in words, and not the "no" a boolean reading gave a list.
  const row = rowAt(page, STRUCTURED_ROW);
  await expect(row.getByText(structuredShapesLabel(CARRIES_SCHEMA), { exact: true })).toBeVisible();
  await expect(row).not.toContainText(structuredShapesLabel([]));

  // The editor offers every set the shapes allow (a route may accept several carriers), the empty one included.
  await row.getByRole("button", { name: namePrefix(factOverrideName("")) }).click();
  const choice = row.getByRole("combobox");
  await expect(choice).toHaveText(STRUCTURED_SHAPE_LABELS.schema);
  await choice.click();
  for (const offered of [[], ...STRUCTURED_SHAPES.map((shape) => [shape])]) {
    await expect(page.getByRole("option", { name: structuredShapesLabel(offered), exact: true })).toBeVisible();
  }
  await page.getByRole("option", { name: structuredShapesLabel(OVERRIDE_TO), exact: true }).click();
  await row.getByRole("button", { name: namePrefix(factSaveName("")) }).click();

  // The write went through `connection.update` and the stored declaration reads back as the set that was chosen.
  await expect
    .poll(async () => new Set((await caller.connection.get({ connectionId: created.id })).declared?.generation?.output?.structured))
    .toEqual(new Set(OVERRIDE_TO));
  await expect(row.getByText(structuredShapesLabel(OVERRIDE_TO), { exact: true })).toBeVisible();
  await expect(row).toHaveAttribute("data-overridden", "true");
  await expect(row.getByRole("textbox", { name: factYourValueName("") })).toHaveCount(0);
});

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
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: OWN_LABEL }).click();
  await page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") }).click();

  const row = rowAt(page, STRUCTURED_ROW);
  await expect(row.getByText(structuredShapesLabel(OVERRIDE_TO), { exact: true })).toBeVisible();
  await expect(row).toHaveAttribute("data-overridden", "true");
  // Neither carrier is dropped to a yes or a no: both names are in the one reading.
  for (const shape of OVERRIDE_TO) {
    await expect(row.getByText(STRUCTURED_SHAPE_LABELS[shape])).toBeVisible();
  }
});
