// A model's own sampler refusals read the same on every route that serves it. Each Claude model the Anthropic table
// keys is folded on the direct Messages wire and on each route an OpenRouter connection offers for it, the router's
// list stating every sampler OpenRouter relays to Anthropic, so a refusal a route's list can erase or widen shows up as
// a difference from the direct wire. A route may carry fewer samplers than the model takes (its SDK or the router drops
// one), never one the model refuses; the pair the model refuses together and the samplers it refuses while thinking are
// the model's, so they are equal on every route.
// @subject packages/inference/src/capability/sources/curated/anthropic.ts
// @subject packages/inference/src/capability/sources/advertised/openrouter.ts

import type { GenerationCapability, ProviderId } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { resolvedFor } from "@orb/testkit/node/helpers";
import { ANTHROPIC_SPELLING, anthropicIds } from "#inference/capability/sources/models/anthropic.ts";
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

const CLAUDE_KEYS = anthropicIds(() => true, ANTHROPIC_SPELLING.direct);

test.for(CLAUDE_KEYS)("%s refuses the same samplers on every OpenRouter route as on the direct wire", async (key) => {
  const routed = `anthropic/${key}`;
  const host = routerHost([{ row: { id: routed, ["supported_parameters"]: RELAYED, ["context_length"]: 200_000 }, endpoints: [] }]);
  await using root = await createRuntimeRoot({ providerFetch: (input, init) => host.fetch(input, init) });
  const [direct] = (await routesOf(root, ANTHROPIC, key.replaceAll(".", "-"))).values();
  if (direct === undefined) {
    throw new Error(`the direct wire folded no generation model for ${key}`);
  }
  const routes = await routesOf(root, OPENROUTER, routed);
  expect(routes.size).toBeGreaterThan(1);
  for (const [api, generation] of routes) {
    expect({ api, refusals: refusalsOf(generation, takenOf(direct)) }).toEqual({ api, refusals: refusalsOf(direct, takenOf(direct)) });
    // A route may carry fewer samplers than the model takes, never one the model refuses.
    expect({ api, beyond: takenOf(generation).filter((knob) => !takenOf(direct).includes(knob)) }).toEqual({ api, beyond: [] });
  }
});
