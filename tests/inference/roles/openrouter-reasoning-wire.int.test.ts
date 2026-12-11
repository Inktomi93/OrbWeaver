// @subject packages/inference/src/backends/openai-compat/reasoning.ts

import type { EffortLevel } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatHistoryMessage, ChatResult } from "@orb/inference";
import { reasoningPart, textPart } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, generationCapability, wireConnection } from "./runtime.fixtures.ts";

const ITEM = { systemPrompt: "Summarize.", userPrompt: "A long scene." } as const;

test("an OpenRouter side-generation spells an explicit off as effort none on the wire", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const capability = generationCapability({ reasoning: { mode: "budget", enabled: true, effortLevels: ["high"] } });
  await root.app.runtime.executor.summarize({
    signal: new AbortController().signal,
    connection: await wireConnection(root, { task: "summarize", providerId: OPENROUTER_PROVIDER_ID, model: "vendor/budget-model", capability }),
    inputs: [ITEM],
    effort: "none",
    maxTokens: 128,
  });
  expect(recorded[0]?.body["reasoning"]).toEqual({ effort: "none" });
});

test("an OpenRouter side-generation on an adaptive model sends the chosen effort verbatim", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const capability = generationCapability({ reasoning: { mode: "adaptive", enabled: true, effortLevels: ["high"] } });
  await root.app.runtime.executor.summarize({
    signal: new AbortController().signal,
    connection: await wireConnection(root, { task: "summarize", providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-sonnet-5.5", capability }),
    inputs: [ITEM],
    effort: "high",
    maxTokens: 128,
  });
  expect(recorded[0]?.body["reasoning"]).toEqual({ effort: "high" });
});

test("an OpenRouter adaptive row's max effort reaches the wire although the provider's own types forbid it", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const capability = generationCapability({ reasoning: { mode: "adaptive", enabled: true, effortLevels: ["high", "max"] } });
  await root.app.runtime.executor.summarize({
    signal: new AbortController().signal,
    connection: await wireConnection(root, { task: "summarize", providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-sonnet-5.5", capability }),
    inputs: [ITEM],
    effort: "max",
    maxTokens: 128,
  });
  // `max` has no member in the installed provider's typed effort union; it survives because the block is spread
  // into the body verbatim. If this ever reads `xhigh`, the provider started validating — see reasoning.ts.
  expect(recorded[0]?.body["reasoning"]).toEqual({ effort: "max" });
});

// §8.8's `carryReasoning: "conversation"` replay. The OR provider re-validates the `reasoning_details` list it
// emitted and DROPS an entry whose signature is missing, so the round-trip is the contract: the exact bytes a
// prior turn recorded under `meta.openrouter.reasoningDetails` must reach the next request body. Asserted at
// the wire, not on the prompt function, so a part that never gets an option is caught here.
const SIGNED_REASONING_DETAIL = {
  type: "reasoning.text",
  text: "Weighing it.",
  signature: "sig-fixture",
  format: "anthropic-claude-v1",
} as const;
const USER_LINE = { role: "user" as const, content: [{ type: "text" as const, text: "Hello." }] };
const CONTINUE_LINE = { role: "user" as const, content: [{ type: "text" as const, text: "Continue." }] };
const REASONED_ASSISTANT: ChatHistoryMessage = {
  role: "assistant",
  content: [
    textPart("Done."),
    reasoningPart({ type: "reasoning", text: "Weighing it.", meta: { openrouter: { reasoningDetails: [SIGNED_REASONING_DETAIL] } } }),
  ],
};

test("a replayed assistant reasoning part carries its OpenRouter reasoning_details back to the wire verbatim", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: OPENROUTER_PROVIDER_ID,
    model: "anthropic/claude-sonnet-5.5",
    api: "chat-completions",
    capability: generationCapability({ reasoning: { mode: "adaptive", enabled: true, effortLevels: ["high"] } }),
  });
  await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE, REASONED_ASSISTANT, CONTINUE_LINE],
  });
  const messages = z.array(z.record(z.string(), z.unknown())).parse(recorded[0]?.body["messages"]);
  const assistant = messages.find((message) => message["role"] === "assistant");
  // The provider's own spelling of a replayed thinking turn: the text part as `content`, the thinking as
  // `reasoning`, and the recorded list byte-for-byte as `reasoning_details`.
  expect(assistant).toEqual({
    role: "assistant",
    content: "Done.",
    reasoning: "Weighing it.",
    ["reasoning_details"]: [SIGNED_REASONING_DETAIL],
  });
});

interface OpenRouterTurn {
  readonly model: string;
  readonly params: UserIntent;
}

