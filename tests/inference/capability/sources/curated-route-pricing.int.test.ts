// @subject packages/inference/src/capability/sources/curated/loader.ts
// A direct route that charges more once a prompt passes a threshold states that price in its curated row, and a resolve
// folds it into the route's price. A prompt at the threshold pays the short rates and one token over pays the long ones,
// for the whole request. The rates are the vendors' own pages read 2026-12-04: developers.openai.com/api/docs/pricing
// (above 272K), ai.google.dev/gemini-api/docs/pricing (Gemini 3.1 Pro above 200k) and
// platform.claude.com/docs/en/about-claude/pricing (Claude Haiku 5.5 above 100,000).
// A route the vendor prices flat carries one set of rates at every prompt length, read from the same pages on the same date,
// and a turn on it records an estimated cost from them.
// Model ids: each case names the matrix row it reads, so earlier-generation and shut-down ids stay beside the current ones; moving a case to the newest id would read a different row.
import { OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, ratesFor, WIRE } from "@orb/contracts/inference";
import { createFrozenClock, FROZEN_AT_MS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { driveChat } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

interface Rates {
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
  readonly cacheReadPerMTok?: number;
  readonly cacheWritePerMTok?: number;
  readonly cacheWrite1hPerMTok?: number;
}

interface PricedRoute {
  readonly name: string;
  readonly providerId: typeof OPENAI_PROVIDER_ID | "google" | "anthropic";
  readonly model: string;
  readonly threshold: number;
  readonly short: Rates;
  readonly long: Rates;
}

const ROUTES: readonly PricedRoute[] = [
  {
    name: "OpenAI gpt-5.5",
    providerId: OPENAI_PROVIDER_ID,
    model: "gpt-5.5",
    threshold: 272_000,
    short: { inputPerMTok: 5, outputPerMTok: 30, cacheReadPerMTok: 0.5 },
    long: { inputPerMTok: 10, outputPerMTok: 45, cacheReadPerMTok: 1 },
  },
  {
    name: "OpenAI gpt-6-sol, with the 30m and 12h cache writes",
    providerId: OPENAI_PROVIDER_ID,
    model: "gpt-6-sol",
    threshold: 272_000,
    short: { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.2, cacheWritePerMTok: 2.5, cacheWrite1hPerMTok: 5 },
    long: { inputPerMTok: 4, outputPerMTok: 15, cacheReadPerMTok: 0.4, cacheWritePerMTok: 5, cacheWrite1hPerMTok: 10 },
  },
  {
    name: "Gemini 3.1 Pro",
    providerId: "google",
    model: "gemini-3.1-pro-preview",
    threshold: 200_000,
    short: { inputPerMTok: 2, outputPerMTok: 12, cacheReadPerMTok: 0.2 },
    long: { inputPerMTok: 4, outputPerMTok: 18, cacheReadPerMTok: 0.4 },
  },
  {
    name: "Claude Haiku 5.5",
    providerId: "anthropic",
    model: "claude-haiku-5-5",
    threshold: 100_000,
    short: { inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125, cacheWrite1hPerMTok: 0.2 },
    long: { inputPerMTok: 0.5, outputPerMTok: 2.5, cacheReadPerMTok: 0.05, cacheWritePerMTok: 0.625, cacheWrite1hPerMTok: 1 },
  },
];

test.for(ROUTES)("$name: a resolve carries the curated price, and the threshold splits the rates", async ({ providerId, model, threshold, short, long }) => {
  await using root = await createRuntimeRoot();
  const resolved = await wireConnection(root, { task: "chat", providerId, model });
  const pricing = present(resolved.features.pricing);

  expect(pricing.tiers).toHaveLength(1);
  expect(ratesFor(pricing, threshold, FROZEN_AT_MS)).toEqual(short);
  expect(ratesFor(pricing, threshold + 1, FROZEN_AT_MS)).toEqual(long);
});

test("a price the user declares outranks the curated one, and a model the vendor prices flat carries none", async () => {
  await using root = await createRuntimeRoot();
  const declared = { inputPerMTok: 1, outputPerMTok: 2 };
  const own = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "gpt-5.5", declaredFeatures: { pricing: declared } });
  expect(own.features.pricing).toEqual(declared);

  // The vendor's pricing page lists no gpt-4.1-nano, so no curated row names it.
  const unpriced = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "gpt-4.1-nano" });
  expect(unpriced.features.pricing).toBeUndefined();
});

