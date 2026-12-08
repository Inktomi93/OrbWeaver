// @subject packages/client/src/features/credentials/components/model-picker-row.tsx
// A model whose list names the lowest plan that serves it shows that plan on its picker row, beside the model and not in
// place of it: the list is not filtered by the account's plan, so every model still lists. A model whose list names no
// plan shows none.
import { modelListingSchema, OPENROUTER_PROVIDER_ID, providerDisplayLabel, providerIdSchema } from "@orb/contracts/inference";
import { createShellAmbientReads, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { ADD_CONNECTION_NAME, CONNECTION_PROVIDER_FIELD_NAME } from "#client/features/credentials/lib/connections-copy.ts";
import { MODEL_MINIMUM_PLAN_LABEL } from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionsListStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsListStory";
const SERVED = ["sessions.me", "connection.list", "connection.listBindings", "credentials.list", "credentials.storageStatus"] as const;
const PUBLIC_CATALOG_PROVIDER = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
const TOP_PLAN = "ultimate";
const BARE = { contextLength: null, inputModalities: [], supportedParameters: [] };
const CATALOG = modelListingSchema.parse({
  listed: true,
  models: [
    { ...BARE, id: "vendor/top-plan-model", name: "Top plan model", minimumPlan: TOP_PLAN },
    { ...BARE, id: "vendor/any-plan-model", name: "Any plan model" },
  ],
});

test("a model whose list names its lowest plan shows that plan on its row, and a model whose list names none shows none", async ({ corpus, mount, page }) => {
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

  await expect(dialog.getByRole("option", { name: /Top plan model/u })).toContainText(`${MODEL_MINIMUM_PLAN_LABEL} ${TOP_PLAN}`);
  const anyPlan = dialog.getByRole("option", { name: /Any plan model/u });
  await expect(anyPlan).toBeVisible();
  await expect(anyPlan).not.toContainText(MODEL_MINIMUM_PLAN_LABEL);
});