/** One OpenRouter chat-completions turn on the model's own shipped facts: the reasoning block it sent, and the turn. */
async function openRouterTurn(request: OpenRouterTurn): Promise<{ readonly reasoning: unknown; readonly turn: ChatResult }> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: "Done." }));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: request.model, api: "chat-completions" });
  const turn = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params: request.params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
  });
  return { reasoning: recorded[0]?.body["reasoning"], turn };
}

test.for(["google/gemini-2.5-flash", "google/gemini-2.5-flash-lite"])(
  "%s on OpenRouter caps a stated budget at 24576, the most Google's upstream accepts",
  async (model) => {
    const { reasoning } = await openRouterTurn({ model, params: { thinkingBudgetTokens: 40_000, maxOutputTokens: 100_000 } });
    expect(reasoning).toEqual({ ["max_tokens"]: 24_576 });
  },
);

test.for(["anthropic/claude-haiku-4.5", "anthropic/claude-opus-4.5"])(
  "%s on OpenRouter chat keeps its thinking budget and sends it as reasoning.max_tokens",
  async (model) => {
    const { reasoning } = await openRouterTurn({ model, params: { thinkingBudgetTokens: 4096, maxOutputTokens: 16_000 } });
    expect(reasoning).toEqual({ ["max_tokens"]: 4096 });
  },
);

// o3-pro's upstream answers xhigh with a 400, and OpenRouter's own list states no levels: the row's levels hold the ask.
const OPENAI_PRO_LEVELS = [
  { model: "openai/o3-pro", accepted: ["low", "medium", "high"], clampedFrom: "xhigh", clampedTo: "high" },
  { model: "openai/gpt-5.1-codex", accepted: ["low", "medium", "high"], clampedFrom: "xhigh", clampedTo: "high" },
  { model: "openai/gpt-5.1-codex-mini", accepted: ["low", "medium", "high"], clampedFrom: "xhigh", clampedTo: "high" },
  { model: "openai/gpt-5.1-codex-max", accepted: ["low", "medium", "high", "xhigh"], clampedFrom: "max", clampedTo: "xhigh" },
  { model: "openai/gpt-5.2-codex", accepted: ["low", "medium", "high", "xhigh"], clampedFrom: "max", clampedTo: "xhigh" },
] as const;

test.for(OPENAI_PRO_LEVELS)("$model on OpenRouter sends each accepted level as asked and clamps $clampedFrom to $clampedTo with a warning", async (row) => {
  const clamps = (turn: ChatResult): readonly (string | undefined)[] =>
    turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.effortClamped ? [event.appliedEffort] : []));
  for (const effort of row.accepted) {
    const asked = await openRouterTurn({ model: row.model, params: { effort } });
    expect({ sent: asked.reasoning, warned: clamps(asked.turn) }, effort).toEqual({ sent: { effort }, warned: [] });
  }
  const over = await openRouterTurn({ model: row.model, params: { effort: row.clampedFrom } });
  expect({ sent: over.reasoning, warned: clamps(over.turn) }).toEqual({ sent: { effort: row.clampedTo }, warned: [row.clampedTo] });
});

// Google's thinking page lists minimal to high for these ids; a route that lists no levels gets the row's levels, so a
// stated medium or minimal must not drop as outside a low-and-high set.
test.for(["google/gemini-3.6-flash", "google/gemini-3.5-flash-lite", "google/gemini-3.1-flash-lite", "google/gemini-3-flash-preview"])(
  "%s on OpenRouter takes minimal and medium as asked",
  async (model) => {
    for (const effort of ["minimal", "medium"] as const) {
      const { reasoning, turn } = await openRouterTurn({ model, params: { effort } });
      expect({ sent: reasoning, dropped: turn.events.filter((event) => event.kind === "warning").map((event) => event.code) }, effort).toEqual({
        sent: { effort },
        dropped: [],
      });
    }
  },
);

const CLAUDE_46 = ["anthropic/claude-opus-4.6", "anthropic/claude-sonnet-4.6"] as const;
const CLAUDE_46_LEVELS = ["low", "medium", "high", "max"] as const satisfies readonly EffortLevel[];

test.for(CLAUDE_46.flatMap((model) => CLAUDE_46_LEVELS.map((effort) => ({ model, effort }))))(
  "$model at effort $effort reaches OpenRouter chat as that level, max included",
  async ({ model, effort }) => {
    const { reasoning, turn } = await openRouterTurn({ model, params: { effort } });
    expect(reasoning).toEqual({ effort });
    expect(turn.appliedEffort).toBe(effort);
  },
);