// Each vendor's Standard rates per 1M tokens, as its page lists them, 2026-12-04.
type OpenAiRow = readonly [model: string, input: number, output: number, cacheRead?: number];
type ClaudeRow = readonly [model: string, input: number, output: number, cacheRead: number, cacheWrite: number, cacheWrite1h: number];
type GeminiRow = readonly [model: string, input: number, output: number, cacheRead: number];

const OPENAI_FLAT: readonly OpenAiRow[] = [
  ["gpt-5.4-mini", 0.75, 4.5, 0.075],
  ["gpt-5.4-nano", 0.2, 1.25, 0.02],
  ["gpt-5.2", 1.75, 14, 0.175],
  ["gpt-5.2-pro", 21, 168],
  ["gpt-5.1", 1.25, 10, 0.125],
  ["gpt-5", 1.25, 10, 0.125],
  ["gpt-5-mini", 0.25, 2, 0.025],
  ["gpt-5-nano", 0.05, 0.4, 0.005],
  ["gpt-5-pro", 15, 120],
  ["gpt-4.1", 2, 8, 0.5],
  ["gpt-4.1-mini", 0.4, 1.6, 0.1],
  ["gpt-4o", 2.5, 10, 1.25],
  ["gpt-4o-mini", 0.15, 0.6, 0.075],
  ["o3-pro", 20, 80],
  ["o3", 2, 8, 0.5],
];

// The cache-hit rate is 0.025x input on Fable and Mythos 5.1 and 5.2, 0.05x on Opus 5.5 and Sonnet 5.5, 0.1x elsewhere.
const CLAUDE_FLAT: readonly ClaudeRow[] = [
  ["claude-fable-5-2", 8, 40, 0.2, 10, 16],
  ["claude-mythos-5-2", 8, 40, 0.2, 10, 16],
  ["claude-fable-5-1", 10, 50, 0.25, 12.5, 20],
  ["claude-mythos-5-1", 10, 50, 0.25, 12.5, 20],
  ["claude-fable-5", 10, 50, 1, 12.5, 20],
  ["claude-mythos-5", 10, 50, 1, 12.5, 20],
  ["claude-opus-5-5", 4, 20, 0.2, 5, 8],
  ["claude-opus-5", 5, 25, 0.5, 6.25, 10],
  ["claude-opus-4-8", 5, 25, 0.5, 6.25, 10],
  ["claude-opus-4-7", 5, 25, 0.5, 6.25, 10],
  ["claude-opus-4-6", 5, 25, 0.5, 6.25, 10],
  ["claude-opus-4-5", 5, 25, 0.5, 6.25, 10],
  ["claude-sonnet-5-5", 2, 10, 0.1, 2.5, 4],
  ["claude-sonnet-5", 2, 10, 0.2, 2.5, 4],
  ["claude-sonnet-4-6", 3, 15, 0.3, 3.75, 6],
  ["claude-haiku-4-5", 1, 5, 0.1, 1.25, 2],
];

// Fast mode per 1M tokens (#fast-mode-pricing), with each model's cache multipliers on top.
const CLAUDE_FAST: Readonly<Record<string, Record<string, number>>> = {
  ["claude-fable-5-2"]: { inputPerMTok: 16, outputPerMTok: 80, cacheReadPerMTok: 0.4, cacheWritePerMTok: 20, cacheWrite1hPerMTok: 32 },
  ["claude-mythos-5-2"]: { inputPerMTok: 16, outputPerMTok: 80, cacheReadPerMTok: 0.4, cacheWritePerMTok: 20, cacheWrite1hPerMTok: 32 },
  ["claude-opus-5-5"]: { inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.4, cacheWritePerMTok: 10, cacheWrite1hPerMTok: 16 },
  ["claude-opus-5"]: { inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 1, cacheWritePerMTok: 12.5, cacheWrite1hPerMTok: 20 },
};
// `inference_geo: "us"` is 1.1x on Claude 4.6 and later (#inference-geography); the 4.5 models answer it with a 400.
const US_INFERENCE = { us: 1.1 };
const BEFORE_GEO_PRICING: ReadonlySet<string> = new Set(["claude-opus-4-5", "claude-haiku-4-5"]);

