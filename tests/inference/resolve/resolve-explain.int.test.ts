// @subject packages/inference/src/capability/explain.ts
// `resolveExplain` is the resolver's OWN record: each leaf carries the sources it tried in application order with
// the value each left and which one won, and the winner equals what a turn actually sends. A declared window keeps
// the floor it replaced in the record; a model list with no row for the model is a named miss, not a bare number.

import type { CapabilityExplanation, LeafAttempt } from "@orb/contracts/inference";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  ESTIMABLE_TURNS,
  OPENROUTER_PROVIDER_ID,
  providerIdSchema,
  SYSTEM_ROW_PLACEMENT,
  VLLM_PROVIDER_ID,
  WIRE,
} from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { seedRecallRoom } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { recordRequest, resolvedFor, transcriptConnection } from "@orb/testkit/node/helpers";
import { anthropicModelsPage, RECORDED_ANTHROPIC_ROWS } from "../catalog/anthropic-models.fixtures.ts";
import { createRuntimeRoot, RUNTIME_ENDPOINT, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const HOSTED_MODEL = "vendor/explain-model";
const HOSTED_WINDOW = 750_000;
const HOSTED_OUTPUT = 16_384;
const FLOOR_WINDOW = 8192;
const FLOOR_MAX_OUTPUT = 4096;
const OLLAMA_MODEL = "qwen-explain:latest";
const ROUTE_MODEL = "vendor/route-model";
const CLAUDE_MODEL = "anthropic/claude-explain-model";
const DECLARED_WINDOW = 32_768;
const DECLARED_MAX_OUTPUT = 1234;
const TEMPERATURE = 0.3;
const USER_LINE = { role: "user" as const, content: [{ type: "text" as const, text: "Hello." }] };

const HOSTED_ROW = {
  id: HOSTED_MODEL,
  name: "Explain witness",
  ["context_length"]: HOSTED_WINDOW,
  ["top_provider"]: { ["max_completion_tokens"]: HOSTED_OUTPUT },
  architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
  pricing: { prompt: "0.000001", completion: "0.000002" },
  ["supported_parameters"]: ["temperature"],
};

/** The hosted catalog answers `rows` on the chat list and nothing on the modality-scoped side lists. */
function catalog(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input, init) => {
    const url = new URL(new Request(input, init).url);
    return Promise.resolve(Response.json({ object: "list", data: url.searchParams.has("output_modalities") ? [] : rows }));
  };
}

/** An Ollama server that lists one model and streams one reply; its chat body is kept for the equality assertions. */
function ollamaWire(recorded: RecordedRequest[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    if (path === "/api/tags") {
      return Response.json({ models: [{ name: OLLAMA_MODEL, model: OLLAMA_MODEL }] });
    }
    if (path === "/v1/models") {
      return Response.json({ data: [{ id: OLLAMA_MODEL, object: "model" }] });
    }
    if (path !== "/api/chat") {
      return new Response("not found", { status: 404 });
    }
    const captured = await recordRequest(request);
    if (captured.body["_debug_render_only"] === true) {
      return Response.json({ ["_debug_info"]: { ["rendered_template"]: "a closed prompt" } });
    }
    recorded.push(captured);
    const done = {
      model: "m",
      message: { role: "assistant", content: "" },
      done: true,
      ["done_reason"]: "stop",
      ["prompt_eval_count"]: 10,
      ["eval_count"]: 3,
    };
    const lines = [{ model: "m", message: { role: "assistant", content: "ok" }, done: false }, done].map((line) => JSON.stringify(line)).join("\n");
    return new Response(`${lines}\n`, { headers: { "content-type": "application/x-ndjson" } });
  };
}

/** A leaf as every block's wire carries it, read without its block's value types. */
interface WireLeaf {
  readonly keys: readonly string[];
  readonly member?: string;
  readonly outcome: string;
  readonly value?: unknown;
  readonly attempts: readonly LeafAttempt<unknown>[];
}

function leavesOf(explanation: CapabilityExplanation): readonly WireLeaf[] {
  return explanation.facts.leaves;
}

function leafOf(explanation: CapabilityExplanation, keys: readonly string[]): WireLeaf {
  const found = leavesOf(explanation).find((leaf) => leaf.member === undefined && leaf.keys.join(">") === keys.join(">"));
  if (found === undefined) {
    throw new Error(`the explanation carries no ${keys.join(" > ")} leaf`);
  }
  return found;
}

