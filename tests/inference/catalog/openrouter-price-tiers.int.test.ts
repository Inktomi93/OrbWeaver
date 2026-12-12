// @subject packages/inference/src/catalog/readers/openrouter.ts
// OpenRouter states a price that changes with the request: `pricing.overrides` entries that carry a prompt-length
// threshold are the route's price steps, and an override on a time-of-day window is a price window. Both reach the
// route price a resolve folds, which is where the cost estimate reads them.
import type { TokenPricing } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID, ratesFor } from "@orb/contracts/inference";
import { createFrozenClock, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { namedItems, unreadPriceOverridesLine } from "#inference/backends/wire/list-copy.ts";
import { fetchOpenRouterCatalog } from "#inference/catalog/readers/openrouter.ts";
import { mintCatalogDial } from "#inference/contract/catalog-dial.ts";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const CLOCK = createFrozenClock();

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

test("an override with a prompt threshold becomes a priced step and a time-window override becomes a priced window", async () => {
  const warnings: string[] = [];
  const catalog = await fetchOpenRouterCatalog({
    now: CLOCK.now,
    dial: mintCatalogDial(host([CHAT_ROW, FLAT_ROW]), new AbortController().signal),
    baseUrl: BASE_URL,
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
  // The window runs from 16:30 past midnight to 00:30 UTC, and keeps the base rates it does not state.
  expect(stepped?.pricing?.windows).toEqual([
    { startMinute: 990, endMinute: 30, inputPerMTok: expect.closeTo(9, 9), outputPerMTok: expect.closeTo(10, 9), cacheReadPerMTok: expect.closeTo(0.25, 9) },
  ]);
  // The control: a row with no overrides carries no steps, and every override read leaves nothing to report.
  expect(catalog.complete.find((entry) => entry.id === "vendor/flat")).not.toHaveProperty(["pricing", "tiers"]);
  expect(warnings).toEqual([]);
});

// Two rows of the live list (`GET /models`), cut to their price: a day window with the off-peak rates as the base, and
// an audio model whose audio input bills above its prompt rate.
const WINDOWED_ROW = {
  id: "minimax/minimax-m3.1-flash",
  architecture: CHAT_ROW.architecture,
  pricing: {
    prompt: "0.000000075",
    completion: "0.0000003",
    ["input_cache_read"]: "0.0000000075",
    overrides: [
      { ["utc_start"]: 1500, ["utc_end"]: 100, prompt: "0.000000075", completion: "0.0000003", ["input_cache_read"]: "0.0000000075" },
      { ["utc_start"]: 100, ["utc_end"]: 1500, prompt: "0.00000015", completion: "0.0000006", ["input_cache_read"]: "0.000000015" },
    ],
  },
};
const AUDIO_ROW = {
  id: "google/gemini-3.8-flash",
  architecture: { ["input_modalities"]: ["text", "image", "audio"], ["output_modalities"]: ["text"] },
  pricing: {
    prompt: "0.0000015",
    completion: "0.0000075",
    image: "0.0000015",
    audio: "0.000003",
    ["input_audio_cache"]: "0.0000003",
    ["input_cache_read"]: "0.00000015",
    ["web_search"]: "0.014",
    ["image_output"]: "0.00003",
    ["audio_output"]: "0.00006",
  },
};

test("each price part prices as the docs define: windows by the clock, audio input apart, a discount off every part", async () => {
  // A weekday window and a fee, at half off, beside the live rows.
  const discounted = {
    id: "vendor/discounted",
    architecture: CHAT_ROW.architecture,
    pricing: {
      prompt: "0.000002",
      completion: "0.000004",
      request: "0.01",
      discount: 0.5,
      overrides: [{ ["utc_days"]: ["saturday", "sunday"], prompt: "0.000001" }],
    },
  };
  const catalog = await fetchOpenRouterCatalog({
    now: CLOCK.now,
    dial: mintCatalogDial(host([WINDOWED_ROW, AUDIO_ROW, discounted]), new AbortController().signal),
    baseUrl: BASE_URL,
    warn: () => undefined,
  });
  if (!("complete" in catalog)) {
    throw new Error(`the catalog answered part of its lists: ${catalog.reason}`);
  }
  const priceOf = (id: string): TokenPricing => present(present(catalog.complete.find((entry) => entry.id === id)).pricing);

  // 2026-12-07T02:00Z sits in the 01:00-15:00 window, and 16:00Z in the one that runs past midnight.
  const windowed = priceOf(WINDOWED_ROW.id);
  expect(ratesFor(windowed, 1000, Date.parse("2026-12-07T02:00:00Z"))).toEqual({
    inputPerMTok: expect.closeTo(0.15, 9),
    outputPerMTok: expect.closeTo(0.6, 9),
    cacheReadPerMTok: expect.closeTo(0.015, 9),
  });
  expect(ratesFor(windowed, 1000, Date.parse("2026-12-07T16:00:00Z"))).toMatchObject({ inputPerMTok: expect.closeTo(0.075, 9) });

  // Audio input bills at its own rate and cache rate; an image rate equal to the prompt rate bills nothing apart, and the
  // per-search, image-output and audio-output parts have no per-token rate in the price.
  expect(priceOf(AUDIO_ROW.id)).toEqual({
    inputPerMTok: expect.closeTo(1.5, 9),
    outputPerMTok: expect.closeTo(7.5, 9),
    cacheReadPerMTok: expect.closeTo(0.15, 9),
    inputByModality: { audio: { inputPerMTok: expect.closeTo(3, 9), cacheReadPerMTok: expect.closeTo(0.3, 9) } },
  });

  // Half off: every rate and the fee halve, on the base price and inside the weekend window.
  const half = priceOf("vendor/discounted");
  expect(half).toMatchObject({ inputPerMTok: expect.closeTo(1, 9), outputPerMTok: expect.closeTo(2, 9), perRequestUsd: expect.closeTo(0.005, 9) });
  expect(ratesFor(half, 1000, Date.parse("2026-12-12T12:00:00Z"))).toMatchObject({ inputPerMTok: expect.closeTo(0.5, 9), outputPerMTok: expect.closeTo(2, 9) });
  // Control: a weekday is outside the weekend window.
  expect(ratesFor(half, 1000, Date.parse("2026-12-07T12:00:00Z"))).toMatchObject({ inputPerMTok: expect.closeTo(1, 9) });
});

test("the route price a resolve folds on OpenRouter carries the router's steps, and a flat row carries none", async () => {
  await using root = await createRuntimeRoot({ providerFetch: host([CHAT_ROW, FLAT_ROW]) });
  // The add dialog's list read warms the catalog the resolve reads its prices from.
  await root.services.connection.draftCatalogModels({
    signal: new AbortController().signal,
    principal: await root.principalFor(root.ownerId),
    providerId: OPENROUTER_PROVIDER_ID,
  });
  const stepped = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: MODEL });
  const flat = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "vendor/flat" });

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
    now: CLOCK.now,
    dial: mintCatalogDial(host([reranker, free]), new AbortController().signal),
    baseUrl: BASE_URL,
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
    now: CLOCK.now,
    dial: mintCatalogDial(host([claude, sameReasoning, FLAT_ROW]), new AbortController().signal),
    baseUrl: BASE_URL,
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

const PRICED = { prompt: "0.000002", completion: "0.000004" };

function pricedRow(id: string, overrides: readonly Record<string, unknown>[]): Record<string, unknown> {
  return { id, architecture: CHAT_ROW.architecture, pricing: { ...PRICED, overrides } };
}

test("an override that is neither a prompt-length step nor a time window reads without it, and the warn line names its row and how many", async () => {
  const warnings: string[] = [];
  const rows = [
    // Names both a threshold and a clock: neither reading owns it.
    pricedRow("vendor/both", [{ ["min_prompt_tokens"]: 1000, ["utc_start"]: 100, prompt: "0.000003" }]),
    // A threshold that is no positive whole number, and a clock that is no time of day: one unread each.
    pricedRow("vendor/bad-bounds", [
      { ["min_prompt_tokens"]: 0, prompt: "0.000003" },
      { ["min_prompt_tokens"]: 1.5, prompt: "0.000003" },
      { ["utc_start"]: 2500, ["utc_end"]: 100, prompt: "0.000003" },
    ]),
    // An override that states half a price, on a row whose own prompt rate is unstated too: no whole price to step to.
    {
      id: "vendor/half-price",
      architecture: CHAT_ROW.architecture,
      pricing: { completion: "0.000004", overrides: [{ ["min_prompt_tokens"]: 1000, completion: "0.000008" }] },
    },
    // The control: one readable step and one readable window leave nothing to report.
    pricedRow("vendor/readable", [
      { ["min_prompt_tokens"]: 1000, prompt: "0.000003" },
      { ["utc_start"]: 100, ["utc_end"]: 200, prompt: "0.000003" },
    ]),
  ];
  const catalog = await fetchOpenRouterCatalog({
    now: CLOCK.now,
    dial: mintCatalogDial(host(rows), new AbortController().signal),
    baseUrl: BASE_URL,
    warn: (message) => warnings.push(message),
  });
  if (!("complete" in catalog)) {
    throw new Error(`the catalog answered part of its lists: ${catalog.reason}`);
  }
  expect(warnings).toEqual([unreadPriceOverridesLine("OpenRouter models", 3, namedItems(["vendor/both: 1", "vendor/bad-bounds: 3", "vendor/half-price: 1"]))]);
  expect(present(catalog.complete.find((entry) => entry.id === "vendor/readable")?.pricing).tiers).toHaveLength(1);
  // The unread overrides leave the base price as the row's price.
  expect(present(catalog.complete.find((entry) => entry.id === "vendor/both")?.pricing)).toMatchObject({ inputPerMTok: expect.closeTo(2, 9) });
});
