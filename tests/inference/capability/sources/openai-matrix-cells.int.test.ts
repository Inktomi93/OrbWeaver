// @subject packages/inference/src/capability/sources/curated/openai.ts
// The OpenAI model matrix cells (`docs/law/model-matrix-openai.md`) as the real resolve reads them for a direct OpenAI
// connection. Each case names the matrix line it closes and holds a control that the cell is specific to the ids named.
// Model ids: each case names the matrix row it reads, so earlier-generation and shut-down ids stay beside the current ones; moving a case to the newest id would read a different row.
import type { Capability, ChatApi, GenerationCapability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const OFFLINE = { providerFetch: (): Promise<Response> => Promise.reject(new Error("the capability read must not reach the network")) };

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

async function factsOf(root: ServerTestHarness, model: string): Promise<GenerationCapability> {
  return generation((await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model })).capability);
}

/** The facts each route the direct connection offers states for `model`, by api. */
async function routeFactsOf(root: ServerTestHarness, model: string): Promise<Partial<Record<ChatApi, GenerationCapability>>> {
  const resolved = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model });
  return Object.fromEntries((resolved.routes ?? []).flatMap((route) => [[route.api, generation(route.capability)]]));
}

/** Each model's facts in turn: a connection's wiring adds a credential, so two cannot wire at once. */
async function factsOfEach(root: ServerTestHarness, models: readonly string[]): Promise<GenerationCapability[]> {
  const facts: GenerationCapability[] = [];
  for (const model of models) {
    facts.push(await factsOf(root, model));
  }
  return facts;
}

test("every OpenAI chat model states the vendor's 128-tool ceiling", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const ceilings = (await factsOfEach(root, ["gpt-6-luna", "gpt-5.4-nano", "gpt-6.2-sol", "chat-latest"])).map((facts) => facts.maxToolDefinitions);
  expect(ceilings).toEqual([128, 128, 128, 128]);
});

test("the pro ids state their own efforts and limits", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const pro55 = await factsOf(root, "gpt-5.5-pro");
  const pro5 = await factsOf(root, "gpt-5-pro");
  expect({
    levels: pro55.reasoning.effortLevels,
    mandatory: pro55.reasoning.mandatory,
    window: pro55.context.window,
    output: pro55.output.maxTokens.max,
  }).toEqual({
    levels: ["medium", "high", "xhigh"],
    mandatory: true,
    window: 1_050_000,
    output: 128_000,
  });
  expect({ levels: pro5.reasoning.effortLevels, window: pro5.context.window, output: pro5.output.maxTokens.max }).toEqual({
    levels: ["high"],
    window: 400_000,
    output: 272_000,
  });
});

test("a healthcare id reads its base model's efforts and window", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const healthcare = await factsOf(root, "gpt-6.2-sol-healthcare");
  const base = await factsOf(root, "gpt-6.2-sol");
  expect({ levels: healthcare.reasoning.effortLevels, mandatory: healthcare.reasoning.mandatory, window: healthcare.context.window }).toEqual({
    levels: base.reasoning.effortLevels,
    mandatory: true,
    window: 1_050_000,
  });
  expect(healthcare.reasoning.effortLevels).toContain("max");
});

test("the measured turn order reaches GPT-6.2, GPT-6.1 Terra and chat-latest, and not an unmeasured preview", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const measured = (await factsOfEach(root, ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-terra", "chat-latest"])).map(
    (facts) => present(facts.turns).midConversationSystem,
  );
  expect(measured).toEqual([true, true, true, true]);
  expect(present((await factsOf(root, "gpt-6.2-sol-preview")).turns).midConversationSystem).not.toBe(true);
});

test("the ids that take samplers only at effort none state them as off-only", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const offOnly = (await factsOfEach(root, ["gpt-5.4", "gpt-5.4-nano", "gpt-5.6-sol", "gpt-6.1-terra"])).map((facts) => facts.reasoning.offOnlySamplers);
  expect(offOnly).toEqual(Array.from({ length: 4 }, () => ["temperature", "topP"]));
  // The control: GPT-5 refuses them at every effort, so it states neither.
  expect((await factsOf(root, "gpt-5")).reasoning.offOnlySamplers).toBeUndefined();
});