/** The attempts as a reader compares them: the source, what it left the leaf as and whether it won. */
function shown(leaf: WireLeaf): readonly { readonly source: string; readonly outcome: string; readonly won: boolean }[] {
  return leaf.attempts.map(({ source, outcome, won }) => ({ source, outcome, won }));
}

/** Exactly one attempt won on a stated leaf, and it is the last one that left a value (a trailing miss never wins). */
function expectOneWinner(leaf: WireLeaf): void {
  const winners = leaf.attempts.filter((attempt) => attempt.won);
  expect(winners, leaf.keys.join(" > ")).toHaveLength(1);
  expect(winners[0]).toBe(leaf.attempts.findLast((attempt) => attempt.outcome === "stated" || attempt.outcome === "estimated"));
}

test("a declared window keeps the floor it replaced, and the winning values are the ones a turn sends", async () => {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({ providerFetch: ollamaWire(recorded) });
  const principal = await root.principalFor(root.ownerId);
  const connection = await root.services.connection.create({
    principal,
    providerId: "ollama",
    model: OLLAMA_MODEL,
    baseUrl: "http://127.0.0.1:8703/v1",
    credentialId: null,
    allowBackground: true,
    declared: {
      kind: "generation",
      server: { detectServer: false },
      generation: {
        reasoning: { mode: "none", enabled: false },
        context: { window: DECLARED_WINDOW },
        sampling: { temperature: { min: 0, max: 1 } },
        output: { maxTokens: { min: 1, max: DECLARED_MAX_OUTPUT } },
      },
    },
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });

  const windowFact = leafOf(explanation, ["context", "window"]);
  expect(windowFact.value).toBe(DECLARED_WINDOW);
  expect(leafOf(explanation, ["context", "sendsWindow"]).value).toBe(true);
  // The built-in floor and the server's own estimated floor both tried first and lost; the declaration is last.
  expect(windowFact.attempts.map((attempt) => attempt.source)).toEqual(["kind-floor", "advertised", "declared"]);
  expect(windowFact.attempts[0]).toMatchObject({ source: "kind-floor", value: FLOOR_WINDOW, won: false });
  expect(windowFact.attempts[1]?.source).toBe("advertised");
  expect(windowFact.attempts[1]?.won).toBe(false);
  expect(windowFact.attempts[1]?.value).toBeLessThan(DECLARED_WINDOW);
  expect(windowFact.attempts.at(-1)).toMatchObject({ source: "declared", value: DECLARED_WINDOW, won: true });

  const outputFact = leafOf(explanation, ["output", "maxTokens"]);
  expect(outputFact.value).toEqual({ min: 1, max: DECLARED_MAX_OUTPUT });
  expect(outputFact.attempts.map(({ source, outcome, value, won }) => ({ source, outcome, value, won }))).toEqual([
    { source: "kind-floor", outcome: "estimated", value: { min: 1, max: FLOOR_MAX_OUTPUT }, won: false },
    { source: "declared", outcome: "stated", value: { min: 1, max: DECLARED_MAX_OUTPUT }, won: true },
  ]);
  const samplers = leafOf(explanation, ["sampling"]);
  expect(samplers.value).toMatchObject({ temperature: { min: 0, max: 1 } });
  // The curated Ollama row states a sampler envelope first; the connection's declaration replaces it.
  expect(shown(samplers)).toEqual([
    { source: "kind-floor", outcome: "estimated", won: false },
    { source: "curated", outcome: "stated", won: false },
    { source: "declared", outcome: "stated", won: true },
  ]);
  expect(samplers.attempts.at(-1)?.value).toEqual({ temperature: { min: 0, max: 1 } });
  // The curated Ollama row states tools; the endpoint posture adds the local silence fact at its own stage, the route's
  // tool-choice stage states the forms it carries none of, and the route restates that its server takes no parallel
  // switch, so that stage wins the leaf.
  expect(shown(leafOf(explanation, ["tools"]))).toEqual([
    { source: "kind-floor", outcome: "absent", won: false },
    { source: "curated", outcome: "stated", won: false },
    { source: "endpoint-posture", outcome: "stated", won: false },
    { source: "server-tool-choice", outcome: "stated", won: false },
    { source: "route", outcome: "stated", won: true },
  ]);
  expect(shown(leafOf(explanation, ["output", "structured"]))).toEqual([
    { source: "kind-floor", outcome: "absent", won: false },
    { source: "curated", outcome: "stated", won: true },
  ]);
  // A declaration that restates the floor's value still wins the leaf, because it STATED it.
  expect(leafOf(explanation, ["reasoning", "enabled"]).attempts.map(({ source, outcome, value, won }) => ({ source, outcome, value, won }))).toEqual([
    { source: "kind-floor", outcome: "estimated", value: false, won: false },
    { source: "declared", outcome: "stated", value: false, won: true },
  ]);
  for (const leaf of leavesOf(explanation).filter((candidate) => candidate.outcome === "stated" && candidate.member === undefined)) {
    expectOneWinner(leaf);
  }

  // What the resolver says is what the turn sends: the same window as `num_ctx`, the declared sampler on the
  // wire, and a request for more output than the model allows clamped to the resolved cap as `num_predict`.
  const { resolved } = await root.app.runtime.resolve({
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: connection.id,
    reach: "held",
  });
  expect(resolved.capability.kind).toBe("generation");
  // The ollama row's chat route is the OpenAI-compatible wire, translated to `/api/chat` by the native switch.
  if (resolved.api !== "chat-completions") {
    throw new Error(`the ollama row resolved to ${resolved.api}`);
  }
  await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(resolvedFor(resolved, "chat")),
    signal: new AbortController().signal,
    chatId: await seedRecallRoom(await root.internalCallerFor(root.ownerId)),
    params: { temperature: TEMPERATURE, maxOutputTokens: 999_999 },
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    onDelta: (): void => undefined,
  });
  expect(recorded[0]?.body["options"]).toMatchObject({
    ["num_ctx"]: DECLARED_WINDOW,
    ["num_predict"]: DECLARED_MAX_OUTPUT,
    temperature: TEMPERATURE,
  });
});

