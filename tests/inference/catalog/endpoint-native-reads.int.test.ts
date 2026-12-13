// @subject packages/inference/src/catalog/endpoint.ts
// A local server's own native routes state what its list leaves out: the window a model runs, the kind it is, an
// embedder's width and input limit, the thinking levels it takes, and whether it continues a trailing assistant row.
// Each case resolves a saved connection against a scripted server and reads the capability the resolve returns, so the
// expected figures are the ones the scripted server states, not a second reading of the reader.
import type { Capability, EmbeddingCapability, GenerationCapability } from "@orb/contracts/inference";
import { contextLimitSource, GENERATION_FLOOR, requireGenerationRead } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { unpinnedWindowLine } from "#inference/backends/wire/list-copy.ts";
import { createRuntimeRoot, RUNTIME_ENDPOINT } from "../roles/runtime.fixtures.ts";

const SERVER_ROOT = new URL(RUNTIME_ENDPOINT).origin;
const LOG_SCAN_LIMIT = 200;
/** The text a render ends with when the server continues the trailing assistant row it was sent. */
const CONTINUED_ROW = "<|assistant|>PREFILLMARK";

interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

type Handler = (call: Call) => Response;

/** A server answering each `METHOD /path` from `routes`, 404 elsewhere, and every call it took, bodies parsed. */
function scriptedServer(routes: Readonly<Record<string, Handler>>, calls: Call[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const text = request.method === "GET" ? "" : await request.text();
    const call: Call = { method: request.method, path: new URL(request.url).pathname, body: text === "" ? undefined : JSON.parse(text) };
    calls.push(call);
    return routes[`${call.method} ${call.path}`]?.(call) ?? new Response("not found", { status: 404 });
  };
}

function json(body: unknown): Handler {
  return () => Response.json(body);
}

function modelsList(...ids: readonly string[]): Handler {
  return json({ object: "list", data: ids.map((id) => ({ id, object: "model" })) });
}

/** The model an `/api/show` call asks about. */
function askedModel(call: Call): string {
  return typeof call.body === "object" && call.body !== null && "model" in call.body ? String(call.body.model) : "";
}

function showAnswering(byModel: Readonly<Record<string, unknown>>): Handler {
  return (call) => {
    const answer = byModel[askedModel(call)];
    return answer === undefined ? new Response("not found", { status: 404 }) : Response.json(answer);
  };
}

interface Outcome {
  readonly capability: Capability;
  readonly resolved: Resolved;
  readonly calls: readonly Call[];
  readonly log: string;
}

/** Resolve one saved connection per model on `providerId` for `task`, against `routes`, and read each capability. */
async function resolveEach(
  providerId: string,
  routes: Readonly<Record<string, Handler>>,
  models: readonly string[],
  task: "chat" | "embed" = "chat",
): Promise<ReadonlyMap<string, Outcome>> {
  const calls: Call[] = [];
  await using root = await createRuntimeRoot({ providerFetch: scriptedServer(routes, calls), logLevel: "warn" });
  const principal = await root.principalFor(root.ownerId);
  const outcomes = new Map<string, Outcome>();
  for (const model of models) {
    const row = await root.services.connection.create({ principal, providerId, credentialId: null, baseUrl: `${SERVER_ROOT}/v1`, model });
    const { resolved } = await root.services.connection.resolve({ reach: "full", signal: new AbortController().signal, principal, task, connectionId: row.id });
    outcomes.set(model, { capability: resolved.capability, resolved, calls: [...calls], log: root.observability.logLines(LOG_SCAN_LIMIT).join("\n") });
  }
  return outcomes;
}

async function resolveOne(providerId: string, routes: Readonly<Record<string, Handler>>, model: string, task: "chat" | "embed" = "chat"): Promise<Outcome> {
  const outcome = (await resolveEach(providerId, routes, [model], task)).get(model);
  if (outcome === undefined) {
    throw new Error(`no outcome for ${model}`);
  }
  return outcome;
}

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`resolved as ${capability.kind}`);
  }
  return capability.generation;
}

function embedding(capability: Capability): EmbeddingCapability {
  if (capability.kind !== "embedding") {
    throw new Error(`resolved as ${capability.kind}`);
  }
  return capability.embedding;
}