test("GPT-6 Luna takes a seed beside its off-only pair", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const luna = await factsOf(root, "gpt-6-luna");
  expect({ seed: luna.sampling.seed, temperature: luna.sampling.temperature }).toEqual({ seed: true, temperature: { min: 0, max: 2 } });
  expect((await factsOf(root, "gpt-6.1-terra")).sampling.seed).toBeUndefined();
});

test("GPT-5.4 mini and nano and chat-latest cache implicitly", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const implicit = (await factsOfEach(root, ["gpt-5.4-mini", "gpt-5.4-nano", "chat-latest"])).map((facts) => present(facts.turns).providerImplicitPromptCache);
  expect(implicit).toEqual([true, true, true]);
});

test("each direct id states its documented window and output ceiling", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const models = ["gpt-4.1", "gpt-4o", "o3", "o4-mini", "gpt-5", "gpt-5.5"] as const;
  const limits = (await factsOfEach(root, models)).map((facts) => [facts.context.window, facts.output.maxTokens.max]);
  expect(Object.fromEntries(models.map((model, at) => [model, limits[at]]))).toEqual({
    ["gpt-4.1"]: [1_047_576, 32_768],
    ["gpt-4o"]: [128_000, 16_384],
    o3: [200_000, 100_000],
    ["o4-mini"]: [200_000, 100_000],
    ["gpt-5"]: [400_000, 128_000],
    ["gpt-5.5"]: [1_050_000, 128_000],
  });
});

test("each reasoning id states its own effort set, and GPT-4o reasons not at all", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const models = ["gpt-5", "gpt-5.1", "gpt-5.2", "gpt-5.6-sol", "o3", "o3-mini"] as const;
  const levels = (await factsOfEach(root, models)).map((facts) => facts.reasoning.effortLevels);
  expect(Object.fromEntries(models.map((model, at) => [model, levels[at]]))).toEqual({
    ["gpt-5"]: ["minimal", "low", "medium", "high"],
    ["gpt-5.1"]: ["low", "medium", "high"],
    ["gpt-5.2"]: ["low", "medium", "high", "xhigh"],
    ["gpt-5.6-sol"]: ["low", "medium", "high", "xhigh", "max"],
    o3: ["low", "medium", "high"],
    ["o3-mini"]: ["low", "medium", "high"],
  });
  expect((await factsOf(root, "gpt-4o")).reasoning.enabled).toBe(false);
});

test("o3-pro and the codex ids state the efforts they accept, so none reaches the wire as a level the model refuses", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const models = ["o3-pro", "gpt-5.1-codex", "gpt-5.1-codex-mini", "gpt-5.1-codex-max", "gpt-5.2-codex"] as const;
  const reasoning = (await factsOfEach(root, models)).map((facts) => facts.reasoning);
  expect(Object.fromEntries(models.map((model, at) => [model, reasoning[at]]))).toMatchObject({
    ["o3-pro"]: { mode: "effort", mandatory: true, effortLevels: ["low", "medium", "high"] },
    ["gpt-5.1-codex"]: { mode: "effort", mandatory: true, effortLevels: ["low", "medium", "high"], defaultEffort: "medium" },
    ["gpt-5.1-codex-mini"]: { mode: "effort", mandatory: true, effortLevels: ["low", "medium", "high"], defaultEffort: "medium" },
    ["gpt-5.1-codex-max"]: { mode: "effort", mandatory: true, effortLevels: ["low", "medium", "high", "xhigh"], defaultEffort: "medium" },
    ["gpt-5.2-codex"]: { mode: "effort", mandatory: true, effortLevels: ["low", "medium", "high", "xhigh"], defaultEffort: "medium" },
  });
  // OpenRouter lists o3-pro as mandatory with no level list, so the row is what keeps xhigh off its wire there too.
  const routed = generation((await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "openai/o3-pro" })).capability);
  expect(routed.reasoning.effortLevels).toEqual(["low", "medium", "high"]);
});

