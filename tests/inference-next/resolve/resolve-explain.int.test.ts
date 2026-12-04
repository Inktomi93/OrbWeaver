// @subject packages/inference/src/capability/explain.ts
// `resolveExplain` is the resolver's OWN record: each fact carries the sources it tried in application order with
// the value each left and which one won, and the winner equals what a turn actually sends. A declared window keeps
// the floor it replaced in the record; a model list with no row for the model is a named miss, not a bare number.

import type { CapabilityExplanation, ExplainedFact } from "@orb/contracts/inference";
import { SYSTEM_ROW_PLACEMENT } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { seedRecallRoom } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { recordRequest } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_ENDPOINT, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const HOSTED_MODEL = "vendor/explain-model";
const HOSTED_WINDOW = 750_000;
const HOSTED_OUTPUT = 16_384;
const FLOOR_WINDOW = 8192;
const FLOOR_MAX_OUTPUT = 4096;
const OLLAMA_MODEL = "qwen-explain:latest";
const ROUTE_MODEL = "vendor/route-model";
const DEEPSEEK_MODEL = "deepseek-v4-flash";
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

function factOf<K extends ExplainedFact["fact"]>(explanation: CapabilityExplanation, fact: K): Extract<ExplainedFact, { readonly fact: K }> {
  const found = explanation.facts.find((candidate): candidate is Extract<ExplainedFact, { readonly fact: K }> => candidate.fact === fact);
  if (found === undefined) {
    throw new Error(`the explanation carries no ${fact} fact`);
  }
  return found;
}

/** Exactly one attempt won, and it is the last one that stated a value (a trailing miss never wins). */
function expectOneWinner(fact: ExplainedFact): void {
  const winners = fact.attempts.filter((attempt) => attempt.won);
  expect(winners).toHaveLength(1);
  expect(winners[0]).toBe(fact.attempts.findLast((attempt) => attempt.outcome === "stated"));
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
      features: { detectServer: false },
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

  const windowFact = factOf(explanation, "window");
  expect(windowFact.value).toMatchObject({ window: DECLARED_WINDOW, estimated: false, declared: true, sendsWindow: true });
  // The built-in floor and the server's own estimated floor both tried first and lost; the declaration is last.
  expect(windowFact.attempts.map((attempt) => attempt.source)).toEqual(["kind-floor", "advertised", "declared"]);
  expect(windowFact.attempts[0]).toMatchObject({ source: "kind-floor", value: FLOOR_WINDOW, won: false });
  expect(windowFact.attempts[1]?.source).toBe("advertised");
  expect(windowFact.attempts[1]?.won).toBe(false);
  expect(windowFact.attempts[1]?.value).toBeLessThan(DECLARED_WINDOW);
  expect(windowFact.attempts.at(-1)).toMatchObject({ source: "declared", value: DECLARED_WINDOW, won: true });

  const outputFact = factOf(explanation, "maxOutput");
  expect(outputFact.value).toMatchObject({ max: DECLARED_MAX_OUTPUT, estimated: false, declared: true });
  expect(outputFact.attempts).toEqual([
    { source: "kind-floor", outcome: "stated", value: FLOOR_MAX_OUTPUT, won: false },
    { source: "declared", outcome: "stated", value: DECLARED_MAX_OUTPUT, won: true },
  ]);
  const samplers = factOf(explanation, "samplers");
  expect(samplers.value["temperature"]).toEqual({ min: 0, max: 1 });
  // The curated Ollama row states a sampler envelope first; the connection's declaration replaces it.
  expect(samplers.attempts.map(({ source, outcome, won }) => ({ source, outcome, won }))).toEqual([
    { source: "kind-floor", outcome: "stated", won: false },
    { source: "curated", outcome: "stated", won: false },
    { source: "declared", outcome: "stated", won: true },
  ]);
  expect(samplers.attempts.at(-1)?.value).toEqual({ temperature: { min: 0, max: 1 } });
  // The curated Ollama row states tools; the endpoint posture adds the local silence fact at its own stage.
  expect(factOf(explanation, "tools").attempts.map(({ source, outcome, won }) => ({ source, outcome, won }))).toEqual([
    { source: "kind-floor", outcome: "stated", won: false },
    { source: "curated", outcome: "stated", won: false },
    { source: "endpoint-posture", outcome: "stated", won: true },
  ]);
  expect(factOf(explanation, "structured").attempts).toEqual([
    { source: "kind-floor", outcome: "stated", value: null, won: false },
    { source: "curated", outcome: "stated", value: ["schema"], won: true },
  ]);
  // A declaration that restates the floor's value still wins the fact, because it STATED it.
  expect(factOf(explanation, "reasoning").attempts).toEqual([
    { source: "kind-floor", outcome: "stated", value: { mode: "none", enabled: false }, won: false },
    { source: "declared", outcome: "stated", value: { mode: "none", enabled: false }, won: true },
  ]);
  expectOneWinner(windowFact);
  expectOneWinner(outputFact);
  expectOneWinner(samplers);
  for (const fact of explanation.facts) {
    expectOneWinner(fact);
  }

  // What the resolver says is what the turn sends: the same window as `num_ctx`, the declared sampler on the
  // wire, and a request for more output than the model allows clamped to the resolved cap as `num_predict`.
  const { resolved } = await root.app.runtime.resolve({
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: connection.id,
    cachedFacts: true,
  });
  expect(resolved.capability.kind).toBe("generation");
  // The ollama row's chat route is the OpenAI-compatible wire, translated to `/api/chat` by the native switch.
  if (resolved.api !== "chat-completions") {
    throw new Error(`the ollama row resolved to ${String(resolved.api)}`);
  }
  await root.app.runtime.executor.runChatTurn({
    api: resolved.api,
    connection: { ...resolved, task: "chat" },
    signal: new AbortController().signal,
    chatId: await seedRecallRoom(await root.internalCallerFor(root.ownerId)),
    params: { temperature: TEMPERATURE, maxOutputTokens: 999_999 },
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    onDelta: (): void => undefined,
  });
  expect(recorded[0]?.body["options"]).toMatchObject({
    ["num_ctx"]: windowFact.value.window,
    ["num_predict"]: outputFact.value.max,
    temperature: TEMPERATURE,
  });
});