// ── Ollama ─────────────────────────────────────────────────────────────────────────────────────────────

function ollamaRoutes(version: string, show: Readonly<Record<string, unknown>>, loaded: readonly unknown[] = []): Record<string, Handler> {
  return {
    "GET /v1/models": modelsList(...Object.keys(show)),
    "GET /api/version": json({ version }),
    "GET /api/ps": json({ models: loaded }),
    "POST /api/show": showAnswering(show),
  };
}

const CHAT_SHOW = { capabilities: ["completion"] };

test("an unpinned Ollama model runs the version's lowest default window, and a smaller loaded runner lowers it", async () => {
  const routes = ollamaRoutes("0.16.0", { "ps/loaded": CHAT_SHOW, "ps/cold": CHAT_SHOW }, [
    { name: "ps/loaded", model: "ps/loaded", ["context_length"]: 2048 },
  ]);
  const outcomes = await resolveEach("ollama", routes, ["ps/loaded", "ps/cold"]);
  expect([...outcomes].map(([model, { capability }]) => [model, generation(capability).context.window])).toEqual([
    ["ps/loaded", 2048],
    ["ps/cold", 4096],
  ]);
});

test.each([
  { version: "0.15.4", window: 2048 },
  { version: "0.15.5", window: 4096 },
  { version: "0.16.0", window: 4096 },
])("Ollama $version assumes a $window-token window for a model that pins none", async ({ version, window }) => {
  const { capability } = await resolveOne("ollama", ollamaRoutes(version, { "plain/model": CHAT_SHOW }), "plain/model");
  expect(generation(capability).context.window).toBe(window);
});

const OLLAMA_INFO_UNAVAILABLE = "ollama model info unavailable";

test.each([
  { reading: "an /api/ps route the server does not serve", ps: (): Response => new Response("not found", { status: 404 }) },
  { reading: "an /api/ps body that is not a model list", ps: (): Response => Response.json({ models: "none" }) },
])("a loaded runner Ollama cannot report leaves the default window and warns, for $reading", async ({ ps }) => {
  const routes = { ...ollamaRoutes("0.16.0", { "ps/loaded": CHAT_SHOW }), "GET /api/ps": ps };
  const { capability, log } = await resolveOne("ollama", routes, "ps/loaded");

  // The same model with a readable runner at 2048 lowers the window (the case above), so 4096 is the unread-runner answer.
  expect(generation(capability).context.window).toBe(4096);
  expect(log).toContain(OLLAMA_INFO_UNAVAILABLE);
});

test("a pinned num_ctx is the window, clamped to the architecture's own trained maximum over a vision tower's", async () => {
  const show = {
    capabilities: ["completion", "vision"],
    parameters: "num_ctx 65536",
    ["model_info"]: { ["clip.context_length"]: 4096, ["general.architecture"]: "gemma3", ["gemma3.context_length"]: 8192 },
  };
  const unclamped = { capabilities: ["completion"], parameters: "num_ctx 3000" };
  const outcomes = await resolveEach("ollama", ollamaRoutes("0.16.0", { "tower/model": show, "small/pin": unclamped }), ["tower/model", "small/pin"]);
  expect([...outcomes].map(([model, { capability }]) => [model, generation(capability).context.window])).toEqual([
    ["tower/model", 8192],
    ["small/pin", 3000],
  ]);
});

test("a Modelfile pin of zero is no window: the model reads as unpinned and the warn line names it", async () => {
  const show = { capabilities: ["completion"], parameters: "num_ctx 0" };
  const { capability, log } = await resolveOne("ollama", ollamaRoutes("0.16.0", { "zero/pin": show }), "zero/pin");
  expect(generation(capability).context.window).toBe(4096);
  expect(log).toContain(unpinnedWindowLine("zero/pin"));
});

