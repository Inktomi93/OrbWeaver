// @subject packages/inference/src/catalog/listing.ts
// The model list a provider can give for a connection being authored: a built-in row lists what it bundles with no dial,
// the Claude subscription row lists only under a saved credential and never takes a typed key, and a typed key to a
// hosted wire is judged by what the service answers.
import type { ModelListing } from "@orb/contracts/inference";
import { builtinProvider, LOCAL_LIGHT_SEED_ROWS, providerDefSchema } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { needsServerUrlReason, savedCredentialOnlyReason } from "#inference/backends/wire/list-copy.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const CLAUDE_SUB_LABEL = present(builtinProvider("claude-sub")).label;
const NEVER_DIALED = (): Promise<Response> => Promise.reject(new Error("no request was expected"));

async function draftListing(providerId: string, key?: string): Promise<ModelListing> {
  await using root = await createRuntimeRoot({ providerFetch: NEVER_DIALED });
  return await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId,
    ...(key === undefined ? {} : { key }),
    signal: new AbortController().signal,
  });
}

test("the built-in row lists the models it bundles, each with its kind, and dials nothing", async () => {
  const listing = await draftListing("local-light");
  expect(listing).toMatchObject({ listed: true });
  const models = listing.listed ? listing.models : [];
  expect(new Set(models.map((model) => model.kind))).toEqual(new Set(["embedding", "rerank"]));
  expect(models.find((model) => model.id === "cross-encoder/ettin-reranker-32m-v1")?.kind).toBe("rerank");
});

// A seeded row names its model by id, and the seed moves a row off an earlier model that stays selectable: each must be a
// model the built-in catalog lists, with the kind its slot's task needs, or the seed binds a model nothing describes.
test("every model the built-in seed names or once named is listed with the kind its slot needs", async () => {
  const listing = await draftListing("local-light");
  const models = listing.listed ? listing.models : [];
  const kindOf = new Map(models.map((model) => [model.id, model.kind]));
  const kindOfSlot = { embed: "embedding", rerank: "rerank" } as const satisfies Record<(typeof LOCAL_LIGHT_SEED_ROWS)[number]["task"], string>;
  expect(models.length).toBeGreaterThan(0);
  for (const seed of LOCAL_LIGHT_SEED_ROWS) {
    for (const model of [seed.model, ...seed.earlierModels]) {
      expect(kindOf.get(model), `${seed.task} seed model ${model}`).toBe(kindOfSlot[seed.task]);
    }
  }
});

test("the Claude subscription row refuses a typed key and lists only under a saved credential", async () => {
  expect(await draftListing("claude-sub", RUNTIME_KEY)).toMatchObject({ listed: false, reason: savedCredentialOnlyReason(CLAUDE_SUB_LABEL) });
});

test("an admin row that is keyless, speaks the OpenAI wire and names no server lists nothing and says it needs a server URL", async () => {
  await using root = await createRuntimeRoot({ providerFetch: NEVER_DIALED });
  const principal = await root.principalFor(root.ownerId);
  const row = providerDefSchema.parse({
    id: "acme-nowhere",
    label: "Acme Nowhere",
    auth: "none",
    catalog: "url",
    metered: false,
    routes: [{ wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] }],
  });
  await root.services.connection.createAdminProvider({ principal, provider: row });

  expect(await root.services.connection.draftCatalogModels({ principal, providerId: row.id, signal: new AbortController().signal })).toStrictEqual({
    listed: false,
    reason: needsServerUrlReason(row.label),
  });
});