test("a route-stated sampler records the route stage, above every tier", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalog([{ id: ROUTE_MODEL }]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "vllm", key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: "vllm",
    credentialId: credential.id,
    baseUrl: RUNTIME_ENDPOINT,
    model: ROUTE_MODEL,
    declared: { kind: "generation", features: { detectServer: false, antislop: true } },
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });

  // The antislop switch is the route's alone: the sampler block the curated fold held gains the two list cells at
  // `route`, and the route's attempt is the winner.
  const samplers = factOf(explanation, "samplers");
  expect(samplers.attempts.map(({ source, outcome, won }) => ({ source, outcome, won }))).toEqual([
    { source: "kind-floor", outcome: "stated", won: false },
    { source: "curated", outcome: "stated", won: false },
    { source: "route", outcome: "stated", won: true },
  ]);
  expect(samplers.attempts.at(-1)?.value).toMatchObject({ slopList: true, slopStrength: true });
  expect(present(samplers.attempts.at(-2)).value).not.toMatchObject({ slopList: true });
  // No tier states an output cap, so the fact keeps the floor and is marked as the estimate it is.
  const output = factOf(explanation, "maxOutput");
  expect(output.value).toMatchObject({ estimated: true, declared: false });
  expect(output.attempts.map((attempt) => attempt.source)).toEqual(["kind-floor"]);
  // A fact the route left alone records no `route` attempt, so an unchanged stage can never claim a source.
  expect(factOf(explanation, "reasoning").attempts.map((attempt) => attempt.source)).not.toContain("route");
});

test("DeepSeek's prefix-flag continue records the route's reasoning seed above the curated fold", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalog([{ id: DEEPSEEK_MODEL }]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "deepseek", key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: "deepseek",
    credentialId: credential.id,
    baseUrl: null,
    model: DEEPSEEK_MODEL,
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });

  const reasoning = factOf(explanation, "reasoning");
  expect(reasoning.value).toMatchObject({ seedable: true });
  expect(reasoning.attempts.at(-1)).toMatchObject({ source: "route", outcome: "stated", won: true });
  expectOneWinner(reasoning);
});