test("an embedder's width and input limit come from its show: the model's own embedding_length and its pinned window", async () => {
  const show = {
    capabilities: ["embedding"],
    parameters: "num_ctx 1024",
    ["model_info"]: { ["general.architecture"]: "nomic-bert", ["nomic-bert.embedding_length"]: 768, ["nomic-bert.context_length"]: 2048 },
  };
  const { capability } = await resolveOne("ollama", ollamaRoutes("0.16.0", { "embed/nomic": show }), "embed/nomic", "embed");
  expect({ dims: embedding(capability).dims, maxInputTokens: embedding(capability).maxInputTokens }).toEqual({ dims: 768, maxInputTokens: 1024 });
});

test("a chat model's embedding_length is its hidden width and never an embedding width", async () => {
  const show = {
    capabilities: ["completion"],
    ["model_info"]: { ["general.architecture"]: "llama", ["llama.embedding_length"]: 4096, ["llama.context_length"]: 8192 },
  };
  await expect(resolveOne("ollama", ollamaRoutes("0.16.0", { "chat/hidden": show }), "chat/hidden", "embed")).rejects.toMatchObject({ kind: "forbidden" });
});

test.each([
  { why: "a named level list", thinking: { values: ["low", "medium", "high"], default: "medium" }, levels: ["low", "medium", "high"] },
  { why: "an on-off descriptor", thinking: { values: [true, false], default: true }, levels: [] },
  { why: "a descriptor whose default is not one of its values", thinking: { values: ["low", "high"], default: "medium" }, levels: undefined },
  { why: "a descriptor that repeats a value", thinking: { values: ["low", "low"], default: "low" }, levels: undefined },
])("a thinking model with $why states its levels only when the descriptor is whole", async ({ thinking, levels }) => {
  const show = { capabilities: ["completion", "thinking"], thinking };
  const { capability } = await resolveOne("ollama", ollamaRoutes("0.16.0", { "think/model": show }), "think/model");
  expect(generation(capability).reasoning.effortLevels).toEqual(levels);
});

test.each([
  { why: "a template that leaves the trailing assistant row open", rendered: CONTINUED_ROW, prefill: true },
  { why: "a template that closes the row", rendered: `${CONTINUED_ROW}<|end|>`, prefill: false },
])("Ollama's render-only chat with $why states whether the model continues a row", async ({ rendered, prefill }) => {
  const calls: Call[] = [];
  const routes = {
    ...ollamaRoutes("0.16.0", { "render/model": CHAT_SHOW }),
    "POST /api/chat": json({ ["_debug_info"]: { ["rendered_template"]: rendered } }),
  };
  const { capability, calls: seen } = await resolveOne("ollama", routes, "render/model");
  expect(generation(capability).turns?.assistantPrefill).toBe(prefill);
  calls.push(...seen);
  // The probe renders over the fixed two-message prompt, generates nothing and releases the model at once.
  expect(calls.find((call) => call.path === "/api/chat")?.body).toEqual({
    model: "render/model",
    messages: [
      { role: "user", content: "hi" },
      { role: "assistant", content: "PREFILLMARK" },
    ],
    stream: false,
    ["_debug_render_only"]: true,
    ["keep_alive"]: 0,
  });
});

test("a model another connection's read listed is probed at its own first resolve, each model once", async () => {
  const rendered = (call: Call): Response =>
    Response.json({ ["_debug_info"]: { ["rendered_template"]: askedModel(call) === "late/open" ? CONTINUED_ROW : `${CONTINUED_ROW}<|end|>` } });
  const routes = {
    ...ollamaRoutes("0.16.0", { "late/open": CHAT_SHOW, "late/closed": CHAT_SHOW }),
    "POST /api/chat": rendered,
  };
  const outcomes = await resolveEach("ollama", routes, ["late/open", "late/closed"]);
  expect([...outcomes].map(([model, { capability }]) => [model, generation(capability).turns?.assistantPrefill])).toEqual([
    ["late/open", true],
    ["late/closed", false],
  ]);
  const renders = (outcomes.get("late/closed")?.calls ?? []).filter((call) => call.path === "/api/chat").map(askedModel);
  expect(renders).toEqual(["late/open", "late/closed"]);
});

