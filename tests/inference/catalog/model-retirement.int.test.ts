// @subject packages/inference/src/catalog/listing.ts
// A model list that announces a shutdown carries it into the catalog entry the picker reads: OpenAI's `shutdown_date`,
// OpenRouter's `expiration_date`, NanoGPT's `retirement_date` and `successor`, each folded into one `retirement`. A
// row that announces none, or whose date is not a real day, still lists with no retirement.
import type { ModelListing } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, providerDialect } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const OPENAI = "openai";
const NANOGPT = "nanogpt";
const OPENROUTER = BUILTIN_PROVIDERS.find((provider) => providerDialect(provider) === "openrouter");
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