test("a route-stated sampler records the route stage, above every tier", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalog([{ id: ROUTE_MODEL }]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: VLLM_PROVIDER_ID, key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: VLLM_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: RUNTIME_ENDPOINT,
    model: ROUTE_MODEL,
    declared: {
      kind: "generation",
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { antislop: true } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { antislop: true } },
      ],
    },
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });

  // The antislop switch is the route's alone: the sampler block the curated fold held gains the two list cells at
  // `route`, and the route's attempt is the winner.
  const samplers = leafOf(explanation, ["sampling"]);
  expect(shown(samplers)).toEqual([
    { source: "kind-floor", outcome: "estimated", won: false },
    { source: "curated", outcome: "stated", won: false },
    { source: "route", outcome: "stated", won: true },
  ]);
  expect(samplers.attempts.at(-1)?.value).toMatchObject({ slopList: true, slopStrength: true });
  expect(present(samplers.attempts.at(-2)).value).not.toMatchObject({ slopList: true });
  // No tier states an output cap, so the leaf keeps the floor's guess.
  const output = leafOf(explanation, ["output", "maxTokens"]);
  expect(shown(output)).toEqual([{ source: "kind-floor", outcome: "estimated", won: true }]);
  // A leaf the route left alone records no `route` attempt, so an unchanged stage can never claim a source.
  expect(leafOf(explanation, ["reasoning", "mode"]).attempts.map((attempt) => attempt.source)).not.toContain("route");
});

test("a prefix-flag continue records the route's reasoning seed above the declared fold", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalog([{ id: ROUTE_MODEL }]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: VLLM_PROVIDER_ID, key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: VLLM_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: RUNTIME_ENDPOINT,
    model: ROUTE_MODEL,
    declared: {
      kind: "generation",
      generation: { reasoning: { mode: "effort", enabled: true }, turns: { assistantPrefill: true } },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { prefill: "prefix-flag" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { prefill: "prefix-flag" } },
      ],
    },
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });

  const seedable = leafOf(explanation, ["reasoning", "seedable"]);
  expect(seedable.value).toBe(true);
  expect(seedable.attempts.at(-1)).toMatchObject({ source: "route", outcome: "stated", won: true });
  expectOneWinner(seedable);
});

