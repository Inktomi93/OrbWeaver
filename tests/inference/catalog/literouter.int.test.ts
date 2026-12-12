// @subject packages/inference/src/catalog/endpoint.ts
// LiteRouter's list states each model's native window, but the window a request runs is the variant's (Model naming
// page) or, on the plain and metered variants, the account's chat-memory setting, which nothing states. So a variant
// with a documented window reports it, the rest stay assumed, and the native window bounds every one of them.
import type { GenerationCapability, GenerationRead, ModelListing } from "@orb/contracts/inference";
import { contextLimitSource, GENERATION_FLOOR, LITEROUTER_PROVIDER_ID, requireGenerationRead, TOOLS_PARAMETER } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { namedItems, refusedLimitsLine } from "#inference/backends/wire/list-copy.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const PROVIDER = LITEROUTER_PROVIDER_ID;
const NATIVE = 131_072;
const SMALL_NATIVE = 4096;
const OUTPUT = 32_768;
const FREE_WINDOW = 5000;

// The live list's row shape (trimmed), under ids no curated row names.
function row(id: string, variant: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    ["display_name"]: `Model ${id}`,
    object: "model",
    type: "chat",
    variant,
    ["context_window"]: NATIVE,
    ["max_output_tokens"]: OUTPUT,
    ["input_modalities"]: ["text", "image"],
    capabilities: { tools: true, reasoning: false, vision: true, ["structured_output"]: true },
    ["price_usd_per_1m"]: { input: 3, output: 6 },
    ...extra,
  };
}

// Two rows of the keyed live list (`GET /v1/models`), cut to the reasoning fields: one whose thinking the reply shows and
// whose parameters name the effort field, and one that thinks and returns none of it, yet still flags `reasoning`.
const VISIBLE_THINKER_ID = "glm-5.4";
const HIDDEN_THINKER_ID = "glm-5.3-flash";
// The recorded price fields: every variant repeats the upstream's list price, and only `:payg` adds what it bills per token.
const LIST_PRICE = { ["price_usd_per_1m"]: { input: 2.1, output: 6.6, ["cache_read"]: 0.26, ["cache_write"]: 0.099 } };
const PAYG_PRICE = { input: 0.1486, output: 0.4668, ["cache_read"]: 0.0454 };
const METERED_ID = "glm-5.4:metered";
const PAYG_ID = "glm-5.4:payg";
const METERED_ROW = row(METERED_ID, "metered", { ...LIST_PRICE, ["model_cost"]: 2.59, credits: 2.59, metered: true, payg: false, ["minimum_tier"]: "plus" });
const PAYG_ROW = row(PAYG_ID, "payg", {
  ...LIST_PRICE,
  ["model_cost"]: null,
  credits: null,
  metered: false,
  payg: true,
  ["minimum_tier"]: "basic",
  ["payg_usd_per_1m"]: PAYG_PRICE,
  ["payg_credits_per_1m"]: { input: 743, output: 2334, ["cache_read"]: 227 },
});
// A cache-read rate far past any hosted price: a list error, which prices no cached read.
const WILD_CACHE_ID = "glm-5.5:payg";
const WILD_CACHE_ROW = row(WILD_CACHE_ID, "payg", {
  ...LIST_PRICE,
  payg: true,
  ["payg_usd_per_1m"]: { ...PAYG_PRICE, ["cache_read"]: 1e9 },
});
const VISIBLE_THINKER = row(VISIBLE_THINKER_ID, "base", {
  ...LIST_PRICE,
  ["model_cost"]: 1.56,
  credits: 1.56,
  metered: false,
  payg: false,
  capabilities: { tools: true, reasoning: true, vision: true, ["structured_output"]: true },
  ["capability_details"]: { reasoning: { status: "supported" } },
  ["supported_parameters"]: ["include_reasoning", "max_tokens", "reasoning", "reasoning_effort", "temperature", "tools", "top_p"],
});
const HIDDEN_THINKER = row(HIDDEN_THINKER_ID, "base", {
  capabilities: { tools: true, reasoning: true, vision: false, ["structured_output"]: false },
  ["capability_details"]: {
    reasoning: {
      status: "reasoning_hidden",
      note: "The model thinks before it answers, but the reasoning text is not returned in the response. The answer still benefits from it.",
    },
  },
  ["supported_parameters"]: ["include_reasoning", "max_tokens", "reasoning", "reasoning_effort", "temperature", "tools", "top_p"],
});