const GEMINI_FLAT: readonly GeminiRow[] = [
  ["gemini-4-carbon", 4, 20, 0.2],
  ["gemini-4-neon", 3, 15, 0.15],
  ["gemini-4-hydrogen", 1.5, 7.5, 0.075],
  ["gemini-3.5-flash-lite", 0.3, 2.5, 0.03],
];

test("every flat OpenAI route carries the Standard rates the page lists, at every prompt length", async () => {
  await using root = await createRuntimeRoot();
  for (const [model, input, output, cacheRead] of OPENAI_FLAT) {
    const resolved = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model });
    expect(resolved.features.pricing, model).toEqual({
      inputPerMTok: input,
      outputPerMTok: output,
      ...(cacheRead === undefined ? {} : { cacheReadPerMTok: cacheRead }),
    });
  }
});

test("every flat Claude route carries the base, 5m write, 1h write and cache-hit rates the page lists", async () => {
  await using root = await createRuntimeRoot();
  for (const [model, input, output, cacheRead, cacheWrite, cacheWrite1h] of CLAUDE_FLAT) {
    const resolved = await wireConnection(root, { task: "chat", providerId: "anthropic", model });
    expect(resolved.features.pricing, model).toEqual({
      inputPerMTok: input,
      outputPerMTok: output,
      cacheReadPerMTok: cacheRead,
      cacheWritePerMTok: cacheWrite,
      cacheWrite1hPerMTok: cacheWrite1h,
      ...(CLAUDE_FAST[model] === undefined ? {} : { fast: CLAUDE_FAST[model] }),
      ...(BEFORE_GEO_PRICING.has(model) ? {} : { regionMultipliers: US_INFERENCE }),
    });
  }
});

test("every flat Gemini route carries the Standard paid-tier rates the page lists", async () => {
  await using root = await createRuntimeRoot();
  for (const [model, input, output, cacheRead] of GEMINI_FLAT) {
    const resolved = await wireConnection(root, { task: "chat", providerId: "google", model });
    expect(resolved.features.pricing, model).toEqual({ inputPerMTok: input, outputPerMTok: output, cacheReadPerMTok: cacheRead });
  }
});

test("a Gemini id the vendor answers 404 for carries no route price, while the id it names as replacement does", async () => {
  await using root = await createRuntimeRoot();
  for (const model of ["gemini-4-argon", "gemini-2.5-flash-lite"]) {
    expect((await wireConnection(root, { task: "chat", providerId: "google", model })).features.pricing, model).toBeUndefined();
  }
  expect((await wireConnection(root, { task: "chat", providerId: "google", model: "gemini-4-carbon" })).features.pricing).toMatchObject({ inputPerMTok: 4 });
});

// Each model's text, image and video rate and cache read beside its audio input rate, then output, Standard paid tier
// per 1M tokens, read from ai.google.dev/gemini-api/docs/pricing 2026-12-05.
type GeminiAudioRow = readonly [model: string, input: number, cacheRead: number, audioInput: number, audioCacheRead: number, output: number];

const GEMINI_AUDIO_SPLIT: readonly GeminiAudioRow[] = [
  ["gemini-3-flash-preview", 0.5, 0.05, 1, 0.1, 3],
  ["gemini-3.1-flash-lite", 0.25, 0.025, 0.5, 0.05, 1.5],
];

test("a Gemini model that bills audio input and its cache reads above text carries both sets of rates", async () => {
  await using root = await createRuntimeRoot();
  for (const [model, input, cacheRead, audioInput, audioCacheRead, output] of GEMINI_AUDIO_SPLIT) {
    const resolved = await wireConnection(root, { task: "chat", providerId: "google", model });
    expect(resolved.features.pricing, model).toEqual({
      inputPerMTok: input,
      outputPerMTok: output,
      cacheReadPerMTok: cacheRead,
      inputByModality: { audio: { inputPerMTok: audioInput, cacheReadPerMTok: audioCacheRead } },
    });
  }
});

