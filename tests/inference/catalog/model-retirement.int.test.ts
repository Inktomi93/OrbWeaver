// @subject packages/inference/src/catalog/listing.ts
// A model list that announces a shutdown carries it into the catalog entry the picker reads: OpenAI's own list's `shutdown_date`,
// OpenRouter's `expiration_date`, NanoGPT's `retirement_date` and `successor`, each folded into one `retirement`. A
// row that announces none, or whose date is not a real day, still lists with no retirement.
// Model ids: gpt-5-mini and gpt-5-nano stand for the models a vendor list announces a shutdown for, with gpt-6.1-terra and gpt-6-luna as the models that stay.
import type { ModelListing } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, CUSTOM_OPENAI_PROVIDER_ID, DIALECT, NANOGPT_PROVIDER_ID, OPENAI_PROVIDER_ID, providerDialect } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, RUNTIME_ENDPOINT, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const OPENAI = OPENAI_PROVIDER_ID;
const NANOGPT = NANOGPT_PROVIDER_ID;
const CUSTOM_OPENAI = CUSTOM_OPENAI_PROVIDER_ID;
const OPENROUTER = BUILTIN_PROVIDERS.find((provider) => providerDialect(provider) === DIALECT.openrouter);
const SHUTDOWN_DAY = "2026-12-11";

/** A host answering every `/models` read (and the side lists OpenRouter and NanoGPT read beside it) with `rows`. */
function listHost(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input, init) => {
    const url = new URL(new Request(input, init).url);
    const isChatList = url.pathname.endsWith("/models") && !url.searchParams.has("output_modalities");
    return Promise.resolve(Response.json({ object: "list", data: isChatList ? rows : [] }));
  };
}

async function draftList(providerId: string, rows: readonly Record<string, unknown>[]): Promise<ModelListing> {
  await using root = await createRuntimeRoot({ providerFetch: listHost(rows) });
  return await root.services.connection.draftCatalogModels({
    signal: new AbortController().signal,
    principal: await root.principalFor(root.ownerId),
    providerId,
    key: RUNTIME_KEY,
  });
}

function retirements(listing: ModelListing): Record<string, unknown> {
  if (!listing.listed) {
    throw new Error(`the list did not answer: ${listing.reason}`);
  }
  return Object.fromEntries(listing.models.map((model) => [model.id, model.retirement]));
}

test("an OpenAI row's shutdown_date lists as the model's retirement, and a null, a missing or an unreal date lists none", async () => {
  const listing = await draftList(OPENAI, [
    { id: "gpt-5-mini", object: "model", created: 1_754_000_000, ["owned_by"]: "system", ["shutdown_date"]: SHUTDOWN_DAY },
    { id: "gpt-6.1-terra", object: "model", created: 1_790_000_000, ["owned_by"]: "system", ["shutdown_date"]: null },
    { id: "gpt-6-luna", object: "model", created: 1_780_000_000, ["owned_by"]: "system" },
    { id: "gpt-5-nano", object: "model", created: 1_754_000_000, ["owned_by"]: "system", ["shutdown_date"]: "2026-02-30" },
  ]);
  expect(retirements(listing)).toEqual({
    "gpt-5-mini": { date: SHUTDOWN_DAY },
    "gpt-6.1-terra": undefined,
    "gpt-6-luna": undefined,
    "gpt-5-nano": undefined,
  });
});

test("a compatible server's list is read without OpenAI's shutdown_date, so the same row lists no retirement there", async () => {
  const rows = [{ id: "gpt-5-mini", object: "model", ["owned_by"]: "system", ["shutdown_date"]: SHUTDOWN_DAY }];
  await using root = await createRuntimeRoot({ providerFetch: listHost(rows) });
  const listing = await root.services.connection.draftCatalogModels({
    signal: new AbortController().signal,
    principal: await root.principalFor(root.ownerId),
    providerId: CUSTOM_OPENAI,
    key: RUNTIME_KEY,
    baseUrl: RUNTIME_ENDPOINT,
  });
  expect(retirements(listing)).toEqual({ "gpt-5-mini": undefined });
  // The control: the same row on OpenAI's own list carries the shutdown.
  expect(retirements(await draftList(OPENAI, rows))).toEqual({ "gpt-5-mini": { date: SHUTDOWN_DAY } });
});