test("a hosted model list's window is the advertised source, above the floor it replaced", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalog([HOSTED_ROW]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: HOSTED_MODEL,
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });
  const windowFact = leafOf(explanation, ["context", "window"]);
  expect(windowFact.value).toBe(HOSTED_WINDOW);
  expect(leafOf(explanation, ["context", "sendsWindow"]).outcome).toBe("absent");
  expect(windowFact.attempts.map((attempt) => attempt.source)).toEqual(["kind-floor", "advertised"]);
  expect(windowFact.attempts[0]).toMatchObject({ value: FLOOR_WINDOW, won: false });
  expect(windowFact.attempts.at(-1)).toMatchObject({ source: "advertised", outcome: "stated", value: HOSTED_WINDOW, won: true });
  // OpenRouter's advertised tier states the output cap the row carries; nothing declares one.
  const outputFact = leafOf(explanation, ["output", "maxTokens"]);
  expect(outputFact.value).toMatchObject({ max: HOSTED_OUTPUT });
  expect(shown(outputFact)).toEqual([
    { source: "kind-floor", outcome: "estimated", won: false },
    { source: "advertised", outcome: "stated", won: true },
  ]);
  expect(explanation.model).toBe(HOSTED_MODEL);
  expect(explanation.capability).toMatchObject({ kind: "generation" });
  // The explanation names the route its facts were folded for.
  expect(explanation.route).toMatchObject({ provider: OPENROUTER_PROVIDER_ID, wire: "openai-compat" });
});

test("a Claude model whose list already states schema output is decided by the list, over the curated row", async () => {
  const claudeRow = { ...HOSTED_ROW, id: CLAUDE_MODEL, ["supported_parameters"]: ["temperature", "structured_outputs"] };
  await using root = await createRuntimeRoot({ providerFetch: catalog([claudeRow]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: CLAUDE_MODEL,
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });
  // The curated row and the list both say `schema`; the list is the later tier, so it wins, and no other stage records the fact.
  expect(leafOf(explanation, ["output", "structured"]).attempts.map(({ source, outcome, value, won }) => ({ source, outcome, value, won }))).toEqual([
    { source: "kind-floor", outcome: "absent", value: undefined, won: false },
    { source: "curated", outcome: "stated", value: ["schema"], won: false },
    { source: "advertised", outcome: "stated", value: ["schema"], won: true },
  ]);
});

/** Every attempt that says the advertised tier was consulted and carried no row. */
function catalogMisses(explanation: CapabilityExplanation): readonly { readonly source: string; readonly outcome: string }[] {
  return leavesOf(explanation).flatMap((leaf) => leaf.attempts.filter((attempt) => attempt.outcome === "catalog-miss"));
}

test("a list that names the model records no catalog miss, and one that omits it does", async () => {
  const listed = { ...RECORDED_ANTHROPIC_ROWS["claude-haiku-5-5"], id: "claude-opus-5-5" };
  for (const [rows, misses] of [
    [[listed], false],
    [[RECORDED_ANTHROPIC_ROWS["claude-haiku-5-5"]], true],
  ] as const) {
    expect((await anthropicMisses(rows)).length > 0).toBe(misses);
  }
});

/** The catalog misses an explanation of a direct Anthropic row on `claude-opus-5-5` records under a list of `rows`. */
async function anthropicMisses(rows: readonly unknown[]): Promise<ReturnType<typeof catalogMisses>> {
  const page = anthropicModelsPage(rows);
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(page)) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "anthropic", key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: "claude-opus-5-5",
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });
  expect(leavesOf(explanation).length).toBeGreaterThan(0);
  return catalogMisses(explanation);
}

test("a catalog the warm could not read records no catalog miss", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.reject(new Error("the catalog host is down")) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: HOSTED_MODEL,
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });
  expect(catalogMisses(explanation)).toEqual([]);
});

test("a model list with no row for the model names the miss instead of showing a bare floor", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalog([{ ...HOSTED_ROW, id: "vendor/other-model" }]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: HOSTED_MODEL,
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });
  const windowFact = leafOf(explanation, ["context", "window"]);
  expect(windowFact.value).toBe(FLOOR_WINDOW);
  expect(windowFact.attempts.map((attempt) => ({ source: attempt.source, outcome: attempt.outcome, value: attempt.value }))).toEqual([
    { source: "kind-floor", outcome: "estimated", value: FLOOR_WINDOW },
    { source: "advertised", outcome: "catalog-miss", value: undefined },
  ]);
  expect(windowFact.attempts[0]?.won).toBe(true);
  expect(windowFact.attempts[1]?.won).toBe(false);
});

