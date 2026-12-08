// @subject packages/inference/src/catalog/endpoint.ts
// NanoGPT states each model's limits only in its detailed list. A stated window and output cap are reported on the
// connection; a model the list leaves null runs on the floor, a guess.
import type { Capability, DeclaredCapability, GenerationRead, ModelListing } from "@orb/contracts/inference";
import {
  BUILTIN_PROVIDERS,
  contextLimitSource,
  declaredCapabilitySchema,
  isGuessed,
  leafAt,
  NANOGPT_PROVIDER_ID,
  outputLimitSource,
  requireGenerationRead,
  TOOLS_PARAMETER,
} from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import type { OpenAiServer } from "@orb/testkit/node/helpers";
import { capabilityReadOf, openAiServer, resolvedFor, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { namedItems, refusedLimitsLine } from "#inference/backends/wire/list-copy.ts";
import { NANOGPT_DETAILED_PATH } from "#inference/catalog/readers/nanogpt.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const NANOGPT = BUILTIN_PROVIDERS.find((provider) => provider.id === NANOGPT_PROVIDER_ID);
const STATED_MODEL = "vendor/stated-limits";
const STATED_NAME = "Stated Limits";
const UNSTATED_MODEL = "vendor/unlisted-limits";
const STATED_WINDOW = 262_144;
const STATED_OUTPUT = 32_768;
const PROMPT_PER_MILLION = 2;
const COMPLETION_PER_MILLION = 10;
// The API reference states cache prices per thousand tokens: 0.0001 is 0.1 per million.
const CACHE_READ_PER_THOUSAND = 0.0001;

// The docs' detailed-mode row shape under an id no curated row names, so every figure comes from the list, and a
// row whose limits the list leaves null.
const DETAILED_LIST = {
  object: "list",
  data: [
    {
      id: STATED_MODEL,
      object: "model",
      name: STATED_NAME,
      ["context_length"]: STATED_WINDOW,
      ["max_output_tokens"]: STATED_OUTPUT,
      capabilities: { vision: true, reasoning: true, ["tool_calling"]: true, ["parallel_tool_calls"]: false, ["structured_output"]: true },
      pricing: {
        prompt: PROMPT_PER_MILLION,
        completion: COMPLETION_PER_MILLION,
        cacheReadInputPer1kTokens: CACHE_READ_PER_THOUSAND,
        currency: "USD",
        unit: "per_million_tokens",
      },
    },
    {
      id: UNSTATED_MODEL,
      object: "model",
      ["context_length"]: null,
      ["max_output_tokens"]: null,
      capabilities: { vision: false },
      pricing: { prompt: null, completion: 1 },
    },
  ],
};

/** The built-in row's API root, the base every request path hangs from. */
function apiRoot(): string {
  const { baseUrl } = nanoGpt();
  if (baseUrl === undefined) {
    throw new Error("the built-in NanoGPT row carries no baseUrl");
  }
  return baseUrl;
}

function nanoGpt(): NonNullable<typeof NANOGPT> {
  if (NANOGPT === undefined) {
    throw new Error("the built-in providers carry no NanoGPT row");
  }
  return NANOGPT;
}

interface Seen {
  readonly url: string;
  readonly authorization: string | null;
}

// The chat list on its read; the embedding and rerank lists beside it answer empty.
function nanoGptHost(seen: Seen[], list: unknown = DETAILED_LIST): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    seen.push({ url: request.url, authorization: request.headers.get("authorization") });
    return Promise.resolve(Response.json(new URL(request.url).pathname.endsWith("/models") ? list : { object: "list", data: [] }));
  };
}

async function draftListing(root: ServerTestHarness): Promise<ModelListing> {
  return await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId: nanoGpt().id,
    key: RUNTIME_KEY,
    signal: new AbortController().signal,
  });
}

function listedEntry(listing: ModelListing, id: string): Extract<ModelListing, { listed: true }>["models"][number] | undefined {
  return listing.listed ? listing.models.find((model) => model.id === id) : undefined;
}