test("a Gemini model whose price steps on a date carries the price before it and the step", async () => {
  await using root = await createRuntimeRoot();
  for (const model of ["gemini-3.8-flash", "gemini-3.6-flash"]) {
    const resolved = await wireConnection(root, { task: "chat", providerId: "google", model });
    expect(resolved.features.pricing, model).toEqual({
      inputPerMTok: 0.75,
      outputPerMTok: 3.75,
      cacheReadPerMTok: 0.075,
      datedSteps: [{ from: "2027-01-01", inputPerMTok: 1.5, outputPerMTok: 7.5, cacheReadPerMTok: 0.15 }],
    });
  }
});

test("a dated snapshot reads its generation's price, and the same model through OpenRouter takes no direct price", async () => {
  await using root = await createRuntimeRoot();
  const snapshot = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "gpt-4o-mini-2024-07-18" });
  expect(snapshot.features.pricing).toEqual({ inputPerMTok: 0.15, outputPerMTok: 0.6, cacheReadPerMTok: 0.075 });
  const routed = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "openai/gpt-4o-mini" });
  expect(routed.features.pricing).toBeUndefined();
});

// 1,000 prompt tokens of which 400 are a cache read, and 500 output: (600 x input + 400 x cache read + 500 x output) / 1M.
const CACHED_TURN = { deltas: ["ok"], tokensIn: 1000, tokensOut: 500, cacheRead: 400 } as const;

test("an OpenAI turn on a flat route records its cost from the curated price", async () => {
  // gpt-5-mini: 600 x 0.25 + 400 x 0.025 + 500 x 2 = 1,160 micro-dollars.
  const { turn } = await driveChat(
    { wire: WIRE.openaiCompat, api: "chat-completions" },
    { providerId: OPENAI_PROVIDER_ID, model: "gpt-5-mini", script: { ...CACHED_TURN, stop: "stop" } },
  );
  expect(turn.usage.costUsd).toBeCloseTo(0.001_16, 9);
  expect(turn.usage.costProvenance).toBe("estimated");
});

test("an OpenAI turn on a route no curated row prices records no cost", async () => {
  const { turn } = await driveChat(
    { wire: WIRE.openaiCompat, api: "chat-completions" },
    { providerId: OPENAI_PROVIDER_ID, model: "gpt-4.1-nano", script: { ...CACHED_TURN, stop: "stop" } },
  );
  expect(turn.usage).toMatchObject({ costUsd: null, costProvenance: "unrecorded", costDetails: { unpricedReason: "no-price" } });
});

test("a Claude turn on a flat route records its cost from the curated price, a dated snapshot included", async () => {
  // claude-sonnet-5-5: 600 x 2 + 400 x 0.1 + 500 x 10 = 6,240 micro-dollars.
  const { turn } = await driveChat(
    { wire: WIRE.anthropicMessages, api: "anthropic-messages" },
    { providerId: "anthropic", model: "claude-sonnet-5-5-20261101", script: { ...CACHED_TURN, stop: "end_turn" } },
  );
  expect(turn.usage.costUsd).toBeCloseTo(0.006_24, 9);
  expect(turn.usage.costProvenance).toBe("estimated");
});

test("a Gemini turn on a flat route records its cost from the curated price", async () => {
  // gemini-4-neon: 600 x 3 + 400 x 0.15 + 500 x 15 = 9,360 micro-dollars.
  const { turn } = await driveChat(
    { wire: WIRE.googleGenerativeAi, api: "google-generative-ai" },
    { providerId: "google", model: "gemini-4-neon", script: { ...CACHED_TURN, stop: "stop" } },
  );
  expect(turn.usage.costUsd).toBeCloseTo(0.009_36, 9);
  expect(turn.usage.costProvenance).toBe("estimated");
});

