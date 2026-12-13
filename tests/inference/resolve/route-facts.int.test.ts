// @subject packages/inference/src/capability/floor.ts
// The controls a route alone decides are stamped onto the resolved descriptor, so the editor hides them where the
// route cannot carry them: OpenRouter's chat route compresses the chat on its side, and a prefix-flag continue (DeepSeek's
// /beta route) carries a seeded chain of thought. A route that does neither states neither.
import type { ApiFeatures, Capability, GenerationCapability } from "@orb/contracts/inference";
import { NANOGPT_PROVIDER_ID, OPENROUTER_PROVIDER_ID, VLLM_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { statesKnob } from "@orb/contracts/preset";
import type { Resolved } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_ENDPOINT, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const PLAIN_MODEL = "vendor/plain-model";
const DEEPSEEK_MODEL = "deepseek-flash";
const DEEPSEEK_BETA_PATH = "/beta";

/** The provider's model list answers `rows` on its chat list and nothing on any side list. */
function listing(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    return Promise.resolve(Response.json({ object: "list", data: pathname.endsWith("/models") ? rows : [], models: [] }));
  };
}

async function generationOf(providerId: string, model: string, row: Readonly<Record<string, unknown>> = {}): Promise<GenerationCapability> {
  await using root = await createRuntimeRoot({ providerFetch: listing([{ id: model, ...row }]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: RUNTIME_KEY });
  const created = await root.services.connection.create({ principal, providerId, credentialId: credential.id, baseUrl: null, model });
  const { capability } = capabilityReadOf(
    await root.services.connection.capabilities({
      reach: "full",
      principal,
      connectionId: created.id,
      signal: new AbortController().signal,
    }),
  );
  if (capability.kind !== "generation") {
    throw new Error(`${model} resolved as ${capability.kind}`);
  }
  return capability.generation;
}

/** A model that thinks and continues a trailing assistant row, so only the route decides whether a seed rides. */
const THINKING_CONTINUER = { reasoning: { mode: "effort", enabled: true }, turns: { assistantPrefill: true } } as const;

/** The connection on `providerId`, with `features` declared on its route when stated. */
async function resolvedOf(providerId: string, model: string, features?: ApiFeatures): Promise<Resolved> {
  await using root = await createRuntimeRoot({ providerFetch: listing([{ id: model }]) });
  const principal = await root.principalFor(root.ownerId);
  const local = providerId === VLLM_PROVIDER_ID;
  const credential = local ? null : await root.services.credentials.add({ principal, provider: providerId, key: RUNTIME_KEY });
  const created = await root.services.connection.create({
    principal,
    providerId,
    credentialId: credential?.id ?? null,
    baseUrl: local ? RUNTIME_ENDPOINT : null,
    model,
    ...(features === undefined
      ? {}
      : {
          declared: {
            kind: "generation",
            generation: THINKING_CONTINUER,
            routes: [{ route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features }],
          },
        }),
  });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: created.id,
  });
  return resolved;
}

function generationIn(capability: Capability | undefined): GenerationCapability {
  if (capability?.kind !== "generation") {
    throw new Error(`the route resolved as ${capability?.kind ?? "no capability"}`);
  }
  return capability.generation;
}

test("OpenRouter's chat route offers provider-side compression and no reasoning seed", async () => {
  const generation = await generationOf(OPENROUTER_PROVIDER_ID, PLAIN_MODEL);
  expect(generation.contextCompression).toBe(true);
  expect(statesKnob(generation, "providerContextCompression")).toBe(true);
  expect(generation.reasoning.seedable).toBeUndefined();
});

test("a route whose continue is a prefix flag carries a reasoning seed and offers no provider-side compression", async () => {
  const seeded = await resolvedOf(VLLM_PROVIDER_ID, PLAIN_MODEL, { prefill: "prefix-flag" });
  const generation = generationIn(seeded.capability);
  expect(generation.reasoning.seedable).toBe(true);
  expect(statesKnob(generation, "reasoningSeed")).toBe(true);
  expect(generation.contextCompression).toBeUndefined();
  // The control: the same server and model on its own continue spelling seeds nothing.
  expect(statesKnob(generationIn((await resolvedOf(VLLM_PROVIDER_ID, PLAIN_MODEL, {})).capability), "reasoningSeed")).toBe(false);
});

test("DeepSeek's plain chat route states no seed, and its offered /beta route, the prefix-flag continue, does", async () => {
  const resolved = await resolvedOf("deepseek", DEEPSEEK_MODEL);
  expect(generationIn(resolved.capability).reasoning.seedable).toBeUndefined();
  const beta = resolved.routes?.find((route) => route.route.path === DEEPSEEK_BETA_PATH);
  expect(beta?.features.prefill).toBe("prefix-flag");
  expect(statesKnob(generationIn(beta?.capability), "reasoningSeed")).toBe(true);
});

test("the parallel tool-call switch is stated only for a model the listing says calls tools in parallel", async () => {
  const serial = await generationOf(NANOGPT_PROVIDER_ID, PLAIN_MODEL, { capabilities: { ["tool_calling"]: true, ["parallel_tool_calls"]: false } });
  expect(serial.tools?.parallel).toBe(false);
  expect(statesKnob(serial, "parallelToolCalls")).toBe(false);
  const parallel = await generationOf(NANOGPT_PROVIDER_ID, PLAIN_MODEL, { capabilities: { ["tool_calling"]: true, ["parallel_tool_calls"]: true } });
  expect(parallel.tools?.parallel).toBe(true);
  expect(statesKnob(parallel, "parallelToolCalls")).toBe(true);
});

test("OpenRouter's list claims parallel tool calls only for a model that lists the switch", async () => {
  const serial = await generationOf(OPENROUTER_PROVIDER_ID, PLAIN_MODEL, { ["supported_parameters"]: ["tools"] });
  expect(serial.tools?.parallel).toBe(false);
  expect(statesKnob(serial, "parallelToolCalls")).toBe(false);
  const parallel = await generationOf(OPENROUTER_PROVIDER_ID, PLAIN_MODEL, { ["supported_parameters"]: ["tools", "parallel_tool_calls"] });
  expect(parallel.tools?.parallel).toBe(true);
  expect(statesKnob(parallel, "parallelToolCalls")).toBe(true);
});

test("a plain hosted route states neither route control", async () => {
  const generation = await generationOf(NANOGPT_PROVIDER_ID, PLAIN_MODEL);
  expect(statesKnob(generation, "providerContextCompression")).toBe(false);
  expect(statesKnob(generation, "reasoningSeed")).toBe(false);
});