test("a model whose show the server never answered stays unprobed and is asked again at each resolve until it answers", async () => {
  let shows = 0;
  const flakyShow: Handler = (call) => {
    shows += 1;
    if (shows <= 2) {
      throw new Error("connection reset");
    }
    return Response.json({ capabilities: ["completion", "tools"] }, { status: askedModel(call) === "flaky/model" ? 200 : 404 });
  };
  const routes = { ...ollamaRoutes("0.16.0", {}), "GET /v1/models": modelsList("flaky/model"), "POST /api/show": flakyShow };
  const calls: Call[] = [];
  await using root = await createRuntimeRoot({ providerFetch: scriptedServer(routes, calls), logLevel: "warn" });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: "ollama",
    credentialId: null,
    baseUrl: `${SERVER_ROOT}/v1`,
    model: "flaky/model",
  });
  const resolveNow = async (): Promise<GenerationCapability> =>
    generation(
      (await root.services.connection.resolve({ reach: "full", signal: new AbortController().signal, principal, task: "chat", connectionId: row.id })).resolved
        .capability,
    );
  // The list read and the same resolve's second ask both lost their show: no tool support is stated.
  expect((await resolveNow()).tools).toBeUndefined();
  expect(shows).toBe(2);
  // Nothing answered, so the model stayed unprobed: the next resolve asks again, and the answer states tools.
  expect((await resolveNow()).tools).toMatchObject({ parallel: false });
  expect(shows).toBe(3);
  // Once it answered the model is probed: a later resolve asks nothing more.
  await resolveNow();
  expect(shows).toBe(3);
});

test("an Ollama Modelfile's sampler parameters are the server's defaults when they are plain numbers, and a quoted or repeated one is not", async () => {
  const parameters = ["temperature 0.7", "top_k 40", 'repeat_penalty "1.1"', 'stop "<a>"', 'stop "<b>"', "num_ctx 8192"].join("\n");
  const { capability } = await resolveOne("ollama", ollamaRoutes("0.16.0", { "params/model": { capabilities: ["completion"], parameters } }), "params/model");
  expect(generation(capability).samplingDefaults).toEqual({ temperature: 0.7, topK: 40 });
});

// ── llama.cpp ──────────────────────────────────────────────────────────────────────────────────────────

const LLAMA_CPP_PROPS = { ["build_info"]: "b5000-abc", ["default_generation_settings"]: { ["n_ctx"]: 8192 } };
const LLAMA_CPP_WINDOW = 8192;
function llamaCppError(message: string, type?: string): Handler {
  return () => Response.json({ error: { message, ...(type === undefined ? {} : { type }) } }, { status: 400 });
}

/** A llama.cpp server loaded with a chat model: both kind probes answer 501, `/apply-template` renders `rendered`. */
function llamaCppChat(rendered: unknown): Record<string, Handler> {
  return {
    "GET /v1/models": modelsList("local/chat"),
    "GET /props": json(LLAMA_CPP_PROPS),
    "POST /rerank": () => new Response(null, { status: 501 }),
    "POST /v1/embeddings": () => new Response(null, { status: 501 }),
    "POST /apply-template": json({ prompt: rendered }),
  };
}

test.each([
  { why: "leaves the trailing assistant row open", rendered: CONTINUED_ROW, prefill: true },
  { why: "closes the row", rendered: `${CONTINUED_ROW}<|end|>`, prefill: false },
])("llama.cpp's apply-template over a template that $why states whether the model continues a row", async ({ rendered, prefill }) => {
  const { capability, calls } = await resolveOne("llama-cpp", llamaCppChat(rendered), "local/chat");
  expect(generation(capability).turns?.assistantPrefill).toBe(prefill);
  expect(calls.find((call) => call.path === "/apply-template")?.body).toEqual({
    messages: [
      { role: "user", content: "hi" },
      { role: "assistant", content: "PREFILLMARK" },
    ],
  });
});

/** A llama.cpp server loaded with an embedder: the rerank probe is not served, the embeddings probe asks for an input,
 *  an over-window input draws `overWindow`, and the one-word input embeds to a 4-wide vector. */
