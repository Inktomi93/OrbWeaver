// @subject packages/inference/src/catalog/openrouter.ts
// OpenRouter states a price that changes with the request: `pricing.overrides` entries that carry a prompt-length
// threshold are the route's price steps, and an override on a time-of-day window is named as unread. The steps reach the
// route price a resolve folds, which is where the cost estimate reads them.
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { fetchOpenRouterCatalog } from "#inference/catalog/openrouter.ts";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const BASE_URL = "https://catalog.test/api/v1";
const LONG_PROMPT = 200_000;
const MODEL = "vendor/long-context";

const CHAT_ROW = {
  id: MODEL,
  ["context_length"]: 1_000_000,
  architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
  pricing: {
    prompt: "0.0000025",
    completion: "0.00001",
    ["input_cache_read"]: "0.00000025",
    overrides: [
      { ["min_prompt_tokens"]: LONG_PROMPT, prompt: "0.000005", completion: "0.00002" },
      { ["utc_start"]: 1630, ["utc_end"]: 30, prompt: "0.000009" },
    ],
  },
};
const FLAT_ROW = { id: "vendor/flat", architecture: CHAT_ROW.architecture, pricing: { prompt: "0.000001", completion: "0.000002" } };

function host(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input) => {
    const kindList = new URL(new Request(input).url).searchParams.has("output_modalities");
    return Promise.resolve(Response.json({ data: kindList ? [] : rows }));
  };
}

test("an override with a prompt threshold becomes a priced step and a time-window override is named as unread", async () => {
  const warnings: string[] = [];
  const catalog = await fetchOpenRouterCatalog({
    fetch: host([CHAT_ROW, FLAT_ROW]),
    baseUrl: BASE_URL,
    signal: new AbortController().signal,
    warn: (message) => warnings.push(message),
  });
  if (!("complete" in catalog)) {
    throw new Error(`the catalog answered part of its lists: ${catalog.reason}`);
  }
  const stepped = catalog.complete.find((entry) => entry.id === MODEL);
  // The step inherits the cache rate it does not state, and carries its own prompt and completion prices.
  expect(stepped?.pricing?.tiers).toEqual([
    { minPromptTokens: LONG_PROMPT, inputPerMTok: expect.closeTo(5, 9), outputPerMTok: expect.closeTo(20, 9), cacheReadPerMTok: expect.closeTo(0.25, 9) },
  ]);
  // The control: a row with no overrides carries no steps, and only the windowed override is reported.
  expect(catalog.complete.find((entry) => entry.id === "vendor/flat")).not.toHaveProperty(["pricing", "tiers"]);
  expect(warnings).toEqual([
    expect.stringMatching(
      /^inference: OpenRouter models: 1 rows state a price override that is not a prompt-length step, so the price reads flat — vendor\/long-context: 1$/u,
    ),
  ]);
});

test("the route price a resolve folds on OpenRouter carries the router's steps, and a flat row carries none", async () => {
  await using root = await createRuntimeRoot({ providerFetch: host([CHAT_ROW, FLAT_ROW]) });
  // The add dialog's list read warms the catalog the resolve reads its prices from.
  await root.services.connection.draftCatalogModels({
    signal: new AbortController().signal,
    principal: await root.principalFor(root.ownerId),
    providerId: "openrouter",
  });
  const stepped = await wireConnection(root, { task: "chat", providerId: "openrouter", model: MODEL });
  const flat = await wireConnection(root, { task: "chat", providerId: "openrouter", model: "vendor/flat" });

  expect(stepped.features.pricing).toMatchObject({
    inputPerMTok: expect.closeTo(2.5, 6),
    outputPerMTok: expect.closeTo(10, 6),
    tiers: [{ minPromptTokens: LONG_PROMPT, inputPerMTok: expect.closeTo(5, 6), outputPerMTok: expect.closeTo(20, 6) }],
  });
  expect(flat.features.pricing).toMatchObject({ inputPerMTok: expect.closeTo(1, 6), outputPerMTok: expect.closeTo(2, 6) });
  expect(flat.features.pricing).not.toHaveProperty("tiers");
});