test("an OpenRouter row's expiration_date lists as the model's retirement, kept to its day", async () => {
  const provider = OPENROUTER;
  if (provider === undefined) {
    throw new Error("the built-in providers carry no OpenRouter row");
  }
  const architecture = { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] };
  const listing = await draftList(provider.id, [
    { id: "openai/gpt-5-mini", architecture, ["expiration_date"]: `${SHUTDOWN_DAY}T00:00:00Z` },
    { id: "openai/gpt-6.1-terra", architecture, ["expiration_date"]: null },
  ]);
  expect(retirements(listing)).toEqual({ "openai/gpt-5-mini": { date: SHUTDOWN_DAY }, "openai/gpt-6.1-terra": undefined });
});

test("a NanoGPT row's retirement_date and successor list as the model's retirement, and a successor alone states none", async () => {
  const listing = await draftList(NANOGPT, [
    { id: "vendor/retiring", name: "Retiring", ["retirement_date"]: SHUTDOWN_DAY, successor: "vendor/replacement" },
    { id: "vendor/dated-only", name: "Dated Only", ["retirement_date"]: SHUTDOWN_DAY, successor: null },
    { id: "vendor/live", name: "Live", ["retirement_date"]: null, successor: null },
    { id: "vendor/orphan-successor", name: "Orphan", successor: "vendor/replacement" },
  ]);
  expect(retirements(listing)).toEqual({
    "vendor/retiring": { date: SHUTDOWN_DAY, successor: "vendor/replacement" },
    "vendor/dated-only": { date: SHUTDOWN_DAY },
    "vendor/live": undefined,
    "vendor/orphan-successor": undefined,
  });
});

/** The saved connection list's view of each model id, after each connection's own model list has been read once. */
async function savedListRetirements(providerId: string, models: readonly string[], rows: readonly Record<string, unknown>[]): Promise<Record<string, unknown>> {
  await using root = await createRuntimeRoot({ providerFetch: listHost(rows) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: RUNTIME_KEY });
  for (const model of models) {
    const created = await root.services.connection.create({ principal, providerId, credentialId: credential.id, baseUrl: null, model });
    // The list itself dials nothing, so the model list is read once first, as a turn or the editor would.
    await root.services.connection.capabilities({ reach: "list", principal, connectionId: created.id, signal: new AbortController().signal });
  }
  const list = await root.services.connection.list({ principal });
  return Object.fromEntries(list.map((view) => [view.model, view.retirement]));
}

test("a saved OpenAI connection's list row carries its model's shutdown, and a model that stays carries none", async () => {
  const retirement = await savedListRetirements(
    OPENAI,
    ["gpt-5-mini", "gpt-6.1-terra"],
    [
      { id: "gpt-5-mini", object: "model", ["owned_by"]: "system", ["shutdown_date"]: SHUTDOWN_DAY },
      { id: "gpt-6.1-terra", object: "model", ["owned_by"]: "system", ["shutdown_date"]: null },
    ],
  );
  expect(retirement).toEqual({ "gpt-5-mini": { date: SHUTDOWN_DAY }, "gpt-6.1-terra": undefined });
});

test("a saved OpenRouter connection's list row carries its model's expiration from the router's catalog", async () => {
  const provider = OPENROUTER;
  if (provider === undefined) {
    throw new Error("the built-in providers carry no OpenRouter row");
  }
  const architecture = { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] };
  const retirement = await savedListRetirements(
    provider.id,
    ["openai/gpt-5-mini", "openai/gpt-6.1-terra"],
    [
      { id: "openai/gpt-5-mini", architecture, ["expiration_date"]: SHUTDOWN_DAY },
      { id: "openai/gpt-6.1-terra", architecture, ["expiration_date"]: null },
    ],
  );
  expect(retirement).toEqual({ "openai/gpt-5-mini": { date: SHUTDOWN_DAY }, "openai/gpt-6.1-terra": undefined });
});