function llamaCppEmbedder(overWindow: Handler): Record<string, Handler> {
  return {
    "GET /v1/models": modelsList("local/embedder"),
    "GET /props": json(LLAMA_CPP_PROPS),
    "POST /rerank": () => new Response(null, { status: 501 }),
    "POST /v1/embeddings": (call): Response => {
      const input = typeof call.body === "object" && call.body !== null && "input" in call.body ? call.body.input : undefined;
      if (input === undefined) {
        return llamaCppError("input is required")(call);
      }
      return typeof input === "string" && input.length > 1000 ? overWindow(call) : Response.json({ data: [{ embedding: [0.1, 0.2, 0.3, 0.4] }] });
    },
  };
}

test.each([
  {
    why: "the batch size its refusal names",
    overWindow: llamaCppError("input is too large to process; increase the physical batch size (current batch size: 512)"),
    max: 512,
  },
  {
    why: "the window when the refusal is the context's own",
    overWindow: llamaCppError("the input exceeds the context", "exceed_context_size_error"),
    max: LLAMA_CPP_WINDOW,
  },
])("a llama.cpp embedder states its width as measured and its input limit as $why", async ({ overWindow, max }) => {
  const { capability, calls } = await resolveOne("llama-cpp", llamaCppEmbedder(overWindow), "local/embedder", "embed");
  expect({ dims: embedding(capability).dims, maxInputTokens: embedding(capability).maxInputTokens }).toEqual({ dims: 4, maxInputTokens: max });
  // The limit probe sends one input longer than the window; the width probe sends one word.
  const inputs = calls.flatMap((call) => (typeof call.body === "object" && call.body !== null && "input" in call.body ? [String(call.body.input)] : []));
  expect(inputs.map((input) => input.length)).toEqual([(LLAMA_CPP_WINDOW + 1) * 2, 1]);
});

test("a llama.cpp router lists each row with its own modalities and window and loads no model to probe one", async () => {
  const rows = [
    { id: "router/seer", object: "model", meta: { ["n_ctx"]: 16_384, ["n_ctx_train"]: 32_768 }, architecture: { ["input_modalities"]: ["text", "image"] } },
    { id: "router/plain", object: "model", architecture: { ["input_modalities"]: ["text"] } },
  ];
  const routes = {
    "GET /v1/models": json({ object: "list", data: rows }),
    "GET /props": json({ role: "router", ["build_info"]: "b5000-abc" }),
  };
  const outcomes = await resolveEach("llama-cpp", routes, ["router/seer", "router/plain"]);
  expect([...outcomes].map(([model, { capability }]) => [model, generation(capability).input, generation(capability).context.window === 16_384])).toEqual([
    ["router/seer", ["text", "image"], true],
    ["router/plain", ["text"], false],
  ]);
  const calls = outcomes.get("router/plain")?.calls ?? [];
  // Positive control: the router's props were read. The router is never probed: probing would load a model.
  expect(calls.map((call) => `${call.method} ${call.path}`)).toContain("GET /props");
  expect(nonEmpty(calls).filter((call) => call.method === "POST")).toEqual([]);
});

test("a llama.cpp server's launch sampler defaults are the model's, scalars only, and a nested block states none", async () => {
  const props = {
    ...LLAMA_CPP_PROPS,
    ["default_generation_settings"]: { ["n_ctx"]: LLAMA_CPP_WINDOW, params: { temperature: 0.8, ["top_k"]: 20, lora: [{ id: 0 }], samplers: ["top_k"] } },
  };
  const { capability } = await resolveOne("llama-cpp", { ...llamaCppChat(CONTINUED_ROW), "GET /props": json(props) }, "local/chat");
  expect(generation(capability).samplingDefaults).toEqual({ temperature: 0.8, topK: 20 });
});

// ── KoboldCpp ──────────────────────────────────────────────────────────────────────────────────────────

function koboldCpp(version: Record<string, unknown>): Record<string, Handler> {
  return {
    "GET /v1/models": modelsList("kobold/model"),
    "GET /api/extra/version": json({ version: "1.96.2", ...version }),
    "GET /props": json({ ["n_ctx"]: 2048 }),
    "POST /v1/embeddings": json({ data: [{ embedding: [0.1, 0.2, 0.3] }] }),
  };
}