test("a hosted model list's window is the advertised source, above the floor it replaced", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalog([HOSTED_ROW]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "openrouter", key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: "openrouter",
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
  const windowFact = factOf(explanation, "window");
  expect(windowFact.value).toMatchObject({ window: HOSTED_WINDOW, estimated: false, declared: false, sendsWindow: false });
  expect(windowFact.attempts.map((attempt) => attempt.source)).toEqual(["kind-floor", "advertised"]);
  expect(windowFact.attempts[0]).toMatchObject({ value: FLOOR_WINDOW, won: false });
  expect(windowFact.attempts.at(-1)).toMatchObject({ source: "advertised", value: HOSTED_WINDOW, won: true });
  // OpenRouter's advertised tier states the output cap the row carries; nothing declares one.
  const outputFact = factOf(explanation, "maxOutput");
  expect(outputFact.value).toMatchObject({ max: HOSTED_OUTPUT, estimated: false, declared: false });
  expect(outputFact.attempts.map((attempt) => attempt.source)).toEqual(["kind-floor", "advertised"]);
  expect(explanation.task).toBe("chat");
  expect(explanation.model).toBe(HOSTED_MODEL);
  expect(explanation.capability).toMatchObject({ kind: "generation" });
});

test("a Claude model whose list already states schema output is decided by the list, over the curated row", async () => {
  const claudeRow = { ...HOSTED_ROW, id: CLAUDE_MODEL, ["supported_parameters"]: ["temperature", "structured_outputs"] };
  await using root = await createRuntimeRoot({ providerFetch: catalog([claudeRow]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "openrouter", key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: "openrouter",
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
  expect(factOf(explanation, "structured").attempts).toEqual([
    { source: "kind-floor", outcome: "stated", value: null, won: false },
    { source: "curated", outcome: "stated", value: ["schema"], won: false },
    { source: "advertised", outcome: "stated", value: ["schema"], won: true },
  ]);
});

/** Every attempt that says the advertised tier was consulted and carried no row. */
function catalogMisses(explanation: CapabilityExplanation): readonly { readonly source: string; readonly outcome: string }[] {
  return explanation.facts.flatMap((fact) => fact.attempts.filter((attempt) => attempt.outcome === "catalog-miss"));
}

test("a wire that reads no model list records no catalog miss", async () => {
  // The runtime's warm still dials the anthropic catalog, so a list may be held; the advertised tier never reads it on
  // this wire, so no fact may claim "the catalog lists no row for this model".
  await using root = await createRuntimeRoot({ providerFetch: catalog([HOSTED_ROW]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "anthropic", key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: "claude-opus-5",
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });
  expect(explanation.facts.length).toBeGreaterThan(0);
  expect(catalogMisses(explanation)).toEqual([]);
});

test("a catalog the warm could not read records no catalog miss", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.reject(new Error("the catalog host is down")) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "openrouter", key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: "openrouter",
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
  const credential = await root.services.credentials.add({ principal, provider: "openrouter", key: RUNTIME_KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: "openrouter",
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
  const windowFact = factOf(explanation, "window");
  expect(windowFact.value).toMatchObject({ window: FLOOR_WINDOW, estimated: true });
  expect(windowFact.attempts.map((attempt) => ({ source: attempt.source, outcome: attempt.outcome, value: attempt.value }))).toEqual([
    { source: "kind-floor", outcome: "stated", value: FLOOR_WINDOW },
    { source: "advertised", outcome: "catalog-miss", value: null },
  ]);
  expect(windowFact.attempts[0]?.won).toBe(true);
  expect(windowFact.attempts[1]?.won).toBe(false);
});

test("a wrong system-row placement is explained by the curated row that folds it", async () => {
  await using root = await createRuntimeRoot({ providerFetch: catalog([]) });
  const principal = await root.principalFor(root.ownerId);
  // The endpoint route keeps `turnsEstimated` (a hosted route strips it), so the guessed cells stay attributable.
  const connection = await root.services.connection.create({
    principal,
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: RUNTIME_ENDPOINT,
    model: "gemini-2.5-flash",
  });
  const explanation = await root.services.connection.explain({
    principal,
    connectionId: connection.id,
    task: "chat",
    signal: new AbortController().signal,
  });

  const turns = factOf(explanation, "turns");
  expect(turns.value).toMatchObject({ midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict" });
  // A system row inside the delivered history folds: the floor's strict placement, and the two cells the floor guessed.
  expect(SYSTEM_ROW_PLACEMENT[turns.value.roleHandlingFloor]).toBe("fold");
  expect(turns.value.estimated).toEqual(["assistantPrefill", "roleHandlingFloor"]);
  const winner = turns.attempts.findLast((attempt) => attempt.won);
  expect(winner).toMatchObject({ source: "curated", outcome: "stated" });
  expect(winner?.value).toMatchObject({ midConversationSystem: false, historySystemRows: false });
  expectOneWinner(turns);
});