test("the OpenAI price is the direct route's: the same model through OpenRouter takes none from the curated row", async () => {
  await using root = await createRuntimeRoot();
  const routed = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "openai/gpt-5.5" });
  expect(routed.features.pricing).toBeUndefined();
});

const GEMINI_ROUTE = { wire: "google-generative-ai", api: "google-generative-ai" } as const;
const UNCACHED_TURN = { deltas: ["ok"], tokensIn: 1000, tokensOut: 500, stop: "stop" } as const;

test("a Gemini turn that carried audio pays the audio rate on the audio tokens and the text rate on the rest", async () => {
  // gemini-3.1-flash-lite: 600 x 0.25 + 400 x 0.5 + 500 x 1.5 = 1,100 micro-dollars.
  const { turn } = await driveChat(GEMINI_ROUTE, {
    providerId: "google",
    model: "gemini-3.1-flash-lite",
    script: {
      ...UNCACHED_TURN,
      promptModalities: [
        { modality: "TEXT", tokenCount: 600 },
        { modality: "AUDIO", tokenCount: 400 },
      ],
    },
  });
  expect(turn.usage.costUsd).toBeCloseTo(0.0011, 9);
  expect(turn.usage.costProvenance).toBe("estimated");
});

// A cached audio turn as GenerateContent reports it: 1,000 prompt tokens, 400 of them a cache read, split by modality on
// both the prompt (`promptTokensDetails`) and the cache read (`cacheTokensDetails`).
const CACHED_AUDIO_TURN = {
  ...UNCACHED_TURN,
  cacheRead: 400,
  promptModalities: [
    { modality: "TEXT", tokenCount: 600 },
    { modality: "AUDIO", tokenCount: 400 },
  ],
} as const;

test("a cached Gemini audio turn pays each modality's cache rate on its cached tokens and its input rate on the rest", async () => {
  // gemini-3.1-flash-lite: audio 100 uncached x 0.5 + 300 cached x 0.05; text 500 uncached x 0.25 + 100 cached x 0.025;
  // output 500 x 1.5. That is 50 + 15 + 125 + 2.5 + 750 = 942.5 micro-dollars.
  const { turn } = await driveChat(GEMINI_ROUTE, {
    providerId: "google",
    model: "gemini-3.1-flash-lite",
    script: {
      ...CACHED_AUDIO_TURN,
      cacheModalities: [
        { modality: "TEXT", tokenCount: 100 },
        { modality: "AUDIO", tokenCount: 300 },
      ],
    },
  });
  expect(turn.usage).toMatchObject({
    costProvenance: "estimated",
    tokenDetails: {
      cacheRead: [
        { modality: "text", tokens: 100 },
        { modality: "audio", tokens: 300 },
      ],
    },
  });
  expect(turn.usage.costUsd).toBeCloseTo(0.000_942_5, 12);
});

test("a cached Gemini audio turn whose cache read the provider did not split records why it has no cost", async () => {
  const { turn } = await driveChat(GEMINI_ROUTE, { providerId: "google", model: "gemini-3.1-flash-lite", script: CACHED_AUDIO_TURN });
  expect(turn.usage).toMatchObject({ costUsd: null, costProvenance: "unrecorded", costDetails: { unpricedReason: "cache-modality-split-missing" } });
});

test("a Gemini text turn on an audio-split price pays the text rate throughout", async () => {
  // gemini-3.1-flash-lite: 1,000 x 0.25 + 500 x 1.5 = 1,000 micro-dollars.
  const { turn } = await driveChat(GEMINI_ROUTE, {
    providerId: "google",
    model: "gemini-3.1-flash-lite",
    script: { ...UNCACHED_TURN, promptModalities: [{ modality: "TEXT", tokenCount: 1000 }] },
  });
  expect(turn.usage.costUsd).toBeCloseTo(0.001, 9);
  expect(turn.usage.costProvenance).toBe("estimated");
});