test("a row that charges per request is priced by its fee, never free, though its token rates read zero", async () => {
  const reranker = {
    id: "vendor/reranker",
    architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["rerank"] },
    pricing: { prompt: "0", completion: "0", request: "0.002" },
  };
  const free = { ...reranker, id: "vendor/free-reranker", pricing: { prompt: "0", completion: "0", request: "0" } };
  const catalog = await fetchOpenRouterCatalog({
    fetch: host([reranker, free]),
    baseUrl: BASE_URL,
    signal: new AbortController().signal,
    warn: () => undefined,
  });
  if (!("complete" in catalog)) {
    throw new Error(`the catalog answered part of its lists: ${catalog.reason}`);
  }
  expect(catalog.complete.find((entry) => entry.id === "vendor/reranker")?.pricing).toEqual({ inputPerMTok: 0, outputPerMTok: 0, perRequestUsd: 0.002 });
  // The control: a zero request fee is no fee, so the zero token rates are a stated free price.
  expect(catalog.complete.find((entry) => entry.id === "vendor/free-reranker")?.pricing).toEqual({ inputPerMTok: 0, outputPerMTok: 0 });
});

test("a row's one-hour cache-write and reasoning rates are read, base and step, and a row that states neither carries neither", async () => {
  const claude = {
    id: "vendor/claude-like",
    architecture: CHAT_ROW.architecture,
    pricing: {
      prompt: "0.000003",
      completion: "0.000015",
      ["input_cache_write"]: "0.00000375",
      ["input_cache_write_1h"]: "0.000006",
      ["internal_reasoning"]: "0.000009",
      overrides: [{ ["min_prompt_tokens"]: LONG_PROMPT, prompt: "0.000006", completion: "0.0000225", ["input_cache_write_1h"]: "0.000012" }],
    },
  };
  // A reasoning rate equal to the completion rate bills nothing apart, so a step that raises the completion rate
  // cannot leave the step's reasoning at the base rate.
  const sameReasoning = { ...claude, id: "vendor/same-reasoning", pricing: { ...claude.pricing, ["internal_reasoning"]: claude.pricing.completion } };
  const catalog = await fetchOpenRouterCatalog({
    fetch: host([claude, sameReasoning, FLAT_ROW]),
    baseUrl: BASE_URL,
    signal: new AbortController().signal,
    warn: () => undefined,
  });
  if (!("complete" in catalog)) {
    throw new Error(`the catalog answered part of its lists: ${catalog.reason}`);
  }
  expect(catalog.complete.find((entry) => entry.id === "vendor/claude-like")?.pricing).toEqual({
    inputPerMTok: expect.closeTo(3, 9),
    outputPerMTok: expect.closeTo(15, 9),
    cacheWritePerMTok: expect.closeTo(3.75, 9),
    cacheWrite1hPerMTok: expect.closeTo(6, 9),
    reasoningPerMTok: expect.closeTo(9, 9),
    tiers: [
      {
        minPromptTokens: LONG_PROMPT,
        inputPerMTok: expect.closeTo(6, 9),
        outputPerMTok: expect.closeTo(22.5, 9),
        cacheWritePerMTok: expect.closeTo(3.75, 9),
        cacheWrite1hPerMTok: expect.closeTo(12, 9),
      },
    ],
  });
  expect(present(present(catalog.complete.find((entry) => entry.id === "vendor/same-reasoning")).pricing)).not.toHaveProperty("reasoningPerMTok");
  // The control: a row that states only its token rates carries no write, reasoning or fee rate.
  expect(catalog.complete.find((entry) => entry.id === "vendor/flat")?.pricing).toEqual({
    inputPerMTok: expect.closeTo(1, 9),
    outputPerMTok: expect.closeTo(2, 9),
  });
});
