// @subject packages/client/src/features/credentials/components/model-picker-row.tsx
// @subject packages/client/src/features/credentials/components/model-picker.tsx
// A model whose list announces a shutdown shows the day in the viewer's locale and, where the list names one, the model
// to use instead, on its picker row and again under the field once it is picked. A day already reached reads as retired.
// A model that announces none shows neither.
import { modelListingSchema, OPENROUTER_PROVIDER_ID, providerDisplayLabel, providerIdSchema } from "@orb/contracts/inference";
import { createShellAmbientReads, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { ADD_CONNECTION_NAME, CONNECTION_PROVIDER_FIELD_NAME } from "#client/features/credentials/lib/connections-copy.ts";
import { MODEL_RETIRED_LABEL, MODEL_RETIRES_LABEL, MODEL_SUCCESSOR_LABEL } from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionsListStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsListStory";
const SERVED = ["sessions.me", "connection.list", "connection.listBindings", "credentials.list", "credentials.storageStatus"] as const;
const PUBLIC_CATALOG_PROVIDER = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
// Days far from any run date, so the case reads future and past whatever day it runs. The CT browser renders en-US.
const FUTURE_DAY = "2099-12-31";
const FUTURE_DAY_SHOWN = "Dec 31, 2099";
const PAST_DAY = "2001-01-01";
const PAST_DAY_SHOWN = "Jan 1, 2001";
const SUCCESSOR = "vendor/replacement-model";
const BARE = { contextLength: null, inputModalities: [], supportedParameters: [] };
const CATALOG = modelListingSchema.parse({
  listed: true,
  models: [
    { ...BARE, id: "vendor/retiring-with-successor", name: "Retiring with successor", retirement: { date: FUTURE_DAY, successor: SUCCESSOR } },
    { ...BARE, id: "vendor/retiring-no-successor", name: "Retiring no successor", retirement: { date: FUTURE_DAY } },
    { ...BARE, id: "vendor/already-retired", name: "Already retired", retirement: { date: PAST_DAY } },
    { ...BARE, id: "vendor/staying", name: "Staying" },
  ],
});

test("a retiring model's row and its picked line show the day and the successor; a model that stays shows neither", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness(undefined, { secretBoxKey: Buffer.alloc(32, 17) });
  const caller = await root.internalCallerFor(root.ownerId);
  const offered = await caller.connection.providersAvailable();
  const provider = offered.find((entry) => entry.provider.id === PUBLIC_CATALOG_PROVIDER)?.provider;
  if (provider === undefined) {
    throw new Error("the corpus root offers no public-catalog provider");
  }
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, SERVED),
    "connection.providersAvailable": () => offered.map((entry) => (entry.provider.id === provider.id ? { ...entry, available: true } : entry)),
    "connection.draftCatalogModels": ({ providerId }) => {
      if (providerId !== PUBLIC_CATALOG_PROVIDER) {
        throw new Error(`the picker listed an unscripted provider: ${providerId}`);
      }
      return CATALOG;
    },
  });
  await mount<typeof ConnectionsListStory>(STORY, {});
  await page.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: CONNECTION_PROVIDER_FIELD_NAME, exact: true }).click();
  await page
    .getByRole("option", { name: providerDisplayLabel(provider) })
    .first()
    .click();

  const withSuccessor = dialog.getByRole("option", { name: /Retiring with successor/u });
  await expect(withSuccessor).toContainText(`${MODEL_RETIRES_LABEL} ${FUTURE_DAY_SHOWN}`);
  await expect(withSuccessor).not.toContainText(FUTURE_DAY);
  await expect(withSuccessor).toContainText(`${MODEL_SUCCESSOR_LABEL} ${SUCCESSOR}`);
  const noSuccessor = dialog.getByRole("option", { name: /Retiring no successor/u });
  await expect(noSuccessor).toContainText(`${MODEL_RETIRES_LABEL} ${FUTURE_DAY_SHOWN}`);
  await expect(noSuccessor).not.toContainText(MODEL_SUCCESSOR_LABEL);
  const retired = dialog.getByRole("option", { name: /Already retired/u });
  await expect(retired).toContainText(`${MODEL_RETIRED_LABEL} ${PAST_DAY_SHOWN}`);
  await expect(retired).not.toContainText(MODEL_RETIRES_LABEL);
  const staying = dialog.getByRole("option", { name: /Staying/u });
  await expect(staying).toBeVisible();
  await expect(staying).not.toContainText(MODEL_RETIRES_LABEL);

  await withSuccessor.click();
  const picked = dialog.getByRole("status").filter({ hasText: MODEL_RETIRES_LABEL });
  await expect(picked).toContainText(`${MODEL_RETIRES_LABEL} ${FUTURE_DAY_SHOWN}.`);
  await expect(picked).toContainText(`${MODEL_SUCCESSOR_LABEL} ${SUCCESSOR}`);
  await dialog.getByRole("option", { name: /Staying/u }).click();
  await expect(dialog.getByRole("status").filter({ hasText: MODEL_RETIRES_LABEL })).toHaveCount(0);
});