test("a Gemini turn on a stepped price pays the price in force on its own date", async () => {
  // gemini-3.8-flash before 2027-01-01: 1,000 x 0.75 + 500 x 3.75 = 2,625 micro-dollars.
  const before = await driveChat(GEMINI_ROUTE, { providerId: "google", model: "gemini-3.8-flash", script: UNCACHED_TURN });
  expect(before.turn.usage.costUsd).toBeCloseTo(0.002_625, 9);
  // From the step's first instant: 1,000 x 1.5 + 500 x 7.5 = 5,250 micro-dollars.
  const after = await driveChat(GEMINI_ROUTE, {
    providerId: "google",
    model: "gemini-3.8-flash",
    script: UNCACHED_TURN,
    clock: createFrozenClock(Date.parse("2027-01-01T00:00:00Z")),
  });
  expect(after.turn.usage.costUsd).toBeCloseTo(0.005_25, 9);
  expect(after.turn.usage.costProvenance).toBe("estimated");
});

// DeepSeek bills half price off-peak; peak is 01:00-04:00 and 06:00-10:00 UTC, Monday to Friday
// (api-docs.deepseek.com/quick_start/pricing, read 2026-12-05). 2026-12-07 is a Monday and 2026-12-12 a Saturday.
const DEEPSEEK_RATES = {
  "deepseek-flash": {
    offPeak: { inputPerMTok: 0.15, outputPerMTok: 0.6, cacheReadPerMTok: 0.003 },
    peak: { inputPerMTok: 0.3, outputPerMTok: 1.2, cacheReadPerMTok: 0.006 },
  },
  "deepseek-v4-pro": {
    offPeak: { inputPerMTok: 0.66, outputPerMTok: 1.98, cacheReadPerMTok: 0.022 },
    peak: { inputPerMTok: 1.32, outputPerMTok: 3.96, cacheReadPerMTok: 0.044 },
  },
};
const WINDOW_EDGES: readonly { readonly at: string; readonly band: "offPeak" | "peak" }[] = [
  { at: "2026-12-07T00:59:59Z", band: "offPeak" },
  { at: "2026-12-07T01:00:00Z", band: "peak" },
  { at: "2026-12-07T03:59:59Z", band: "peak" },
  { at: "2026-12-07T04:00:00Z", band: "offPeak" },
  { at: "2026-12-07T05:59:59Z", band: "offPeak" },
  { at: "2026-12-07T06:00:00Z", band: "peak" },
  { at: "2026-12-07T09:59:59Z", band: "peak" },
  { at: "2026-12-07T10:00:00Z", band: "offPeak" },
  { at: "2026-12-12T02:00:00Z", band: "offPeak" },
];

test("each DeepSeek model pays its peak rates inside each weekday window and its off-peak rates at every edge outside", async () => {
  await using root = await createRuntimeRoot();
  for (const [model, rates] of Object.entries(DEEPSEEK_RATES)) {
    const pricing = present((await wireConnection(root, { task: "chat", providerId: "deepseek", model })).features.pricing);
    for (const { at, band } of WINDOW_EDGES) {
      expect(ratesFor(pricing, 1000, Date.parse(at)), `${model} at ${at}`).toEqual(rates[band]);
    }
  }
});

test("a DeepSeek turn's estimated cost follows the clock: peak inside a window, half of it outside", async () => {
  const route = { wire: "openai-compat", api: "chat-completions" } as const;
  // deepseek-flash, 1,000 input and 500 output: 1,000 x 0.3 + 500 x 1.2 = 900 micro-dollars at peak, 450 off-peak.
  const peak = await driveChat(route, {
    providerId: "deepseek",
    model: "deepseek-flash",
    script: UNCACHED_TURN,
    clock: createFrozenClock(Date.parse("2026-12-07T02:00:00Z")),
  });
  const offPeak = await driveChat(route, {
    providerId: "deepseek",
    model: "deepseek-flash",
    script: UNCACHED_TURN,
    clock: createFrozenClock(Date.parse("2026-12-07T12:00:00Z")),
  });
  expect({ peak: peak.turn.usage.costUsd, offPeak: offPeak.turn.usage.costUsd }).toEqual({
    peak: expect.closeTo(0.0009, 9),
    offPeak: expect.closeTo(0.000_45, 9),
  });
  expect(peak.turn.usage.costProvenance).toBe("estimated");
});