// With no catalog read, the curated family row alone states an o-series id's tools and structured output, so a cold
// OpenRouter list must not leave one generation of the family without them.
test("every o-series id on an OpenRouter route with a cold catalog is a generation model with tools and structured output", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const models = ["openai/o3", "openai/o3-mini", "openai/o4-mini"] as const;
  const cells: Record<string, unknown> = {};
  for (const model of models) {
    const capability = (await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model })).capability;
    cells[model] = {
      kind: capability.kind,
      ...(capability.kind === "generation" ? { tools: capability.generation.tools, structured: capability.generation.output.structured } : {}),
    };
  }
  const cell = { kind: "generation", tools: { parallel: true }, structured: ["schema"] };
  expect(cells).toMatchObject({ ["openai/o3"]: cell, ["openai/o3-mini"]: cell, ["openai/o4-mini"]: cell });
});

test("gpt-oss on a Custom endpoint offers low, medium and high effort", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const oss = generation((await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: "openai/gpt-oss-120b" })).capability);
  expect({ mode: oss.reasoning.mode, levels: oss.reasoning.effortLevels }).toEqual({ mode: "effort", levels: ["low", "medium", "high"] });
});

test("the prompt-cache retention each id takes: 24 hours beside in-memory on GPT-4.1 and GPT-5, only 24 hours on GPT-5.5", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const models = ["gpt-4.1", "gpt-4o", "gpt-5", "gpt-5-mini", "gpt-5.5"] as const;
  const cells = (await factsOfEach(root, models)).map((facts) => [present(facts.turns).promptCacheKey, present(facts.turns).promptCacheRetentions]);
  expect(Object.fromEntries(models.map((model, at) => [model, cells[at]]))).toEqual({
    ["gpt-4.1"]: [true, ["in_memory", "24h"]],
    ["gpt-4o"]: [true, ["in_memory"]],
    ["gpt-5"]: [true, ["in_memory", "24h"]],
    ["gpt-5-mini"]: [true, ["in_memory"]],
    ["gpt-5.5"]: [true, ["24h"]],
  });
});

test("an image detail rides chat completions on GPT-4.1 and GPT-5.5 only, and verbosity belongs to GPT-5 and later", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  for (const model of ["gpt-4.1", "gpt-5.5"]) {
    const routes = await routeFactsOf(root, model);
    expect([routes["chat-completions"]?.image?.detail, routes.responses?.image?.detail], model).toEqual([true, undefined]);
  }
  expect((await factsOf(root, "gpt-4o")).image?.detail).toBeUndefined();
  const verbosity = (await factsOfEach(root, ["gpt-5", "gpt-6-luna", "gpt-4.1", "o3"])).map((facts) => facts.verbosity);
  expect(verbosity).toEqual([["low", "medium", "high"], ["low", "medium", "high"], undefined, undefined]);
});

test("gpt-image edits and returns images", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const image = await factsOf(root, "gpt-image-1");
  expect({ edit: image.image?.edit, output: image.output.modalities }).toEqual({ edit: true, output: ["image"] });
});

test("token logprobs: 20 deep on GPT-4o, and on GPT-5.1 only at effort none, 5 deep on chat completions and 20 on Responses", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const gpt4o = await routeFactsOf(root, "gpt-4o");
  expect([gpt4o["chat-completions"]?.logprobs, gpt4o.responses?.logprobs]).toEqual([{ maxDepth: 20 }, { maxDepth: 20 }]);
  const gpt51 = await routeFactsOf(root, "gpt-5.1");
  expect([gpt51["chat-completions"]?.logprobs, gpt51.responses?.logprobs]).toEqual([
    { maxDepth: 5, offOnly: true },
    { maxDepth: 20, offOnly: true },
  ]);
  // The control: o3 returns none on either route.
  expect((await factsOf(root, "o3")).logprobs).toBeUndefined();
});
