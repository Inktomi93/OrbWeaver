// @subject packages/client/src/features/credentials/components/model-picker-row.tsx
// @subject packages/client/src/features/credentials/lib/model-picker-model.ts
// A picker row states the input and the output price a catalog lists for its model, and its detail line the cache
// prices where the catalog lists them; an unpriced model's row states no price at all.
import { modelListingSchema, providerDisplayLabel, providerIdSchema } from "@orb/contracts/inference";
import { createShellAmbientReads, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { ADD_CONNECTION_NAME, CONNECTION_PROVIDER_FIELD_NAME } from "#client/features/credentials/lib/connections-copy.ts";
import { MODEL_PRICE_WORDS } from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionsListStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsListStory";
const SERVED = ["sessions.me", "connection.list", "connection.listBindings", "credentials.list", "credentials.storageStatus"] as const;
const PUBLIC_CATALOG_PROVIDER = providerIdSchema.parse("openrouter");
const UNPRICED = { contextLength: null, promptPrice: null, completionPrice: null, cacheReadPrice: null, cacheWritePrice: null };
// The router's own listing, USD per token: $3 in, $15 out and $0.3 cache read per million tokens, no cache write price.
const CATALOG = modelListingSchema.parse({
  listed: true,
  models: [
    {
      ...UNPRICED,
      id: "vendor/priced",
      name: "Model priced",
      promptPrice: 3e-6,
      completionPrice: 15e-6,
      cacheReadPrice: 0.3e-6,
      inputModalities: [],
      supportedParameters: [],
    },
    { ...UNPRICED, id: "vendor/unpriced", name: "Model unpriced", inputModalities: [], supportedParameters: [] },
  ],
});

test("a priced row states its input and output price and its cache read price; an unpriced row states none", async ({ corpus, mount, page }) => {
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

  const priced = dialog.getByRole("option", { name: /Model priced/u });
  await expect(priced).toContainText(`${MODEL_PRICE_WORDS.input} $3/M`);
  await expect(priced).toContainText(`${MODEL_PRICE_WORDS.output} $15/M`);
  await expect(priced).toContainText(`${MODEL_PRICE_WORDS.cacheRead} $0.3/M`);
  // The catalog lists no cache write price, so the detail line names none.
  await expect(priced).not.toContainText(MODEL_PRICE_WORDS.cacheWrite);
  const unpriced = dialog.getByRole("option", { name: /Model unpriced/u });
  await expect(unpriced).toBeVisible();
  await expect(unpriced).not.toContainText("/M");
});
