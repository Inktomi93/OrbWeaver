// @subject packages/inference/src/capability/sources/curated/openai.ts
// One GPT-6 generation carries its point releases: gpt-6.2-sol (and gpt-6.2-astra) inherit the 6 family's stated
// total window, its Chat Completions tool restriction and its explicit prompt-cache rows instead of falling to the
// 8,192-token family floor or paying full price on every repeated prefix. The vendor states only the pair (total
// context and max output), so the window row derives the input cap from it, as its own `input-limit` attempt.
// OpenRouter's catalog states its own 1,050,000-token window for the slug, and the advertised tier wins there.
import type { GenerationLeaves, GenerationRead } from "@orb/contracts/inference";
import {
  contextLimitSource,
  leafAt,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  outputLimitSource,
  requireGenerationRead,
  winnerOf,
} from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const OPENROUTER = OPENROUTER_PROVIDER_ID;
const SOL = "openai/gpt-6.2-sol";

/** The router's model list answers `rows` on its chat list and nothing on any side list. */
function catalog(rows: readonly Record<string, unknown>[]): typeof fetch {
  return (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    return Promise.resolve(Response.json({ object: "list", data: pathname.endsWith("/models") ? rows : [], models: [] }));
  };
}

/** The source the input cap's winning attempt names. */
function inputCapSource(leaves: GenerationLeaves): string | undefined {
  return winnerOf(leafAt(leaves, ["context", "maxInputTokens"]))?.source;
}

/** Resolve one direct OpenAI row by id, offline; the declaration states the kind so no list is dialed. */
async function directRead(
  root: Awaited<ReturnType<typeof createRuntimeRoot>>,
  model: string,
  api: "chat-completions" | "responses" = "chat-completions",
): Promise<GenerationRead> {
  const principal = await root.principalFor(root.ownerId);
  const created = await root.services.connection.create({
    principal,
    providerId: OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: null,
    model,
    api,
    declared: { kind: "generation", server: { detectServer: false } },
  });
  return requireGenerationRead(
    capabilityReadOf(await root.services.connection.capabilities({ reach: "full", principal, connectionId: created.id, signal: new AbortController().signal })),
  );
}

test("a GPT-6 point release resolves the generation's stated window and tool restriction, not the floor", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.reject(new Error("the capability read must not reach the network")) });
  const read = await directRead(root, "gpt-6.2-sol");
  const { generation } = read;

  expect(generation.context.window).toBe(1_050_000);
  expect(contextLimitSource(read)).toBe("reported");
  expect(generation.context.maxInputTokens).toBe(922_000);
  expect(inputCapSource(read.leaves)).toBe("input-limit");
  expect(generation.output.maxTokens).toEqual({ min: 1, max: 128_000 });
  expect(outputLimitSource(read.leaves)).toBe("reported");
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
  const read = await directRead(root, "gpt-6.2-sol-2026-11-17");

  expect(read.generation.context.window).toBe(1_050_000);
  expect(contextLimitSource(read)).toBe("reported");
  expect(read.generation.context.maxInputTokens).toBe(922_000);
  expect(inputCapSource(read.leaves)).toBe("input-limit");
  expect(read.generation.tools).toBeUndefined();
});

test("a GPT-6.2 point release resolves the generation's explicit prompt-cache markers", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.reject(new Error("the capability read must not reach the network")) });
  for (const model of ["gpt-6.2-sol", "gpt-6.2-astra"]) {
    const { generation } = await directRead(root, model);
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

test("gpt-6.1-terra resolves its reasoning, window, input and cache cells, and its tools only with effort off on Chat", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.reject(new Error("the capability read must not reach the network")) });
  const chat = await directRead(root, "gpt-6.1-terra");
  const { generation } = chat;

  expect(generation.context.window).toBe(1_050_000);
  expect(contextLimitSource(chat)).toBe("reported");
  expect(generation.context.maxInputTokens).toBe(922_000);
  expect(inputCapSource(chat.leaves)).toBe("input-limit");
  expect(generation.output.maxTokens).toEqual({ min: 1, max: 128_000 });
  expect(generation.input).toEqual(["text", "image", "file"]);
  // `none` is the off switch, not a level, and the model is not mandatory: effort `none` is a request it takes.
  expect(generation.reasoning).toMatchObject({ mode: "effort", enabled: true, effortLevels: ["low", "medium", "high", "xhigh", "max"] });
  expect(generation.reasoning.mandatory).not.toBe(true);
  expect(generation.turns).toMatchObject({
    promptCacheKey: true,
    explicitPromptCache: true,
    promptCacheFormat: "openai-breakpoint",
    cacheMinTokens: 1024,
    cacheRetentionSeconds: 1800,
    disablesImplicitPromptCache: true,
  });
  // Chat refuses a tool turn at any effort but none; Responses carries tools beside the reasoning.
  expect(generation.tools).toEqual({ parallel: true, requiresReasoningOff: true });
  const responses = await directRead(root, "gpt-6.1-terra", "responses");
  expect(responses.generation.tools).toEqual({ parallel: true });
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
  const read = requireGenerationRead(
    capabilityReadOf(await root.services.connection.capabilities({ reach: "full", principal, connectionId: created.id, signal: new AbortController().signal })),
  );

  expect(read.generation.context).toMatchObject({ window: 1_050_000, maxInputTokens: 922_000 });
  expect(winnerOf(leafAt(read.leaves, ["context", "window"]))).toMatchObject({ source: "advertised", outcome: "stated" });
  expect(inputCapSource(read.leaves)).toBe("input-limit");
  expect(read.generation.output.maxTokens).toEqual({ min: 1, max: 128_000 });
  // The list names `tools` but not `parallel_tool_calls`, so parallel calls are not claimed.
  expect(read.generation.tools).toEqual({ parallel: false });
  expect(read.generation.reasoning).toMatchObject({
    mode: "effort",
    mandatory: true,
    effortLevels: ["low", "medium", "high", "xhigh", "max"],
  });
});

test("the widened generation pattern stops at the documented point releases", async () => {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.reject(new Error("the capability read must not reach the network")) });
  for (const model of ["gpt-6.3-sol", "gpt-6"]) {
    const read = await directRead(root, model);
    expect(read.generation.context.window).toBe(8192);
    expect(contextLimitSource(read)).toBe("guessed");
  }
  // Control: a documented point release on the same root, read the same way, takes the widened window.
  const documented = await directRead(root, "gpt-6.2-sol");
  expect(documented.generation.context.window).toBe(1_050_000);
  expect(contextLimitSource(documented)).toBe("reported");
});