const LIST = {
  object: "list",
  data: [
    row("lr/base", "base"),
    row("lr/metered", "metered"),
    row("lr/full", "full-context"),
    row("lr/metered-full", "metered:full-context"),
    row("lr/payg", "payg"),
    row("lr/32k", "32k-context"),
    row("lr/256k", "256k-context"),
    row("lr/free", "free"),
    row("lr/unknown", "some-new-variant"),
    row("lr/small-base", "base", { ["context_window"]: SMALL_NATIVE, ["max_output_tokens"]: 1024 }),
    VISIBLE_THINKER,
    HIDDEN_THINKER,
    METERED_ROW,
    PAYG_ROW,
    WILD_CACHE_ROW,
    row("lr/painter", "base", { type: "image", ["input_modalities"]: ["text"] }),
    row("lr/plain-samplers", "full-context", { ["supported_parameters"]: ["max_tokens", "tools", "temperature", "top_p"] }),
    row("lr/min-p", "full-context", { ["supported_parameters"]: ["max_tokens", "tools", "temperature", "top_p", "min_p"] }),
    row("lr/hostile", "full-context", {
      ["context_window"]: "big",
      capabilities: { tools: "yes", vision: true },
      ["payg_usd_per_1m"]: { input: -1, output: 6 },
    }),
  ],
};

function host(): typeof fetch {
  return () => Promise.resolve(Response.json(LIST));
}

async function draftListing(root: ServerTestHarness): Promise<ModelListing> {
  return await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId: PROVIDER,
    key: RUNTIME_KEY,
    signal: new AbortController().signal,
  });
}

function entry(listing: ModelListing, id: string): Extract<ModelListing, { listed: true }>["models"][number] | undefined {
  return listing.listed ? listing.models.find((model) => model.id === id) : undefined;
}

async function readOf(root: ServerTestHarness, model: string): Promise<GenerationRead> {
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: PROVIDER, key: RUNTIME_KEY });
  const created = await root.services.connection.create({ principal, providerId: PROVIDER, credentialId: credential.id, baseUrl: null, model });
  return requireGenerationRead(
    capabilityReadOf(await root.services.connection.capabilities({ reach: "full", principal, connectionId: created.id, signal: new AbortController().signal })),
  );
}

async function capabilityOf(root: ServerTestHarness, model: string): Promise<GenerationCapability> {
  return (await readOf(root, model)).generation;
}

const WINDOWS: readonly { readonly model: string; readonly window: number | null }[] = [
  { model: "lr/base", window: null },
  { model: "lr/metered", window: null },
  { model: "lr/full", window: NATIVE },
  { model: "lr/metered-full", window: NATIVE },
  { model: "lr/payg", window: NATIVE },
  { model: "lr/32k", window: 32_000 },
  // A named budget above the native window runs the native one.
  { model: "lr/256k", window: NATIVE },
  { model: "lr/free", window: FREE_WINDOW },
  { model: "lr/unknown", window: null },
];

test.for(WINDOWS)("$model reports window $window, or stays assumed when null", async ({ model, window }) => {
  await using root = await createRuntimeRoot({ providerFetch: host() });
  const read = await readOf(root, model);
  // An unreported window is the generic floor, a guess.
  const expected = window === null ? { window: GENERATION_FLOOR.context.window, source: "guessed" } : { window, source: "reported" };
  expect({ window: read.generation.context.window, source: contextLimitSource(read) }).toEqual(expected);
});

test("an assumed window carries the native window beside it as the trained maximum", async () => {
  await using root = await createRuntimeRoot({ providerFetch: host() });
  const read = await readOf(root, "lr/base");
  expect({ window: read.generation.context.window, source: contextLimitSource(read), trained: read.generation.context.trained }).toEqual({
    window: GENERATION_FLOOR.context.window,
    source: "guessed",
    trained: NATIVE,
  });
});