test("a KoboldCpp server with only an embedder loaded lists it as an embedder and measures its width", async () => {
  const { capability, calls } = await resolveOne("koboldcpp", koboldCpp({ llm: false, embeddings: true }), "kobold/model", "embed");
  expect(embedding(capability).dims).toBe(3);
  expect(calls.filter((call) => call.path === "/v1/embeddings").map((call) => call.body)).toEqual([{ model: "kobold/model", input: "a" }]);
});

test("a KoboldCpp server with a text model loaded is a chat model and measures no width", async () => {
  const { capability, calls } = await resolveOne("koboldcpp", koboldCpp({ llm: true, embeddings: true }), "kobold/model");
  expect(generation(capability).context.window).toBe(2048);
  expect(calls.map((call) => call.path)).toContain("/api/extra/version");
  expect(nonEmpty(calls).filter((call) => call.path === "/v1/embeddings")).toEqual([]);
});

// ── LM Studio ──────────────────────────────────────────────────────────────────────────────────────────

const LM_STUDIO_ROWS = [
  { id: "lm/loaded", type: "llm", ["loaded_context_length"]: 4096, ["max_context_length"]: 32_768, capabilities: ["tool_use"] },
  { id: "lm/unloaded", type: "llm", ["loaded_context_length"]: null, ["max_context_length"]: 32_768 },
  { id: "lm/mlx", type: "llm", ["compatibility_type"]: "mlx", ["loaded_context_length"]: 8192, ["max_context_length"]: 8192, capabilities: ["tool_use"] },
  { id: "lm/vision", type: "vlm", ["loaded_context_length"]: 8192, ["max_context_length"]: 8192 },
  { id: "lm/embed", type: "embeddings", ["loaded_context_length"]: 2048, ["max_context_length"]: 2048 },
];

function lmStudio(): Record<string, Handler> {
  return {
    "GET /v1/models": modelsList(...LM_STUDIO_ROWS.map((row) => row.id)),
    "GET /api/v0/models": json({ object: "list", data: LM_STUDIO_ROWS }),
    "POST /v1/embeddings": json({ data: [{ embedding: [0.1, 0.2, 0.3, 0.4, 0.5] }] }),
  };
}

test("an LM Studio model's loaded window is its running window, and an unloaded one falls to the assumed floor", async () => {
  const outcomes = await resolveEach("lm-studio", lmStudio(), ["lm/loaded", "lm/unloaded"]);
  const loaded = outcomes.get("lm/loaded");
  const unloaded = outcomes.get("lm/unloaded");
  if (loaded === undefined || unloaded === undefined) {
    throw new Error("a model did not resolve");
  }
  expect([generation(loaded.capability).context.window, contextLimitSource(requireGenerationRead(loaded.resolved))]).toEqual([4096, "reported"]);
  expect([generation(unloaded.capability).context.window, contextLimitSource(requireGenerationRead(unloaded.resolved))]).toEqual([
    GENERATION_FLOOR.context.window,
    "guessed",
  ]);
});

test("an LM Studio vlm row takes image input, a tool_use row states tools, and an MLX row carries no forced call", async () => {
  const outcomes = await resolveEach("lm-studio", lmStudio(), ["lm/vision", "lm/loaded", "lm/mlx"]);
  const generationOf = (model: string): GenerationCapability => {
    const outcome = outcomes.get(model);
    if (outcome === undefined) {
      throw new Error(`${model} did not resolve`);
    }
    return generation(outcome.capability);
  };
  expect(generationOf("lm/vision").input).toEqual(["text", "image"]);
  expect(generationOf("lm/loaded").tools).toMatchObject({ parallel: false });
  expect(generationOf("lm/mlx").tools).toMatchObject({ requiredChoice: false, namedChoice: false });
  // The control: a llama.cpp-engine row states no refusal of a forced call.
  expect(present(generationOf("lm/loaded").tools).requiredChoice).not.toBe(false);
});

test("an LM Studio embeddings row is an embedder whose width is measured on the embeddings route", async () => {
  const { capability, calls } = await resolveOne("lm-studio", lmStudio(), "lm/embed", "embed");
  expect(embedding(capability).dims).toBe(5);
  expect(calls.filter((call) => call.path === "/v1/embeddings").map((call) => call.body)).toEqual([{ model: "lm/embed", input: "a" }]);
});
