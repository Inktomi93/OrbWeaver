// @subject packages/inference/src/capability/synthesize.ts
// OpenRouter's catalog states every reasoning model as an effort model and says only whether it takes a token budget.
// A curated budget-mode model on that route keeps its thinking budget control; a model with no curated mode keeps
// the catalog's effort picker.
import type { GenerationCapability } from "@orb/contracts/inference";
import { LITEROUTER_PROVIDER_ID, NANOGPT_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { statesKnob } from "@orb/contracts/preset";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, capabilityReadOf, openAiServer, recordRequest, resolvedFor, transcriptConnection } from "@orb/testkit/node/helpers";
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

async function generationOf(model: string, row: Record<string, unknown>, providerId: string = OPENROUTER): Promise<GenerationCapability> {
  await using root = await createRuntimeRoot({ providerFetch: catalog([row]) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: RUNTIME_KEY });
  const created = await root.services.connection.create({
    principal,
    providerId: providerIdSchema.parse(providerId),
    credentialId: credential.id,
    baseUrl: null,
    model,
  });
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
  for (const model of ["anthropic/claude-haiku-4.5", "anthropic/claude-sonnet-4.5", "anthropic/claude-opus-4.5"]) {
    const modes = await routeModesOf(model, reasoningRow(model, false));
    expect(Object.keys(modes), model).toContain("anthropic-messages");
    expect(new Set(Object.values(modes)), model).toEqual(new Set(["budget"]));
  }
});

type OpenRouterApi = "chat-completions" | "anthropic-messages";

/** The request one chat turn sent on an OpenRouter connection whose capability is loaded from a catalog row, so the
 *  catalog's own spelling of the model competes with the curated facts. `answer` is the one scripted route. */
async function sendOnRoute(model: string, api: OpenRouterApi, params: UserIntent, answer: (request: Request) => Promise<Response>): Promise<void> {
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      const { pathname } = new URL(request.url);
      return Response.json({ object: "list", data: pathname.endsWith("/models") ? [reasoningRow(model, false)] : [], models: [] });
    }
    return await answer(request);
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER, key: RUNTIME_KEY });
  const created = await root.services.connection.create({ principal, providerId: OPENROUTER, credentialId: credential.id, baseUrl: null, model, api });
  const { resolved } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: created.id,
  });
  await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(resolvedFor(resolved, "chat")),
    signal: new AbortController().signal,
    params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
  });
}

async function sentOnChat(model: string, params: UserIntent): Promise<RecordedRequest> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: "Done." }));
  await sendOnRoute(model, "chat-completions", params, (request) => server.execute(request));
  const [sent] = nonEmpty(recorded);
  return sent;
}

async function sentOnMessages(model: string, params: UserIntent): Promise<RecordedRequest> {
  const recorded: RecordedRequest[] = [];
  await sendOnRoute(model, "anthropic-messages", params, async (request) => {
    recorded.push(await recordRequest(request));
    return anthropicSse(anthropicTextReply(model));
  });
  const [sent] = nonEmpty(recorded);
  return sent;
}

// The probe answered 200 with thinking for a Messages `thinking.budget_tokens` and for a chat `reasoning.max_tokens`;
// the folded effort mode would have sent adaptive thinking, which the Claude 4.5 rows cite as a 400.
test.for(["anthropic/claude-haiku-4.5", "anthropic/claude-sonnet-4.5", "anthropic/claude-opus-4.5"])(
  "%s with a stated budget sends it as a token budget on OpenRouter, never as adaptive thinking",
  async (model) => {
    const chat = await sentOnChat(model, { thinkingBudgetTokens: 4096, maxOutputTokens: 16_000 });
    expect(chat.body["reasoning"]).toEqual({ ["max_tokens"]: 4096 });
    const messages = await sentOnMessages(model, { thinkingBudgetTokens: 4096, maxOutputTokens: 16_000 });
    expect(messages.body["thinking"]).toEqual({ type: "enabled", ["budget_tokens"]: 4096 });
  },
);

test("a stated effort on Haiku 4.5 reaches OpenRouter in a form the probe answered 200 to", async () => {
  const chat = await sentOnChat("anthropic/claude-haiku-4.5", { effort: "medium" });
  expect(chat.body["reasoning"]).toEqual({ ["max_tokens"]: expect.any(Number) });
  const messages = await sentOnMessages("anthropic/claude-haiku-4.5", { effort: "medium" });
  expect(messages.body["thinking"]).toEqual({ type: "enabled", ["budget_tokens"]: expect.any(Number) });
  expect(messages.body).not.toHaveProperty("output_config");
});

// NanoGPT's and LiteRouter's lists say only that a model reasons, which is no statement of its mode: a Claude row keeps
// its curated adaptive or budget thinking there as it does on OpenRouter. Each list spells "reasons" its own way.
const REASONING_ROWS = {
  [NANOGPT_PROVIDER_ID]: { capabilities: { reasoning: true } },
  [LITEROUTER_PROVIDER_ID]: {
    type: "chat",
    ["display_name"]: "Claude",
    capabilities: { reasoning: true },
    ["capability_details"]: { reasoning: { status: "supported" } },
  },
} as const;

test.for([NANOGPT_PROVIDER_ID, LITEROUTER_PROVIDER_ID] as const)(
  "%s's reasoning flag does not unseat a Claude model's curated thinking mode",
  async (providerId) => {
    const modes: Record<string, string> = {};
    for (const model of ["anthropic/claude-sonnet-4.6", "anthropic/claude-sonnet-4.5"]) {
      modes[model] = (await generationOf(model, { id: model, ...REASONING_ROWS[providerId] }, providerId)).reasoning.mode;
    }
    expect(modes).toEqual({ ["anthropic/claude-sonnet-4.6"]: "adaptive", ["anthropic/claude-sonnet-4.5"]: "budget" });
  },
);
