// @subject packages/inference/src/capability/sources/curated/openai.ts
// The OpenAI model matrix cells (`docs/law/model-matrix-openai.md`) as the real resolve reads them for a direct OpenAI
// connection. Each case names the matrix line it closes and holds a control that the cell is specific to the ids named.
import type { Capability, GenerationCapability } from "@orb/contracts/inference";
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
  return generation((await wireConnection(root, { task: "chat", providerId: "openai", model })).capability);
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