test("an assumed window never runs past a small native window", async () => {
  await using root = await createRuntimeRoot({ providerFetch: host() });
  const read = await readOf(root, "lr/small-base");
  const { context, output } = read.generation;
  expect({ window: context.window, source: contextLimitSource(read), outputMax: output.maxTokens.max }).toEqual({
    window: SMALL_NATIVE,
    source: "guessed",
    outputMax: 1024,
  });
});

test("the list keeps chat models with each one's stated input and tools", async () => {
  await using root = await createRuntimeRoot({ providerFetch: host() });
  const listing = await draftListing(root);
  expect(entry(listing, "lr/base")).toMatchObject({
    name: "Model lr/base",
    inputModalities: ["text", "image"],
    supportedParameters: [TOOLS_PARAMETER],
    maxCompletionTokens: OUTPUT,
  });
  // One wrong field states nothing; the row and its other fields stay.
  expect(entry(listing, "lr/hostile")).toMatchObject({ contextLength: null, supportedParameters: [], inputModalities: ["text", "image"] });
  expect(entry(listing, "lr/hostile")).not.toHaveProperty("pricing");
});

// A base id bills credits by length step and a `:metered` id per 5,000 input tokens, neither per output token, so no
// dollar price per token describes them; a `:payg` id bills per token what `payg_usd_per_1m` states, not the list price.
test("a pay-per-token id prices at its own per-token bill, and a base or metered id states no per-token price", async () => {
  await using root = await createRuntimeRoot({ providerFetch: host() });
  const listing = await draftListing(root);
  expect({
    base: entry(listing, VISIBLE_THINKER_ID)?.pricing,
    metered: entry(listing, METERED_ID)?.pricing,
    payg: entry(listing, PAYG_ID)?.pricing,
    wildCache: entry(listing, WILD_CACHE_ID)?.pricing,
  }).toEqual({
    base: undefined,
    metered: undefined,
    payg: { inputPerMTok: PAYG_PRICE.input, outputPerMTok: PAYG_PRICE.output, cacheReadPerMTok: PAYG_PRICE["cache_read"] },
    wildCache: { inputPerMTok: PAYG_PRICE.input, outputPerMTok: PAYG_PRICE.output },
  });
});

// The list is not filtered by the account's plan, so each row's lowest plan is shown beside it and nothing is left out.
test("each listed id carries the lowest plan its row names, and a row that names none carries none", async () => {
  await using root = await createRuntimeRoot({ providerFetch: host() });
  const listing = await draftListing(root);
  expect({
    metered: entry(listing, METERED_ID)?.minimumPlan,
    payg: entry(listing, PAYG_ID)?.minimumPlan,
    unstated: entry(listing, VISIBLE_THINKER_ID)?.minimumPlan,
  }).toEqual({ metered: "plus", payg: "basic", unstated: undefined });
});

test("a row whose thinking the reply shows offers its efforts and an off switch, and a hidden thinker offers no thinking", async () => {
  await using root = await createRuntimeRoot({ providerFetch: host() });
  const visible = (await capabilityOf(root, VISIBLE_THINKER_ID)).reasoning;
  expect({
    mode: visible.mode,
    enabled: visible.enabled,
    effortLevels: visible.effortLevels,
    mandatory: visible.mandatory,
    defaultEnabled: visible.defaultEnabled,
  }).toEqual({
    mode: "effort",
    enabled: true,
    effortLevels: ["low", "medium", "high"],
    mandatory: undefined,
    // Whether an omitted effort thinks depends on the upstream (a Claude id does not, a DeepSeek id does), so none is stated.
    defaultEnabled: undefined,
  });
  expect((await capabilityOf(root, HIDDEN_THINKER_ID)).reasoning.enabled).toBe(false);
});

