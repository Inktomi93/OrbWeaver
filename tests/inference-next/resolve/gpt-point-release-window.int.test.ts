// @subject packages/inference/src/capability/sources/curated/openai.ts
// One GPT-6 generation carries its point releases: gpt-6.2-sol (and gpt-6.2-astra) inherit the 6 family's stated
// total window, its Chat Completions tool restriction and its explicit prompt-cache rows instead of falling to the
// 8,192-token family floor or paying full price on every repeated prefix. The vendor states only the pair (total
// context and max output), so the window row marks the input cap derived from it. OpenRouter's catalog states its
// own 1,050,000-token window for the slug, and the advertised tier wins there.
import type { GenerationCapability } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const OPENROUTER = "openrouter";
const SOL = "openai/gpt-6.2-sol";

/** The router's model list answers `rows` on its chat list and nothing on any side list. */
function catalog(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    return Promise.resolve(Response.json({ object: "list", data: pathname.endsWith("/models") ? rows : [], models: [] }));
  };
}

/** Resolve one direct OpenAI row by id, offline; the declaration states the kind so no list is dialed. */
async function directGeneration(root: Awaited<ReturnType<typeof createRuntimeRoot>>, model: string): Promise<GenerationCapability> {
  const principal = await root.principalFor(root.ownerId);
  const created = await root.services.connection.create({
    principal,
    providerId: "openai",
    credentialId: null,
    baseUrl: null,
    model,
    declared: { kind: "generation", features: { detectServer: false } },
  });
  const { capability } = await root.services.connection.capabilities({ principal, connectionId: created.id, signal: new AbortController().signal });
  if (capability.kind !== "generation") {
    throw new Error(`${model} resolved as ${capability.kind}`);
  }
  return capability.generation;
}

test("a GPT-6 point release resolves the generation's stated window and tool restriction, not the floor", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.reject(new Error("the capability read must not reach the network")) });
  const generation = await directGeneration(root, "gpt-6.2-sol");

  expect(generation.context.window).toBe(1_050_000);
  expect(generation.context.windowEstimated).toBeUndefined();
  expect(generation.context.maxInputTokens).toBe(922_000);
  expect(generation.context.inputDerived).toBe(true);
  expect(generation.output.maxTokens).toEqual({ min: 1, max: 128_000 });
  expect(generation.output.maxTokensEstimated).toBeUndefined();
  expect(generation.tools).toBeUndefined();
  expect(generation.reasoning).toMatchObject({
    mode: "effort",
    mandatory: true,
    effortLevels: ["low", "medium", "high", "xhigh", "max"],
  });
  expect(generation.sampling).toEqual({});
  expect(generation.output.structured).toEqual(["schema"]);
});

test("a dated snapshot of the point release keeps the same generation facts", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.reject(new Error("the capability read must not reach the network")) });
  const generation = await directGeneration(root, "gpt-6.2-sol-2026-11-17");

  expect(generation.context.window).toBe(1_050_000);
  expect(generation.context.windowEstimated).toBeUndefined();
  expect(generation.context).toMatchObject({ maxInputTokens: 922_000, inputDerived: true });
  expect(generation.tools).toBeUndefined();
});

test("a GPT-6.2 point release resolves the generation's explicit prompt-cache markers", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.reject(new Error("the capability read must not reach the network")) });
  for (const model of ["gpt-6.2-sol", "gpt-6.2-astra"]) {
    const generation = await directGeneration(root, model);
    expect(generation.turns).toMatchObject({
      promptCacheKey: true,
      explicitPromptCache: true,
      promptCacheFormat: "openai-breakpoint",
      cacheMinTokens: 1024,
      cacheRetentionSeconds: 1800,
      promptCacheDefaultEnabled: false,
      providerImplicitPromptCache: true,
      disablesImplicitPromptCache: true,
      cacheRetentionRefresh: true,
    });
  }
});

test("the OpenRouter catalog's stated window wins over the curated one for the same slug", async () => {
  const row = {
    id: SOL,
    architecture: { ["input_modalities"]: ["text", "image"], ["output_modalities"]: ["text"] },
    ["context_length"]: 1_050_000,
    ["top_provider"]: { ["max_completion_tokens"]: 128_000 },
    ["supported_parameters"]: ["tools", "structured_outputs", "reasoning"],
    reasoning: { mandatory: true, ["default_enabled"]: true, ["supported_efforts"]: ["low", "medium", "high", "xhigh", "max"], ["default_effort"]: "medium" },
  };
  await using root = await createRuntimeRoot({ providerFetch: catalog([row]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER, key: RUNTIME_KEY });
  const created = await root.services.connection.create({ principal, providerId: OPENROUTER, credentialId: credential.id, baseUrl: null, model: SOL });
  const { capability } = await root.services.connection.capabilities({ principal, connectionId: created.id, signal: new AbortController().signal });
  if (capability.kind !== "generation") {
    throw new Error(`${SOL} resolved as ${capability.kind}`);
  }

  expect(capability.generation.context).toMatchObject({ window: 1_050_000, maxInputTokens: 922_000, inputDerived: true });
  expect(capability.generation.context.windowEstimated).toBeUndefined();
  expect(capability.generation.output.maxTokens).toEqual({ min: 1, max: 128_000 });
  expect(capability.generation.tools).toEqual({ parallel: true });
  expect(capability.generation.reasoning).toMatchObject({
    mode: "effort",
    mandatory: true,
    effortLevels: ["low", "medium", "high", "xhigh", "max"],
  });
});

test("the widened generation pattern stops at the documented point releases", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.reject(new Error("the capability read must not reach the network")) });
  for (const model of ["gpt-6.3-sol", "gpt-6"]) {
    const generation = await directGeneration(root, model);
    expect(generation.context.window).toBe(8192);
    expect(generation.context.windowEstimated).toBe(true);
  }
});