function generationOf(capability: Capability): Extract<Capability, { kind: "generation" }>["generation"] {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}, not a generation model`);
  }
  return capability.generation;
}

type CapabilityView = Extract<Awaited<ReturnType<ServerTestHarness["services"]["connection"]["capabilities"]>>, { readonly state: "read" }>;

async function connectionView(root: ServerTestHarness, model: string): Promise<CapabilityView> {
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: nanoGpt().id, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId: nanoGpt().id, credentialId: credential.id, baseUrl: null, model });
  return capabilityReadOf(
    await root.services.connection.capabilities({ reach: "full", principal, connectionId: row.id, signal: new AbortController().signal }),
  );
}

async function connectionCapability(root: ServerTestHarness, model: string): Promise<Capability> {
  return (await connectionView(root, model)).capability;
}

/** Where a generation read's window and output cap come from. */
function limitSources(read: GenerationRead): { readonly window: string; readonly output: string } {
  return { window: contextLimitSource(read), output: outputLimitSource(read.leaves) };
}

test("the add dialog reads the detailed list under the typed key and lists each model's stated facts", async () => {
  const seen: Seen[] = [];
  await using root = await createRuntimeRoot({ providerFetch: nanoGptHost(seen) });
  const listing = await draftListing(root);
  expect(seen[0]).toEqual({ url: `${apiRoot()}${NANOGPT_DETAILED_PATH}`, authorization: `Bearer ${RUNTIME_KEY}` });
  expect(listedEntry(listing, STATED_MODEL)).toMatchObject({
    name: STATED_NAME,
    contextLength: STATED_WINDOW,
    maxCompletionTokens: STATED_OUTPUT,
    pricing: { inputPerMTok: 2, outputPerMTok: 10 },
    inputModalities: ["text", "image"],
    supportedParameters: [TOOLS_PARAMETER],
  });
  const unstated = listedEntry(listing, UNSTATED_MODEL);
  expect(unstated).toMatchObject({ id: UNSTATED_MODEL, contextLength: null, supportedParameters: [] });
  // Half a price prices nothing: the unstated prompt rate leaves the row unpriced, never free.
  expect(unstated).not.toHaveProperty("pricing");
});

test("a connection on a model the list states limits for reports its window and output cap", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGptHost([]) });
  const view = await connectionView(root, STATED_MODEL);
  expect(view.capability).toMatchObject({
    kind: "generation",
    generation: { context: { window: STATED_WINDOW }, output: { maxTokens: { max: STATED_OUTPUT }, structured: ["schema"] } },
  });
  expect(limitSources(requireGenerationRead(view))).toEqual({ window: "reported", output: "reported" });
});

test("a connection on a model the list leaves null runs on the floor, a guess", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGptHost([]) });
  expect(limitSources(requireGenerationRead(await connectionView(root, UNSTATED_MODEL)))).toEqual({ window: "guessed", output: "guessed" });
  // Positive control: the same list's stated row is no guess, so the guess comes from the null.
  expect(contextLimitSource(requireGenerationRead(await connectionView(root, STATED_MODEL)))).toBe("reported");
});

// Rows a list could send beside a good one: each wrong field states nothing and leaves its neighbours stated.
const GOOD_ROW = DETAILED_LIST.data[0];
const HOSTILE_LIST = {
  object: "list",
  data: [
    GOOD_ROW,
    { id: "hostile/flag", capabilities: { vision: "yes", ["tool_calling"]: true }, ["context_length"]: "131072" },
    { id: "hostile/price", pricing: { prompt: -1, completion: 2 } },
    { id: "hostile/cap-above-window", ["context_length"]: 8192, ["max_output_tokens"]: 1_000_000 },
    { id: "hostile/image-only", architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["image"] } },
    { id: "" },
    "not a row",
  ],
};

test("a malformed field states nothing while its neighbours, and the good rows beside it, still state theirs", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGptHost([], HOSTILE_LIST) });
  const listing = await draftListing(root);
  expect(listing.listed ? listing.models.map((model) => model.id) : []).toEqual([STATED_MODEL, "hostile/flag", "hostile/price", "hostile/cap-above-window"]);
  expect(listedEntry(listing, STATED_MODEL)).toMatchObject({ contextLength: STATED_WINDOW, maxCompletionTokens: STATED_OUTPUT });
  expect(listedEntry(listing, "hostile/flag")).toMatchObject({ contextLength: null, supportedParameters: [TOOLS_PARAMETER], inputModalities: [] });
  expect(listedEntry(listing, "hostile/price")).not.toHaveProperty("pricing");
  expect(listedEntry(listing, "hostile/cap-above-window")).toMatchObject({ contextLength: 8192 });
  expect(listedEntry(listing, "hostile/cap-above-window")?.maxCompletionTokens ?? null).toBeNull();
});

// The live list's effort shapes: a thinker that can stop, one that cannot, and a word outside our levels.
const THINKER_LIST = {
  object: "list",
  data: [
    { id: "vendor/switchable", capabilities: { reasoning: true }, ["reasoning_efforts"]: ["none", "low", "high", "turbo"] },
    { id: "vendor/always-thinks", capabilities: { reasoning: true }, ["reasoning_efforts"]: ["low", "medium", "high", "xhigh", "max"] },
  ],
};

test("a thinker offers only the efforts its row lists, and one whose list has no none is mandatory", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGptHost([], THINKER_LIST) });
  const switchable = generationOf(await connectionCapability(root, "vendor/switchable")).reasoning;
  expect(switchable).toMatchObject({ mode: "effort", effortLevels: ["low", "high"] });
  expect(switchable.mandatory).toBeUndefined();
  expect(generationOf(await connectionCapability(root, "vendor/always-thinks")).reasoning).toMatchObject({
    effortLevels: ["low", "medium", "high", "xhigh", "max"],
    mandatory: true,
  });
});

// The probed detailed list's rows for the two models the Extended Thinking page names (2026-12-06, trimmed to the
// fields the reader keeps): DeepSeek Flash lists `none` and answered with no reasoning when no effort was named; Claude
// Opus 5.5 lists no `none` and answers `reasoning_required` to one.
const RECORDED_THINKERS = {
  object: "list",
  data: [
    {
      id: "deepseek/deepseek-v4-flash-latest",
      name: "DeepSeek Flash Latest",
      ["context_length"]: 1_048_576,
      ["max_output_tokens"]: 393_216,
      capabilities: { vision: true, reasoning: true, ["tool_calling"]: true, ["parallel_tool_calls"]: true, ["structured_output"]: true },
      ["reasoning_efforts"]: ["none", "low", "high", "max"],
    },
    {
      id: "anthropic/claude-opus-5.5",
      name: "Claude Opus 5.5",
      capabilities: { vision: true, reasoning: true, ["tool_calling"]: true, ["parallel_tool_calls"]: false, ["structured_output"]: true },
      ["reasoning_efforts"]: ["low", "medium", "high", "xhigh", "max"],
    },
  ],
};

test("DeepSeek Flash shows thinking off by default and Claude Opus 5.5 shows it locked on", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGptHost([], RECORDED_THINKERS) });
  const flash = generationOf(await connectionCapability(root, "deepseek/deepseek-v4-flash-latest")).reasoning;
  expect(flash).toMatchObject({ enabled: true, defaultEnabled: false });
  expect(flash.mandatory).toBeUndefined();
  expect(generationOf(await connectionCapability(root, "anthropic/claude-opus-5.5")).reasoning).toMatchObject({ mandatory: true, defaultEnabled: true });
});

const TOKENS_IN = 41;
const TOKENS_OUT = 7;
const TOKENS_CACHED = 20;

/** One word with usage on the chat route: 21 uncached and 20 cached prompt tokens in, 7 out. Each case declares
 *  `using chat = openAiServer([], chatReply, turns)` above the root, with one reply per turn it sends. */
const chatReply = (): { readonly content: string; readonly usage: { readonly prompt: number; readonly cached: number; readonly completion: number } } => ({
  content: "Hi",
  usage: { prompt: TOKENS_IN, cached: TOKENS_CACHED, completion: TOKENS_OUT },
});

// The chat list on its read (the side lists answer empty), and the chat route answered by `chat`.
function nanoGptListAndChat(chat: OpenAiServer, listBody: () => Response = () => Response.json(DETAILED_LIST)): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Promise.resolve(new URL(request.url).pathname.endsWith("/models") ? listBody() : Response.json({ object: "list", data: [] }));
    }
    return chat.execute(request);
  };
}

async function turnUsage(
  root: ServerTestHarness,
  model: string,
  declared?: DeclaredCapability,
): Promise<{ readonly costUsd: number | null; readonly costProvenance: string }> {
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: nanoGpt().id, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId: nanoGpt().id, credentialId: credential.id, baseUrl: null, model, declared });
  const signal = new AbortController().signal;
  // The capability read warms the list the turn's resolve then reads.
  capabilityReadOf(await root.services.connection.capabilities({ reach: "full", principal, connectionId: row.id, signal }));
  const { resolved } = await root.app.runtime.resolve({ signal, principal, task: "chat", connectionId: row.id, reach: "held" });
  const turn = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(resolvedFor(resolved, "chat")),
    signal,
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
  });
  return { costUsd: turn.usage.costUsd, costProvenance: turn.usage.costProvenance };
}

// NanoGPT's Models page: `pricing.prompt` and `pricing.completion` are USD per million tokens. Its implicit caching
// (Prompt Caching page) reports `cached_tokens`, which an estimate prices at the list's cache-read price.
test("a turn on a model the list prices reports an estimated cost, and one whose price is null reports none", async () => {
  using chat = openAiServer([], chatReply, 2);
  await using root = await createRuntimeRoot({ providerFetch: nanoGptListAndChat(chat) });
  const priced = await turnUsage(root, STATED_MODEL);
  expect(priced.costProvenance).toBe("estimated");
  // 21 uncached tokens at $2, 20 cached at $0.10 and 7 out at $10 per million: 42 + 2 + 70 millionths of a dollar.
  expect(priced.costUsd).toBeCloseTo(0.000_114, 12);
  const unpriced = await turnUsage(root, UNSTATED_MODEL);
  expect(unpriced).toEqual({ costUsd: null, costProvenance: "unrecorded" });
});

const DECLARED_PRICING = { inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 1 };

test("a price the user declares on the connection wins over the list's price", async () => {
  using chat = openAiServer([], chatReply, 2);
  await using root = await createRuntimeRoot({ providerFetch: nanoGptListAndChat(chat) });
  const declared = await turnUsage(
    root,
    STATED_MODEL,
    declaredCapabilitySchema.parse({
      routes: [
        { route: { wire: "openai-compat", api: "chat-completions", path: null }, features: { pricing: DECLARED_PRICING } },
        { route: { wire: "openai-compat", api: null, path: null }, features: { pricing: DECLARED_PRICING } },
      ],
    }),
  );
  expect(declared.costProvenance).toBe("estimated");
  // 21 uncached tokens at $4, 20 cached at $1 and 7 out at $20 per million: 84 + 20 + 140 millionths of a dollar.
  expect(declared.costUsd).toBeCloseTo(0.000_244, 12);
  // Positive control: the same model with nothing declared is priced from the list, at the list's own figure.
  const listed = await turnUsage(root, STATED_MODEL);
  expect(listed.costUsd).toBeCloseTo(0.000_114, 12);
});

// A listed price is the provider's data: one the reader cannot take as a plausible price states none, so the turn
// carries no estimate rather than a nonsense one. JSON's `1e400` parses to Infinity.
const UNRECORDED = { costUsd: null, costProvenance: "unrecorded" } as const;
// A free prompt is still priced: the cached tokens at the cache price and the reply at the completion price, 20 at $0.10
// and 7 at $10 per million, 2 + 70 millionths of a dollar.
const LISTED_PRICES = [
  { name: "zero", prompt: "0", usage: { costUsd: expect.closeTo(0.000_072, 12), costProvenance: "estimated" } },
  { name: "negative", prompt: "-1", usage: UNRECORDED },
  { name: "null", prompt: "null", usage: UNRECORDED },
  { name: "huge", prompt: "1e300", usage: UNRECORDED },
  { name: "non-finite", prompt: "1e400", usage: UNRECORDED },
] as const;

function pricedList(prompt: string): () => Response {
  return () =>
    new Response(
      `{"object":"list","data":[{"id":"${STATED_MODEL}","pricing":{"prompt":${prompt},"completion":${String(COMPLETION_PER_MILLION)},"cacheReadInputPer1kTokens":${String(CACHE_READ_PER_THOUSAND)}}}]}`,
      { headers: { "content-type": "application/json" } },
    );
}

test.for(LISTED_PRICES)("a $name listed prompt price gives an estimate only when it is a plausible price", async ({ prompt, usage }) => {
  using chat = openAiServer([], chatReply, 1);
  await using root = await createRuntimeRoot({ providerFetch: nanoGptListAndChat(chat, pricedList(prompt)) });
  const recorded = await turnUsage(root, STATED_MODEL);
  expect(recorded).toEqual(usage);
});

test("a declared price whose arithmetic overflows records no cost rather than an infinite one", async () => {
  using chat = openAiServer([], chatReply, 1);
  await using root = await createRuntimeRoot({ providerFetch: nanoGptListAndChat(chat) });
  const pricing = { inputPerMTok: Number.MAX_VALUE, outputPerMTok: Number.MAX_VALUE, cacheReadPerMTok: Number.MAX_VALUE };
  const usage = await turnUsage(
    root,
    STATED_MODEL,
    declaredCapabilitySchema.parse({
      routes: [
        { route: { wire: "openai-compat", api: "chat-completions", path: null }, features: { pricing } },
        { route: { wire: "openai-compat", api: null, path: null }, features: { pricing } },
      ],
    }),
  );
  expect(usage).toEqual({ costUsd: null, costProvenance: "unrecorded" });
});

const EMBED_MODEL = "vendor/stated-embedder";
const EMBED_DIMS = 8;
const EMBED_INPUT_TOKENS = 8191;
const BATCHED_MODEL = "vendor/batched-embedder";
const BATCHED_MAX_INPUTS = 2;
const RERANK_MODEL = "vendor/stated-reranker";
const RERANK_PAIR_TOKENS = 32_768;

// The Embedding Models and Rerank pages' row shapes, outside the models list.
const EMBEDDING_LIST = {
  object: "list",
  data: [
    {
      id: EMBED_MODEL,
      object: "model",
      ["owned_by"]: "nanogpt",
      name: "Stated Embedder",
      dimensions: EMBED_DIMS,
      ["max_dimensions"]: EMBED_DIMS,
      ["supports_dimensions"]: false,
      ["max_tokens"]: EMBED_INPUT_TOKENS,
      pricing: { ["per_million_tokens"]: 0.02, currency: "USD" },
    },
    // The live list's Cohere shape: a per-request input cap, and a width a request may shorten.
    {
      id: BATCHED_MODEL,
      object: "model",
      dimensions: EMBED_DIMS,
      ["supports_dimensions"]: true,
      ["max_tokens"]: EMBED_INPUT_TOKENS,
      ["max_inputs"]: BATCHED_MAX_INPUTS,
    },
  ],
};
const RERANK_LIST = {
  object: "list",
  data: [{ id: RERANK_MODEL, object: "model", name: "Stated Reranker", ["max_tokens"]: RERANK_PAIR_TOKENS, pricing: { ["per_million_tokens"]: 0.05 } }],
};

interface Posted {
  readonly url: string;
  readonly body: Record<string, unknown>;
}

// Each list on its own path, and the embeddings and rerank routes as the docs answer them.
interface SideLists {
  readonly embedding?: () => Response;
  readonly rerank?: () => Response;
}

function nanoGptRoutes(seen: Seen[], posted: Posted[], side: SideLists = {}): typeof fetch {
  const embeddingList = side.embedding ?? ((): Response => Response.json(EMBEDDING_LIST));
  const rerankList = side.rerank ?? ((): Response => Response.json(RERANK_LIST));
  return async (input, init) => {
    const request = new Request(input, init);
    seen.push({ url: request.url, authorization: request.headers.get("authorization") });
    if (request.method === "GET") {
      const { pathname } = new URL(request.url);
      if (pathname.endsWith("/embedding-models")) {
        return embeddingList();
      }
      return pathname.endsWith("/rerank-models") ? rerankList() : Response.json(DETAILED_LIST);
    }
    const body = z.record(z.string(), z.unknown()).parse(await request.json());
    posted.push({ url: request.url, body });
    if (request.url.endsWith("/rerank")) {
      return Response.json({
        id: "rerank-1",
        model: RERANK_MODEL,
        results: [
          { index: 1, ["relevance_score"]: 2.5 },
          { index: 0, ["relevance_score"]: -1.8 },
        ],
      });
    }
    const vector = Array.from({ length: EMBED_DIMS }, (_value, i) => (i + 1) / EMBED_DIMS);
    const inputs = z.union([z.string(), z.array(z.string())]).parse(body["input"]);
    return Response.json({
      object: "list",
      data: (typeof inputs === "string" ? [inputs] : inputs).map((_text, index) => ({ object: "embedding", index, embedding: vector })),
      model: EMBED_MODEL,
      usage: { ["prompt_tokens"]: 2, ["total_tokens"]: 2 },
    });
  };
}

test("a NanoGPT key lists its embedding and rerank models as those kinds beside its chat models", async () => {
  const seen: Seen[] = [];
  await using root = await createRuntimeRoot({ providerFetch: nanoGptRoutes(seen, []) });
  const listing = await draftListing(root);
  const auth = `Bearer ${RUNTIME_KEY}`;
  expect(seen).toEqual([
    { url: `${apiRoot()}${NANOGPT_DETAILED_PATH}`, authorization: auth },
    { url: `${apiRoot()}/embedding-models`, authorization: auth },
    { url: `${apiRoot()}/rerank-models`, authorization: auth },
    // The public list judges no key, so the row's key check reads it under the draft key.
    { url: new URL(nanoGpt().features?.keyCheckPath ?? "", apiRoot()).href, authorization: auth },
  ]);
  expect(listedEntry(listing, EMBED_MODEL)).toMatchObject({ kind: "embedding", name: "Stated Embedder" });
  expect(listedEntry(listing, RERANK_MODEL)).toMatchObject({ kind: "rerank", name: "Stated Reranker" });
  // Positive control: the chat row beside them still lists as a chat model.
  expect(listedEntry(listing, STATED_MODEL)?.kind).toBe("generation");
});

test("an embedding list the service fails to answer drops its embedders and leaves the chat list standing", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGptRoutes([], [], { embedding: () => new Response("upstream down", { status: 503 }) }) });
  const listing = await draftListing(root);
  expect(listedEntry(listing, EMBED_MODEL)).toBeUndefined();
  expect(listedEntry(listing, RERANK_MODEL)?.kind).toBe("rerank");
  expect(listedEntry(listing, STATED_MODEL)).toMatchObject({ contextLength: STATED_WINDOW });
});

test("a rerank list the service fails to answer drops its rerankers and leaves the other lists standing", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGptRoutes([], [], { rerank: () => new Response("upstream down", { status: 503 }) }) });
  const listing = await draftListing(root);
  expect(listedEntry(listing, RERANK_MODEL)).toBeUndefined();
  expect(listedEntry(listing, EMBED_MODEL)?.kind).toBe("embedding");
  expect(listedEntry(listing, STATED_MODEL)).toMatchObject({ contextLength: STATED_WINDOW });
});

async function resolvedOn(root: ServerTestHarness, model: string, task: "embed" | "rerank"): Promise<Resolved> {
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: nanoGpt().id, key: RUNTIME_KEY });
  const row = await root.services.connection.create({
    principal,
    providerId: nanoGpt().id,
    credentialId: credential.id,
    baseUrl: null,
    model,
    allowBackground: true,
  });
  const signal = new AbortController().signal;
  capabilityReadOf(await root.services.connection.capabilities({ reach: "full", principal, connectionId: row.id, signal }));
  return (await root.app.runtime.resolve({ signal, principal, task, connectionId: row.id, reach: "held" })).resolved;
}

test("an embed connection on a listed embedder embeds through the row's embeddings route at the stated width", async () => {
  const posted: Posted[] = [];
  await using root = await createRuntimeRoot({ providerFetch: nanoGptRoutes([], posted) });
  const resolved = await resolvedOn(root, EMBED_MODEL, "embed");
  expect(resolved.capability).toMatchObject({ kind: "embedding", embedding: { dims: EMBED_DIMS, maxInputTokens: EMBED_INPUT_TOKENS } });
  const leaves = resolved.facts.kind === "embedding" ? resolved.facts.leaves : [];
  expect({ window: isGuessed(leafAt(leaves, ["maxInputTokens"])), dims: isGuessed(leafAt(leaves, ["dims"])) }).toEqual({ window: false, dims: false });
  expect(leaves.length).toBeGreaterThan(0);
  const result = await root.app.runtime.executor.embed({ signal: new AbortController().signal, connection: resolvedFor(resolved, "embed"), input: "a memory" });
  expect(result.vectors[0]?.length).toBe(EMBED_DIMS);
  expect(posted).toMatchObject([{ url: `${apiRoot()}/embeddings`, body: { model: EMBED_MODEL } }]);
});

const MEMORIES = ["one", "two", "three", "four", "five"];

function postedCounts(posted: readonly Posted[]): number[] {
  return posted.map(({ body }) => (Array.isArray(body["input"]) ? body["input"].length : 1));
}

test("an embedder whose list caps the inputs per request is sent batches no larger than the cap", async () => {
  const posted: Posted[] = [];
  await using root = await createRuntimeRoot({ providerFetch: nanoGptRoutes([], posted) });
  const resolved = await resolvedOn(root, BATCHED_MODEL, "embed");
  expect(resolved.capability).toMatchObject({ kind: "embedding", embedding: { maxBatchInputs: BATCHED_MAX_INPUTS, mrl: true } });
  const result = await root.app.runtime.executor.embed({ signal: new AbortController().signal, connection: resolvedFor(resolved, "embed"), input: MEMORIES });
  expect(result.vectors.map((vector) => vector?.length)).toEqual(MEMORIES.map(() => EMBED_DIMS));
  expect(postedCounts(posted)).toEqual([2, 2, 1]);
  // Positive control: an embedder the list states no cap for takes the same inputs in one request.
  posted.length = 0;
  const uncapped = await resolvedOn(root, EMBED_MODEL, "embed");
  expect(uncapped.capability).toMatchObject({ kind: "embedding", embedding: { mrl: false } });
  await root.app.runtime.executor.embed({ signal: new AbortController().signal, connection: resolvedFor(uncapped, "embed"), input: MEMORIES });
  expect(postedCounts(posted)).toEqual([MEMORIES.length]);
});

test("a rerank connection on a listed reranker posts only the fields the rerank route takes, at the stated pair window", async () => {
  const posted: Posted[] = [];
  await using root = await createRuntimeRoot({ providerFetch: nanoGptRoutes([], posted) });
  const resolved = await resolvedOn(root, RERANK_MODEL, "rerank");
  expect(resolved.capability).toMatchObject({ kind: "rerank", rerank: { maxInputTokens: RERANK_PAIR_TOKENS } });
  // The list stated the bound, so it reads as stated, not as a floor the user must correct.
  expect(resolved.facts.kind === "rerank" ? isGuessed(leafAt(resolved.facts.leaves, ["maxInputTokens"])) : "not a reranker").toBe(false);
  const result = await root.app.runtime.executor.rerank({
    signal: new AbortController().signal,
    connection: resolvedFor(resolved, "rerank"),
    query: "reset password",
    documents: [
      { id: "office", text: "Our office is closed on Sundays." },
      { id: "settings", text: "Open Settings and choose Reset password." },
    ],
  });
  expect(result.hits.map((hit) => hit.id)).toEqual(["settings", "office"]);
  // The Rerank page: other fields are rejected.
  expect(posted.map(({ url, body }) => ({ url, keys: Object.keys(body).sort() }))).toEqual([
    { url: `${apiRoot()}/rerank`, keys: ["documents", "model", "query"] },
  ]);
});

test("an output cap above its window leaves the cap assumed while the window is reported", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGptHost([], HOSTILE_LIST) });
  const read = requireGenerationRead(await connectionView(root, "hostile/cap-above-window"));
  expect({ size: read.generation.context.window, ...limitSources(read) }).toEqual({ size: 8192, window: "reported", output: "guessed" });
});

// A stated output kind that is not a list says nothing a reader can trust, so the row leaves the chat list; a row that
// states no output kind at all stays, as the list's text models do.
const KIND_LIST = {
  object: "list",
  data: [
    { id: "kind/text", architecture: { ["output_modalities"]: ["text"] } },
    { id: "kind/unstated" },
    { id: "kind/string", architecture: { ["output_modalities"]: "image" } },
    { id: "kind/object", architecture: { ["output_modalities"]: { image: true } } },
  ],
};

test("a row whose stated output kind is not a list lists as no chat model", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGptHost([], KIND_LIST) });
  const listing = await draftListing(root);
  expect(listing.listed ? listing.models.map((model) => model.id) : []).toEqual(["kind/text", "kind/unstated"]);
});

// The probed `sampling_parameters` shapes: a declared list without `top_k` whose temperature span is narrower than the
// chat page's, and a model whose routes state nothing.
const SAMPLER_LIST = {
  object: "list",
  data: [
    {
      id: "vendor/declared",
      ["sampling_parameters"]: {
        status: "declared",
        ["supported_parameters"]: ["temperature", "top_p", "max_tokens", "min_p", "stop", "seed", "ignore_eos"],
        constraints: { temperature: { minimum: 0, maximum: 1 }, ["max_tokens"]: { maximum: 32_768 } },
      },
    },
    { id: "vendor/unknown", ["sampling_parameters"]: { status: "unknown", scope: "automatic_routes" } },
  ],
};

test("a model whose list declares its samplers offers those at the list's spans, and an undeclared one keeps the page's set", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGptHost([], SAMPLER_LIST) });
  expect(generationOf(await connectionCapability(root, "vendor/declared")).sampling).toEqual({
    temperature: { min: 0, max: 1 },
    topP: { min: 0, max: 1 },
    minP: { min: 0, max: 1 },
    stop: true,
    seed: true,
    banEos: true,
  });
  const undeclared = generationOf(await connectionCapability(root, "vendor/unknown")).sampling;
  expect(undeclared).toMatchObject({ topK: { min: 1, max: 200 }, mirostatMode: { min: 0, max: 2 }, temperature: { min: 0, max: 2 } });
});

// The live list's paused TEE entry (`available: false`, `status: "paused"`), which answers every request 503
// `tee_verification_unavailable`, beside an active row that states the field and one that omits it.
const PAUSED_LIST = {
  object: "list",
  data: [
    { id: "TEE/paused", available: false, status: "paused", ["unavailable_reason"]: "tee_verification" },
    { id: "vendor/available", available: true },
    { id: "vendor/unstated-availability" },
  ],
};

test("a paused row is absent from the listed models, and an available row and one that omits the field stay", async () => {
  await using root = await createRuntimeRoot({ providerFetch: nanoGptHost([], PAUSED_LIST) });
  const listing = await draftListing(root);
  expect(listing.listed ? listing.models.map((model) => model.id) : []).toEqual(["vendor/available", "vendor/unstated-availability"]);
});

const LOG_SCAN_LIMIT = 200;

test("an output cap above the row's own window lists the row without the cap and is named on the warn line, and the row beside it keeps its cap", async () => {
  const over = { id: "nano/over-cap", object: "model", ["context_length"]: 100_000, ["max_output_tokens"]: 200_000, capabilities: {} };
  const page = { object: "list", data: [DETAILED_LIST.data[0], over] };
  await using root = await createRuntimeRoot({ providerFetch: nanoGptHost([], page), logLevel: "warn" });
  const listing = await draftListing(root);
  expect(listing.listed ? listing.models.map((model) => [model.id, model.contextLength, model.maxCompletionTokens]) : listing).toEqual([
    [STATED_MODEL, STATED_WINDOW, STATED_OUTPUT],
    ["nano/over-cap", 100_000, null],
  ]);
  expect(root.observability.logLines(LOG_SCAN_LIMIT).join("\n")).toContain(refusedLimitsLine("NanoGPT models", 1, "nano/over-cap: max_output_tokens"));
});

test("a zero or negative window and cap list the row without them, each named on the warn line, and a cap equal to its window is kept", async () => {
  const zero = { id: "nano/zero", object: "model", ["context_length"]: 0, ["max_output_tokens"]: -5, capabilities: {} };
  const atCap = { id: "nano/at-cap", object: "model", ["context_length"]: 100_000, ["max_output_tokens"]: 100_000, capabilities: {} };
  const page = { object: "list", data: [DETAILED_LIST.data[0], zero, atCap] };
  await using root = await createRuntimeRoot({ providerFetch: nanoGptHost([], page), logLevel: "warn" });
  const listing = await draftListing(root);
  expect(listing.listed ? listing.models.map((model) => [model.id, model.contextLength, model.maxCompletionTokens]) : listing).toEqual([
    [STATED_MODEL, STATED_WINDOW, STATED_OUTPUT],
    ["nano/zero", null, null],
    ["nano/at-cap", 100_000, 100_000],
  ]);
  expect(root.observability.logLines(LOG_SCAN_LIMIT).join("\n")).toContain(
    refusedLimitsLine("NanoGPT models", 2, namedItems(["nano/zero: context_length", "nano/zero: max_output_tokens"])),
  );
});