// The list's `supported_parameters` names the request fields a model takes; the chat route accepts any field silently,
// so the list is the only word on which samplers a model honours.
test("a model whose list row omits a sampler has that knob not honoured, and one that lists it has it", async () => {
  await using root = await createRuntimeRoot({ providerFetch: host() });
  const plain = (await capabilityOf(root, "lr/plain-samplers")).sampling;
  expect({ temperature: plain.temperature !== undefined, topP: plain.topP !== undefined, minP: plain.minP }).toEqual({
    temperature: true,
    topP: true,
    minP: undefined,
  });
  expect((await capabilityOf(root, "lr/min-p")).sampling.minP).toBeDefined();
});

// A row whose type is missing, malformed or one the reader does not know states no model, so the list leaves it out
// rather than guess chat.
const KIND_LIST = {
  object: "list",
  data: [
    row("lr/chat", "base"),
    row("lr/painter-too", "base", { type: "image" }),
    row("lr/untyped", "base", { type: undefined }),
    row("lr/numbered", "base", { type: 5 }),
    row("lr/blank", "base", { type: "" }),
    row("lr/speaker", "base", { type: "audio" }),
  ],
};

test("a row with no type, a type that is not a string, or a type the reader does not know lists as no model", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(KIND_LIST)) });
  const listing = await draftListing(root);
  expect(listing.listed ? listing.models.map((model) => model.id) : []).toEqual(["lr/chat", "lr/painter-too"]);
});

// The live list's image rows state no window, price or input, and mark the kind in `type` (Image Generation page).
const IMAGE_ROW = { id: "lr/sdxl", ["display_name"]: "SDXL", object: "model", type: "image", modality: ["image"], variant: "base", ["price_usd_per_1m"]: [] };

test("an image row lists as a model that takes a text prompt and returns an image", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json({ object: "list", data: [IMAGE_ROW] })) });
  expect(entry(await draftListing(root), IMAGE_ROW.id)).toMatchObject({ name: "SDXL", inputModalities: ["text"], outputModalities: ["image"] });
  const generation = await capabilityOf(root, IMAGE_ROW.id);
  expect({ input: generation.input, output: generation.output.modalities, imageEdit: generation.image?.edit }).toEqual({
    input: ["text"],
    output: ["image"],
    imageEdit: undefined,
  });
});

const LOG_SCAN_LIMIT = 200;

test("an output cap above the row's own window lists the row without the cap and is named on the warn line, and the row beside it keeps its cap", async () => {
  const page = {
    object: "list",
    data: [row("lite/in-window", "base"), row("lite/over-cap", "base", { ["context_window"]: 100_000, ["max_output_tokens"]: 200_000 })],
  };
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(page)), logLevel: "warn" });
  const listing = await draftListing(root);
  expect(listing.listed ? listing.models.map((model) => [model.id, model.contextLength, model.maxCompletionTokens]) : listing).toEqual([
    ["lite/in-window", null, OUTPUT],
    ["lite/over-cap", null, null],
  ]);
  expect(root.observability.logLines(LOG_SCAN_LIMIT).join("\n")).toContain(refusedLimitsLine("LiteRouter models", 1, "lite/over-cap: max_output_tokens"));
});

test("a zero or negative window and cap list the row without the cap, each named on the warn line, and a cap equal to its window is kept", async () => {
  const page = {
    object: "list",
    data: [
      row("lite/in-window", "base"),
      row("lite/zero", "base", { ["context_window"]: 0, ["max_output_tokens"]: -5 }),
      row("lite/at-cap", "base", { ["context_window"]: 100_000, ["max_output_tokens"]: 100_000 }),
    ],
  };
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(page)), logLevel: "warn" });
  const listing = await draftListing(root);
  // The base variant's window is unstated by design, so the window column is null for every row; the cap column is the proof.
  expect(listing.listed ? listing.models.map((model) => [model.id, model.contextLength, model.maxCompletionTokens]) : listing).toEqual([
    ["lite/in-window", null, OUTPUT],
    ["lite/zero", null, null],
    ["lite/at-cap", null, 100_000],
  ]);
  expect(root.observability.logLines(LOG_SCAN_LIMIT).join("\n")).toContain(
    refusedLimitsLine("LiteRouter models", 2, namedItems(["lite/zero: context_window", "lite/zero: max_output_tokens"])),
  );
});
