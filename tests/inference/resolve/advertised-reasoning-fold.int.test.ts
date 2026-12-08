// @subject packages/inference/src/capability/synthesize.ts
// OpenRouter's catalog states every reasoning model as an effort model and says only whether it takes a token budget.
// A curated budget-mode model on that route keeps its thinking budget control; a model with no curated mode keeps
// the catalog's effort picker.
import type { GenerationCapability } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { statesKnob } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const OPENROUTER = OPENROUTER_PROVIDER_ID;
// claude-sonnet-4.5 stays: the case is a model whose curated mode is a token budget, which no current Claude row carries.
const BUDGET_MODEL = "anthropic/claude-sonnet-4.5";
const PLAIN_MODEL = "vendor/plain-reasoner";

/** One catalog row advertising a reasoning object whose efforts and token-budget support the case chooses. */
function reasoningRow(id: string, supportsMaxTokens: boolean): Record<string, unknown> {
  return {
    id,
    architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
    ["supported_parameters"]: ["reasoning", "include_reasoning"],
    reasoning: { mandatory: false, ["supported_efforts"]: ["low", "medium", "high"], ["supports_max_tokens"]: supportsMaxTokens },
  };
}

function catalog(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    return Promise.resolve(Response.json({ object: "list", data: pathname.endsWith("/models") ? rows : [], models: [] }));
  };
}

async function generationOf(model: string, row: Record<string, unknown>): Promise<GenerationCapability> {
  await using root = await createRuntimeRoot({ providerFetch: catalog([row]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER, key: RUNTIME_KEY });
  const created = await root.services.connection.create({ principal, providerId: OPENROUTER, credentialId: credential.id, baseUrl: null, model });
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

test("a curated budget model keeps its thinking budget control on the OpenRouter route", async () => {
  const generation = await generationOf(BUDGET_MODEL, reasoningRow(BUDGET_MODEL, true));
  expect(generation.reasoning.mode).toBe("budget");
  expect(statesKnob(generation, "thinkingBudgetTokens")).toBe(true);
  expect(statesKnob(generation, "effort")).toBe(false);
});

test("a model with no curated mode keeps the catalog's effort picker, whatever it says about token budgets", async () => {
  const generation = await generationOf(PLAIN_MODEL, reasoningRow(PLAIN_MODEL, true));
  expect(generation.reasoning.mode).toBe("effort");
  expect(statesKnob(generation, "effort")).toBe(true);
  expect(statesKnob(generation, "thinkingBudgetTokens")).toBe(false);
});

test("Gemini 3 on OpenRouter keeps the effort picker even where the catalog says it takes a token budget", async () => {
  const model = "google/gemini-3-flash-preview";
  const generation = await generationOf(model, reasoningRow(model, true));
  expect(generation.reasoning.mode).toBe("effort");
  expect(statesKnob(generation, "effort")).toBe(true);
  // The thinking signature still rides back, as on the direct route.
  expect(generation.reasoning.replay).toBe("signed");
});

/** The reasoning mode each route of an OpenRouter connection to `model` folds, by api. */
async function routeModesOf(model: string, row: Record<string, unknown>): Promise<Record<string, string>> {
  await using root = await createRuntimeRoot({ providerFetch: catalog([row]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER, key: RUNTIME_KEY });
  const created = await root.services.connection.create({ principal, providerId: OPENROUTER, credentialId: credential.id, baseUrl: null, model });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: created.id,
  });
  const modes = (resolved.routes ?? []).flatMap((route): [string, string][] =>
    route.capability.kind === "generation" && route.api !== null ? [[route.api, route.capability.generation.reasoning.mode]] : [],
  );
  return Object.fromEntries(modes);
}

test("a curated adaptive model keeps adaptive thinking on every OpenRouter route, where the catalog calls every reasoning model an effort model", async () => {
  for (const model of ["anthropic/claude-opus-4.6", "anthropic/claude-sonnet-4.6"]) {
    const modes = await routeModesOf(model, reasoningRow(model, false));
    expect(Object.keys(modes), model).toContain("anthropic-messages");
    expect(new Set(Object.values(modes)), model).toEqual(new Set(["adaptive"]));
  }
});

test("o3-pro on OpenRouter offers the three levels its upstream takes, over a catalog row that lists none", async () => {
  const model = "openai/o3-pro";
  const generation = await generationOf(model, { ...reasoningRow(model, false), reasoning: { mandatory: true } });
  expect(generation.reasoning.effortLevels).toEqual(["low", "medium", "high"]);
});

test("a curated budget model keeps budget thinking on every OpenRouter route, where the catalog states no token budget", async () => {
  for (const model of ["anthropic/claude-haiku-4.5", "anthropic/claude-sonnet-4.5"]) {
    const modes = await routeModesOf(model, reasoningRow(model, false));
    expect(Object.keys(modes), model).toContain("anthropic-messages");
    expect(new Set(Object.values(modes)), model).toEqual(new Set(["budget"]));
  }
});
