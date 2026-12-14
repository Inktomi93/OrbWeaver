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
import { OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { resolvedFor } from "@orb/testkit/node/helpers";
import { anthropicModelsPage, RECORDED_ANTHROPIC_ROWS } from "../../catalog/anthropic-models.fixtures.ts";
import { routerHost } from "../../catalog/openrouter-upstreams.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY } from "../../roles/runtime.fixtures.ts";

const OPENROUTER: ProviderId = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
const ANTHROPIC: ProviderId = providerIdSchema.parse("anthropic");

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

test("each Claude model the direct row lists refuses the same samplers on every OpenRouter route as on the direct wire", async () => {
  const listedIds = Object.keys(RECORDED_ANTHROPIC_ROWS);
  const router = routerHost(
    listedIds.map((id) => ({ row: { id: routedIdOf(id), ["supported_parameters"]: RELAYED, ["context_length"]: 200_000 }, endpoints: [] })),
  );
  await using root = await createRuntimeRoot({
    providerFetch: (input, init) => {
      const url = new URL(new Request(input, init).url);
      return url.hostname === "api.anthropic.com" && url.pathname === ANTHROPIC_LIST_PATH
        ? Promise.resolve(Response.json(ANTHROPIC_PAGE))
        : router.fetch(input, init);
    },
  });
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
  // The control: the list names every recorded row, so no model the case covers is skipped.
  expect(models.toSorted()).toEqual(listedIds.toSorted());
  for (const model of models) {
    const [direct] = (await routesOf(root, ANTHROPIC, model)).values();
    if (direct === undefined) {
      throw new Error(`the direct wire folded no generation model for ${model}`);
    }
    const routes = await routesOf(root, OPENROUTER, routedIdOf(model));
    expect({ model, routes: routes.size }).toEqual({ model, routes: 3 });
    for (const [api, generation] of routes) {
      expect({ model, api, refusals: refusalsOf(generation, takenOf(direct)) }).toEqual({ model, api, refusals: refusalsOf(direct, takenOf(direct)) });
      // A route may carry fewer samplers than the model takes, never one the model refuses.
      expect({ model, api, beyond: takenOf(generation).filter((knob) => !takenOf(direct).includes(knob)) }).toEqual({ model, api, beyond: [] });
    }
  }
});