test("an own server holds the floor for a turn cell a shipped row states, and the row stays on the fact as a suggestion", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalog([]) });
  const principal = await root.principalFor(root.ownerId);
  // The endpoint route keeps the guessed turn cells as guesses (a hosted route states them), so they stay attributable.
  // A namespaced Gemini id, as a user's own proxy lists it, reads the family row that folds a system row on every route;
  // that row describes Google's API, so here it is a suggestion and the cells hold the floor.
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: RUNTIME_ENDPOINT,
    model: "google/gemini-3.1-pro-preview",
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });

  const resolved = explanation.capability.kind === "generation" ? explanation.capability.generation.turns : undefined;
  expect(resolved).toMatchObject({ midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict" });
  // A system row inside the delivered history folds: the floor's strict placement, every cell a guess.
  expect(SYSTEM_ROW_PLACEMENT[present(resolved).roleHandlingFloor]).toBe("fold");
  const guessed = ESTIMABLE_TURNS.filter((cell) => leafOf(explanation, ["turns", cell]).attempts.find((attempt) => attempt.won)?.outcome === "estimated");
  expect(guessed).toEqual([...ESTIMABLE_TURNS]);
  for (const cell of ["midConversationSystem", "historySystemRows"] as const) {
    const leaf = leafOf(explanation, ["turns", cell]);
    expect(
      leaf.attempts.find((attempt) => attempt.won),
      cell,
    ).toMatchObject({ source: "endpoint-posture", outcome: "estimated", value: false });
    // The shipped row's statement stays on the fact, beaten, so the editor can offer it.
    expect(
      leaf.attempts.find((attempt) => attempt.source === "curated"),
      cell,
    ).toMatchObject({ outcome: "stated", value: false, won: false });
    expectOneWinner(leaf);
  }
});

test("a Custom connection pointed at vLLM still takes its turn cells from its own declaration, never vLLM's shipped row", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalog([]) });
  const principal = await root.principalFor(root.ownerId);
  // The registered row decides: the picked server lends its features, not the authority over the turn cells.
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: RUNTIME_ENDPOINT,
    model: "google/gemini-3.1-pro-preview",
    declared: { serverType: providerIdSchema.parse(VLLM_PROVIDER_ID) },
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });
  for (const cell of ["midConversationSystem", "historySystemRows"] as const) {
    expect(
      leafOf(explanation, ["turns", cell]).attempts.find((attempt) => attempt.won),
      cell,
    ).toMatchObject({ source: "endpoint-posture", outcome: "estimated" });
  }
});

test("a turn cell a connection declares reaches the funnel as stated, over the shipped row and the floor", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalog([]) });
  const principal = await root.principalFor(root.ownerId);
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: RUNTIME_ENDPOINT,
    model: "google/gemini-3.1-pro-preview",
    declared: { generation: { turns: { roleHandlingFloor: "none", midConversationSystem: true, historySystemRows: true } } },
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });
  const resolved = explanation.capability.kind === "generation" ? explanation.capability.generation.turns : undefined;
  expect(resolved).toMatchObject({ midConversationSystem: true, historySystemRows: true, roleHandlingFloor: "none" });
  for (const cell of ESTIMABLE_TURNS.filter((turn) => turn !== "assistantPrefill")) {
    const leaf = leafOf(explanation, ["turns", cell]);
    // `turnsLevelFor` reads a stated floor as the model's own and an estimated one as a guess the preset may run under.
    expect(
      leaf.attempts.find((attempt) => attempt.won),
      cell,
    ).toMatchObject({ source: "declared", outcome: "stated" });
    expectOneWinner(leaf);
  }
  // The cell the connection left alone still holds the floor's guess.
  expect(leafOf(explanation, ["turns", "assistantPrefill"]).attempts.find((attempt) => attempt.won)).toMatchObject({ outcome: "estimated" });
});

test("a shipped row for a named server keeps the curated turn cells of the model it serves as stated", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalog([]) });
  const principal = await root.principalFor(root.ownerId);
  // The same id and the same family row as the Custom case above: only the registered row differs.
  const connection = await root.services.connection.create({
    principal,
    providerId: VLLM_PROVIDER_ID,
    credentialId: null,
    baseUrl: RUNTIME_ENDPOINT,
    model: "google/gemini-3.1-pro-preview",
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });
  for (const cell of ["midConversationSystem", "historySystemRows"] as const) {
    expect(
      leafOf(explanation, ["turns", cell]).attempts.find((attempt) => attempt.won),
      cell,
    ).toMatchObject({ source: "curated", outcome: "stated", value: false });
  }
});
