// A model's own sampler refusals read the same on every route that serves it. Each Claude model the direct Anthropic
// row lists (the recorded Models API answer, read through the connection's own model list) is folded on the direct
// Messages wire and on each route an OpenRouter connection offers for it, the router's list stating every sampler
// OpenRouter relays to Anthropic, so a refusal a route's list can erase or widen shows up as a difference from the
// direct wire. The recording holds a model that refuses the temperature and top-p pair and one that takes no sampler. A route may carry fewer samplers than the model takes (its SDK or the router drops
// one), never one the model refuses; the pair the model refuses together and the samplers it refuses while thinking are
// the model's, so they are equal on every route.
// @subject packages/inference/src/capability/sources/curated/anthropic.ts
// @subject packages/inference/src/capability/sources/advertised/openrouter.ts

import type { GenerationCapability, ProviderId } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { resolvedFor } from "@orb/testkit/node/helpers";
import { anthropicModelsPage, RECORDED_ANTHROPIC_ROWS } from "../../catalog/anthropic-models.fixtures.ts";
import { routerHost } from "../../catalog/openrouter-upstreams.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../../roles/runtime.fixtures.ts";

const OPENROUTER: ProviderId = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
const ANTHROPIC: ProviderId = providerIdSchema.parse("anthropic");
const OPENAI: ProviderId = providerIdSchema.parse(OPENAI_PROVIDER_ID);

// What OpenRouter's model row lists for a Claude model that takes samplers (GET /api/v1/models, the 4.x rows).
const RELAYED = ["max_tokens", "temperature", "top_p", "top_k", "stop", "tools", "tool_choice", "reasoning", "include_reasoning"];
const SAMPLED = ["temperature", "topP", "topK"] as const;

// The model's own refusals on one folded route: the pairs it refuses together, among the knobs `taken` names (a pair over
// a knob the model takes nowhere can never bite), and the samplers it refuses while thinking.
function refusalsOf(generation: GenerationCapability, taken: readonly string[]): unknown {
  const pairs = (generation.exclusiveSamplers ?? []).filter((pair) => pair.every((knob) => taken.includes(knob)));
  return { exclusive: pairs, offOnly: generation.reasoning.offOnlySamplers ?? [] };
}

// The samplers among temperature, top-p and top-k a folded route carries.
function takenOf(generation: GenerationCapability): readonly string[] {
  return SAMPLED.filter((knob) => generation.sampling[knob] !== undefined);
}

// Each folded route of a `providerId` connection to `model`, by its api.
async function routesOf(
  root: Awaited<ReturnType<typeof createRuntimeRoot>>,
  providerId: ProviderId,
  model: string,
): Promise<ReadonlyMap<string, GenerationCapability>> {
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId, credentialId: credential.id, baseUrl: null, model });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: row.id,
  });
  const chat = resolvedFor(resolved, "chat");
  return new Map(
    (chat.routes ?? [chat]).flatMap((route) => (route.capability.kind === "generation" ? [[route.api, route.capability.generation] as const] : [])),
  );
}

const ANTHROPIC_LIST_PATH = "/v1/models";
const ANTHROPIC_PAGE = anthropicModelsPage(Object.values(RECORDED_ANTHROPIC_ROWS));

// OpenRouter's id for a direct Claude id: the same name under its `anthropic/` namespace.
const routedIdOf = (id: string): string => `anthropic/${id}`;

// A root whose Anthropic list answers the recorded page, and whose OpenRouter list holds `routed`.
function anthropicListedRoot(routed: readonly string[]): ReturnType<typeof createRuntimeRoot> {
  const router = routerHost(routed.map((id) => ({ row: { id, ["supported_parameters"]: RELAYED, ["context_length"]: 200_000 }, endpoints: [] })));
  return createRuntimeRoot({
    providerFetch: (input, init) => {
      const url = new URL(new Request(input, init).url);
      return url.hostname === "api.anthropic.com" && url.pathname === ANTHROPIC_LIST_PATH
        ? Promise.resolve(Response.json(ANTHROPIC_PAGE))
        : router.fetch(input, init);
    },
  });
}

// The ids the direct row's model list names.
async function directListedIds(root: Awaited<ReturnType<typeof createRuntimeRoot>>): Promise<readonly string[]> {
  const listedIds = Object.keys(RECORDED_ANTHROPIC_ROWS);
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: ANTHROPIC, key: RUNTIME_KEY });
  const lister = await root.services.connection.create({
    principal,
    providerId: ANTHROPIC,
    credentialId: credential.id,
    baseUrl: null,
    model: listedIds[0] ?? "",
  });
  const listing = await root.services.connection.catalogModels({ principal, connectionId: lister.id, signal: new AbortController().signal });
  if (!listing.listed) {
    throw new Error(`the direct row listed no models: ${listing.reason}`);
  }
  const models = listing.models.map((entry) => entry.id);
  // The control: the list names every recorded row, so no model a case covers is skipped.
  expect(models.toSorted()).toEqual(listedIds.toSorted());
  return models;
}

function missingRoute(): never {
  throw new Error("the connection folded no such route");
}

async function directOf(root: Awaited<ReturnType<typeof createRuntimeRoot>>, model: string): Promise<GenerationCapability> {
  const [direct] = (await routesOf(root, ANTHROPIC, model)).values();
  if (direct === undefined) {
    throw new Error(`the direct wire folded no generation model for ${model}`);
  }
  return direct;
}

test("each Claude model the direct row lists refuses the same samplers on every OpenRouter route as on the direct wire", async () => {
  await using root = await anthropicListedRoot(Object.keys(RECORDED_ANTHROPIC_ROWS).map(routedIdOf));
  for (const model of await directListedIds(root)) {
    const direct = await directOf(root, model);
    const routes = await routesOf(root, OPENROUTER, routedIdOf(model));
    expect({ model, routes: routes.size }).toEqual({ model, routes: 3 });
    for (const [api, generation] of routes) {
      expect({ model, api, refusals: refusalsOf(generation, takenOf(direct)) }).toEqual({ model, api, refusals: refusalsOf(direct, takenOf(direct)) });
      // A route may carry fewer samplers than the model takes, never one the model refuses.
      expect({ model, api, beyond: takenOf(generation).filter((knob) => !takenOf(direct).includes(knob)) }).toEqual({ model, api, beyond: [] });
    }
  }
});

test("with no OpenRouter list loaded, OpenRouter's Messages route takes each Claude model's own samplers, as the direct wire does", async () => {
  await using root = await anthropicListedRoot([]);
  const models = await directListedIds(root);
  // The control: some listed model takes samplers, so an empty set on every route cannot pass.
  const takers = await Promise.all(models.map(async (model) => takenOf(await directOf(root, model)).length > 0));
  expect(takers).toContain(true);
  for (const model of models) {
    const direct = await directOf(root, model);
    const messages = (await routesOf(root, OPENROUTER, routedIdOf(model))).get("anthropic-messages");
    expect({ model, taken: messages === undefined ? "no Messages route" : takenOf(messages) }).toEqual({ model, taken: takenOf(direct) });
  }
});

test("a Claude point release no table names offers no sampler on any Messages route, since Claude 4.7 and later refuse them", async () => {
  await using root = await anthropicListedRoot([]);
  // A later point release of a current generation, which no row lists and no list here names.
  const direct = await directOf(root, "claude-opus-5-6");
  const routed = (await routesOf(root, OPENROUTER, "anthropic/claude-opus-5.6")).get("anthropic-messages");
  expect({ direct: takenOf(direct), routed: routed === undefined ? "no Messages route" : takenOf(routed) }).toEqual({ direct: [], routed: [] });
  // The control: a model the table says takes the samplers carries them on both wires.
  const known = (await routesOf(root, OPENROUTER, "anthropic/claude-opus-4.6")).get("anthropic-messages");
  expect({ direct: takenOf(await directOf(root, "claude-opus-4-6")), routed: known === undefined ? "no Messages route" : takenOf(known) }).toEqual({
    direct: SAMPLED,
    routed: SAMPLED,
  });
});

test("a Claude point release no table names takes no sampler OpenRouter's list advertises for it, on any route", async () => {
  // OpenRouter's rows list every sampler it relays, for the unlisted id and for a model the table names.
  await using root = await anthropicListedRoot(["anthropic/claude-opus-5.6", "anthropic/claude-opus-4.6"]);
  const unknown = await routesOf(root, OPENROUTER, "anthropic/claude-opus-5.6");
  expect(unknown.size).toBe(3);
  for (const [api, generation] of unknown) {
    expect({ api, taken: takenOf(generation) }).toEqual({ api, taken: [] });
  }
  // The control: the list's samplers reach a model the table says takes them.
  expect(takenOf((await routesOf(root, OPENROUTER, "anthropic/claude-opus-4.6")).get("chat-completions") ?? missingRoute())).toContain("temperature");
});

test("GPT-5, which refuses every sampler at every effort, takes none on any OpenRouter route either", async () => {
  // OpenRouter's row for a model that relays the samplers lists them, whatever the model refuses upstream.
  const router = routerHost([{ row: { id: "openai/gpt-5", ["supported_parameters"]: RELAYED, ["context_length"]: 400_000 }, endpoints: [] }]);
  await using root = await createRuntimeRoot({ providerFetch: (input, init) => router.fetch(input, init) });
  const [direct] = (await routesOf(root, OPENAI, "gpt-5")).values();
  if (direct === undefined) {
    throw new Error("the direct wire folded no generation model for gpt-5");
  }
  expect(takenOf(direct)).toEqual([]);
  const routes = await routesOf(root, OPENROUTER, "openai/gpt-5");
  expect(routes.size).toBeGreaterThan(1);
  for (const [api, generation] of routes) {
    expect({ api, taken: takenOf(generation) }).toEqual({ api, taken: [] });
  }
});

test("a Gemini model's own sampler spans and refusals hold on OpenRouter, whatever its list names", async () => {
  // OpenRouter's row names the generic knobs, with spans no Gemini model takes.
  const listed = [...RELAYED, "min_p"];
  const ids = ["google/gemini-3.1-pro-preview", "google/gemini-4-hydrogen"];
  const router = routerHost(ids.map((id) => ({ row: { id, ["supported_parameters"]: listed, ["context_length"]: 1_048_576 }, endpoints: [] })));
  await using root = await createRuntimeRoot({ providerFetch: (input, init) => router.fetch(input, init) });
  const [three, four] = await Promise.all(ids.map(async (id) => [...(await routesOf(root, OPENROUTER, id)).values()]));
  // Gemini 3 takes top-k only from 1 to 64 and no min-p; Gemini 4 ignores temperature, top-p and top-k on every route.
  for (const generation of three ?? []) {
    expect({ topK: generation.sampling.topK, minP: generation.sampling.minP }).toEqual({ topK: { min: 1, max: 64 }, minP: undefined });
  }
  for (const generation of four ?? []) {
    expect(takenOf(generation)).toEqual([]);
  }
  // The control: each model folds the routes the case reads.
  expect([three?.length, four?.length]).toEqual([3, 3]);
});
