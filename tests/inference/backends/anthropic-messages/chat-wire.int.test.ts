// The direct Anthropic wire's chat turn, read at the provider edge: the bytes a turn sends (thinking spelling,
// carried reasoning, tool choice, cue rows, cache markers) and what its reply records (reasoning provenance,
// refusal, rate limit, dropped-thinking alarm). The prefix-bound carry is the wire half of the append-only
// history ruling.
// @subject packages/inference/src/backends/anthropic-messages/chat.ts
// Model ids: the Claude 4.x and Opus 5, Sonnet 5 and Fable 5.1 ids that stay are the subject of their case (budget thinking, prefill, the 4.6 sampler line, the generation before a point release's wire change); every other case runs the current Opus, Sonnet or Fable.

import { PLAIN_TEXT_MIME } from "@orb/contracts/assets";
import { toolCallIdSchema } from "@orb/contracts/chat";
import type { Capability, EffortLevel, PromptCacheSettings, ProviderDef, RouteBodyTransport } from "@orb/contracts/inference";
import { PROMPT_CACHE_LONG_TTL, SHIPPED_PROMPT_CACHE, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { ResponseCacheControl } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ExtractionRefs } from "@orb/contracts/rpg";
import { buildToolRoundWireTools, rpgGameConfigSchema, withStateToolExamples } from "@orb/contracts/rpg";
import type { ChatHistoryMessage, ChatRequest, ChatResult, ChatTool, SentIntent } from "@orb/inference";
import { mediaPart, ProviderError, providerItemPart, reasoningPart, toolCallPart } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import type { UserId } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import { projectJsonSchema, toolInputOf } from "@orb/kit/json-schema";
import type { MessageRole } from "@orb/kit/message-role";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { AnthropicStreamEvent, RecordedRequest } from "@orb/testkit/node/helpers";
import {
  anthropicSse,
  anthropicTextReply,
  messageEnd,
  messageStart,
  recordRequest,
  redactedThinkingBlock,
  textBlock,
  thinkingBlock,
  toolUseBlock,
  transcriptConnection,
  warningCodes,
  webSearchBlocks,
} from "@orb/testkit/node/helpers";
import { vi } from "vitest";
import { z } from "zod";
import { PROVIDER_CACHE_EVENT } from "#inference/backends/http/provider-log.ts";
import { unusableReplayTtlWarning } from "#inference/plan/cache.ts";
import type { WireConnectionInput } from "../../roles/runtime.fixtures.ts";
import { anthropicOwnerDigest, createRuntimeRoot, generationCapability, OPENROUTER_MESSAGES, wireConnection } from "../../roles/runtime.fixtures.ts";

const THINKING = "The signed thought.";
const SIGNATURE = "signed-by-the-provider";
const RESET = "2026-09-20T06:04:11Z";
const WEATHER: ChatTool = {
  type: "function",
  name: "get_weather",
  description: "Weather for a city.",
  inputSchema: present(toolInputOf({ type: "object", properties: { city: { type: "string" } } })),
};
const STATED_CEILING = 8192;
const PRESET_CAP = 2000;
const RECEIPT_SCAN_LIMIT = 1000;
const ASK: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "What is the weather in Paris?" }] };

function textReply(model: string, text = "ok", transformations?: readonly Record<string, string>[]): AnthropicStreamEvent[] {
  return anthropicTextReply(model, text, transformations === undefined ? {} : { inputTransformations: transformations });
}

function thinkingToolReply(model: string): AnthropicStreamEvent[] {
  return [
    messageStart(model),
    ...thinkingBlock(0, THINKING, SIGNATURE),
    ...toolUseBlock(1, { id: "toolu_1", name: "get_weather", inputJson: '{"city":"Paris"}' }),
    ...messageEnd({ stopReason: "tool_use" }),
  ];
}

function redactedReply(model: string): AnthropicStreamEvent[] {
  return [messageStart(model), ...redactedThinkingBlock(0, "REDACTED-PAYLOAD"), ...textBlock(1, "ok"), ...messageEnd({ stopReason: "end_turn" })];
}

function refusalReply(model: string): AnthropicStreamEvent[] {
  return [
    messageStart(model),
    ...messageEnd({ stopReason: "refusal", stopDetails: { type: "refusal", category: "cyber", explanation: "blocked under the Usage Policy" } }),
  ];
}

// The door names the request, so the choice a history request carries is read off it (the session arm has none).
type ToolChoice = NonNullable<HistoryRequest["toolChoice"]>;

interface Drive {
  readonly model: string;
  readonly reply: (model: string) => AnthropicStreamEvent[];
  readonly params?: SentIntent;
  readonly history?: readonly ChatHistoryMessage[];
  readonly tools?: readonly ChatTool[];
  readonly toolChoice?: ToolChoice;
  readonly systemPrompt?: { readonly static: string; readonly dynamic: string };
  readonly headers?: Readonly<Record<string, string>>;
  readonly extras?: Readonly<Record<string, JsonValue>>;
  readonly capability?: Capability;
  /** A Messages-wire server row the turn's root adds first and runs on, in place of the built-in Anthropic row. */
  readonly server?: ProviderDef;
  readonly responseCache?: ResponseCacheControl;
  /** The connection's own request headers. */
  readonly rowHeaders?: Readonly<Record<string, string>>;
  /** The connection's prompt-cache settings; unset is the shipped behavior. */
  readonly promptCache?: PromptCacheSettings;
  /** The route's own body pair, merged over the built body last. */
  readonly rowBody?: RouteBodyTransport;
  /** A structured payload and the vehicles it may not ride. */
  readonly structured?: Pick<HistoryRequest, "responseFormat" | "withheld">;
  readonly declaredFeatures?: WireConnectionInput<"chat">["declaredFeatures"];
  /** The history depth the chat shape hands the turn; unset places no history breakpoint. */
  readonly cacheBreakpointDepth?: number;
}

// The request arm that carries a history, and with it the structured fields.
type HistoryRequest = Extract<ChatRequest, { readonly history: unknown }>;

/** The connection's own headers and the route's body pair, as one transport, or none when the case states neither. */
function rowTransport(options: Pick<Drive, "rowHeaders" | "rowBody">): Pick<WireConnectionInput<"chat">, "transport"> {
  if (options.rowHeaders === undefined && options.rowBody === undefined) {
    return {};
  }
  return { transport: { ...(options.rowHeaders === undefined ? {} : { headers: options.rowHeaders }), ...options.rowBody } };
}

interface Driven {
  readonly turn: ChatResult;
  readonly sent: RecordedRequest;
  readonly errorLog: readonly Record<string, unknown>[];
  readonly ownerId: UserId;
  /** The root ring's log lines at turn end; the `provider.*` receipts ride them. */
  readonly receipts: readonly string[];
}

/** One chat turn on the direct Anthropic wire against a scripted SSE endpoint, on the model's curated capability. */
async function drive(options: Drive): Promise<Driven> {
  const recorded: RecordedRequest[] = [];
  const providerFetch: typeof fetch = async (input, init) => {
    recorded.push(await recordRequest(input, init));
    return anthropicSse(options.reply(options.model), options.headers);
  };
  await using root = await createRuntimeRoot({ providerFetch, logLevel: "info" });
  using errors = vi.spyOn(root.logger, "error");
  if (options.server !== undefined) {
    await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: options.server });
  }
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: options.server?.id ?? "anthropic",
    model: options.model,
    baseUrl: null,
    key: "sk-ant-not-a-real-key",
    ...(options.extras === undefined ? {} : { extras: options.extras }),
    ...(options.capability === undefined ? {} : { capability: options.capability }),
    ...(options.declaredFeatures === undefined ? {} : { declaredFeatures: options.declaredFeatures }),
    ...rowTransport(options),
    ...(options.promptCache === undefined ? {} : { promptCache: options.promptCache }),
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: options.params ?? { effort: "high" },
    systemPrompt: options.systemPrompt ?? { static: "You are a helpful assistant.", dynamic: "" },
    history: options.history ?? [ASK],
    ...(options.responseCache === undefined ? {} : { responseCache: options.responseCache }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    ...(options.toolChoice === undefined ? {} : { toolChoice: options.toolChoice }),
    ...(options.cacheBreakpointDepth === undefined ? {} : { cacheBreakpointDepth: options.cacheBreakpointDepth }),
    ...options.structured,
  });
  // One turn is one request: a second one would hide behind the first in every assertion on `sent`.
  expect(recorded).toHaveLength(1);
  const [sent] = recorded;
  if (sent === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return {
    turn,
    sent,
    errorLog: errors.mock.calls.flatMap(([first]) => (typeof first === "object" && first !== null ? [Object.fromEntries(Object.entries(first))] : [])),
    ownerId: root.ownerId,
    receipts: root.observability.logLines(RECEIPT_SCAN_LIMIT),
  };
}

function thinkingOf(sent: RecordedRequest): unknown {
  return sent.body["thinking"];
}

function contentOf(sent: RecordedRequest, role: Exclude<MessageRole, "system">): unknown {
  const messages = sent.body["messages"];
  const row = Array.isArray(messages) ? messages.find((message) => isPlainObject(message) && message["role"] === role) : undefined;
  return isPlainObject(row) ? row["content"] : undefined;
}

function assistantContent(sent: RecordedRequest): unknown {
  return contentOf(sent, "assistant");
}

function userContent(sent: RecordedRequest): unknown {
  return contentOf(sent, "user");
}

test("a thinking and tool loop sends the first leg's reasoning back with its signature, ahead of the tool call", async () => {
  const model = "claude-opus-5-5";
  const first = await drive({ model, reply: thinkingToolReply, tools: [WEATHER] });
  expect(first.turn.reasoning).toBe(THINKING);
  expect(first.turn.toolCalls?.[0]).toMatchObject({ name: "get_weather" });
  expect(first.turn.reasoningParts).toMatchObject([{ type: "reasoning", text: THINKING, meta: { anthropic: { signature: SIGNATURE } } }]);

  const second = await drive({
    model,
    reply: (name) => textReply(name, "18C and clear."),
    tools: [WEATHER],
    history: [
      ASK,
      {
        role: "assistant",
        content: [
          ...(first.turn.reasoningParts ?? []).map(reasoningPart),
          toolCallPart({ toolCallId: toolCallIdSchema.parse("toolu_1"), name: "get_weather", arguments: '{"city":"Paris"}' }),
        ],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: toolCallIdSchema.parse("toolu_1"), toolName: "get_weather", output: { type: "text", value: "18C, clear." } },
        ],
      },
    ],
  });

  expect(assistantContent(second.sent)).toMatchObject([
    { type: "thinking", thinking: THINKING, signature: SIGNATURE },
    { type: "tool_use", name: "get_weather" },
  ]);
});

// The API's own shape for a reply its output cap cuts inside a call (live, Sonnet 4.6 at max_tokens 40): the tool_use
// block opens, its input starts, and the message ends on max_tokens with no content_block_stop, so the SDK never
// sends the call.
function cutCallReply(model: string, before: readonly AnthropicStreamEvent[]): AnthropicStreamEvent[] {
  const index = before.filter((event) => event.type === "content_block_start").length;
  const opened = toolUseBlock(index, { id: "toolu_cut", name: "get_weather", inputJson: '{"ci' }).filter((event) => event.type !== "content_block_stop");
  return [messageStart(model), ...before, ...opened, ...messageEnd({ stopReason: "max_tokens" })];
}

test("a reply the output cap cuts inside an offered tool call keeps its prose as a length-capped turn and names the dropped call", async () => {
  const cut = await drive({ model: "claude-sonnet-5-5", reply: (model) => cutCallReply(model, textBlock(0, "Checking.")), tools: [WEATHER] });
  expect(cut.turn.finishReason).toBe("length");
  expect(cut.turn.reply).toBe("Checking.");
  expect(cut.turn.toolCalls).toBeUndefined();
  expect(cut.turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.toolCallCutByOutputCap)).toMatchObject([
    { key: "get_weather", message: expect.stringContaining("toolu_cut") },
  ]);

  // A call the stream finished before the cut is still the model's call, and only the cut one is named.
  const finished = await drive({
    model: "claude-sonnet-5-5",
    reply: (model) => cutCallReply(model, toolUseBlock(0, { id: "toolu_1", name: "get_weather", inputJson: '{"city":"Paris"}' })),
    tools: [WEATHER],
  });
  expect(finished.turn.toolCalls?.map((call) => call.toolCallId)).toEqual(["toolu_1"]);
  expect(warningCodes(finished.turn.events).filter((code) => code === WARNING_CODE.toolCallCutByOutputCap)).toHaveLength(1);
});

test("a forced tool turn the output cap cuts inside its call is a max_output refusal naming the call, never prose", async () => {
  // Opus 5 stays: it is a Claude that takes a forced tool choice, which Opus 5.5 downgrades to auto.
  const forced = drive({
    model: "claude-opus-5",
    reply: (model) => cutCallReply(model, textBlock(0, "Checking.")),
    tools: [WEATHER],
    toolChoice: { type: "required" },
  });
  await expect(forced).rejects.toBeInstanceOf(ProviderError);
  await expect(forced).rejects.toMatchObject({
    kind: "max_output",
    retryable: false,
    message: expect.stringContaining('"get_weather" (tool-call id "toolu_cut")'),
  });
});

// A required choice the route cannot keep was already given up at compose, with its own warning, so the turn is an
// offered-tool turn when the cap cuts its call.
test("a required choice compose downgraded to auto takes the offered cut path, after the downgrade's own warning", async () => {
  const downgraded = await drive({
    model: "claude-opus-5-5",
    reply: (model) => cutCallReply(model, textBlock(0, "Checking.")),
    tools: [WEATHER],
    toolChoice: { type: "required" },
  });
  expect(downgraded.turn.finishReason).toBe("length");
  expect(downgraded.turn.reply).toBe("Checking.");
  const named = [WARNING_CODE.toolChoiceDowngraded, WARNING_CODE.toolCallCutByOutputCap];
  expect(warningCodes(downgraded.turn.events).filter((code) => named.includes(code))).toEqual(named);
});

test("a redacted thinking block marks the turn redacted and keeps its opaque payload, and a turn with no reasoning is not marked", async () => {
  const redacted = await drive({ model: "claude-opus-5-5", reply: redactedReply });
  expect(redacted.turn.reasoningRedacted).toBe(true);
  expect(redacted.turn.reasoningParts?.[0]).toMatchObject({ type: "reasoning", text: "", meta: { anthropic: { redactedData: "REDACTED-PAYLOAD" } } });

  const plain = await drive({ model: "claude-opus-5-5", reply: (name) => textReply(name, "plain") });
  expect(plain.turn.reasoningRedacted).toBe(false);
  expect(plain.turn.reasoningParts ?? []).toHaveLength(0);
});

test("a replayed redacted thinking block goes back to Anthropic with its opaque payload", async () => {
  const first = await drive({ model: "claude-opus-5-5", reply: redactedReply });
  const replied: ChatHistoryMessage = {
    role: "assistant",
    content: [...(first.turn.reasoningParts ?? []).map(reasoningPart), { type: "text", text: "ok" }],
  };
  const doubt: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Are you sure?" }] };
  const second = await drive({ model: "claude-opus-5-5", reply: textReply, history: [ASK, replied, doubt] });
  expect(assistantContent(second.sent)).toMatchObject([
    { type: "redacted_thinking", data: "REDACTED-PAYLOAD" },
    { type: "text", text: "ok" },
  ]);
});

test("a prior turn's replayed thinking leads its assistant row, and the same row without the carry sends prose only", async () => {
  const prose: ChatHistoryMessage = { role: "assistant", content: [{ type: "text", text: "The map is genuine." }] };
  const reasoning: ChatHistoryMessage = {
    role: "assistant",
    content: [reasoningPart({ type: "reasoning", text: THINKING, meta: { anthropic: { signature: SIGNATURE } } }), ...prose.content],
  };
  const doubt: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Are you sure?" }] };
  const carried = await drive({ model: "claude-opus-5-5", reply: textReply, history: [ASK, reasoning, doubt] });
  expect(assistantContent(carried.sent)).toMatchObject([
    { type: "thinking", thinking: THINKING, signature: SIGNATURE },
    { type: "text", text: "The map is genuine." },
  ]);

  const bare = await drive({ model: "claude-opus-5-5", reply: textReply, history: [ASK, prose, doubt] });
  expect(assistantContent(bare.sent)).toMatchObject([{ type: "text", text: "The map is genuine." }]);
  expect(JSON.stringify(assistantContent(bare.sent))).not.toContain("thinking");
});

test("a route's stated output ceiling is the body's max_tokens when the preset states none, never the SDK's own model table", async () => {
  // The SDK knows this id and would fill an absent cap from its own table (64000); the route states 8192.
  const model = "claude-opus-5-5";
  const capability = generationCapability({ output: { maxTokens: { min: 1, max: STATED_CEILING }, structured: ["schema"], modalities: ["text"] } });
  const unstated = await drive({ model, reply: textReply, capability, params: { effort: "high" } });
  expect(unstated.sent.body["max_tokens"]).toBe(STATED_CEILING);
  // The positive control: a preset cap under the ceiling is the one sent.
  const stated = await drive({ model, reply: textReply, capability, params: { effort: "high", maxOutputTokens: PRESET_CAP } });
  expect(stated.sent.body["max_tokens"]).toBe(PRESET_CAP);
});

// A budget-mode model whose budget range reaches past its stated ceiling: with no preset cap the budget comes out of
// the ceiling the body states, so it may not take the whole ceiling and leave the visible reply a token.
test("a budget-mode turn with no preset cap keeps half the stated ceiling for the visible reply, and the budget stays under max_tokens", async () => {
  // Opus 4.5 stays: it is a budget-mode Claude, and the later ids think adaptively.
  const model = "claude-opus-4-5-20251101";
  const capability = generationCapability({
    reasoning: {
      mode: "budget",
      enabled: true,
      budgetRange: { min: 1024, max: 32_000 },
      effortLevels: ["low", "medium", "high", "max"],
      displayModes: ["summarized"],
    },
    output: { maxTokens: { min: 1, max: STATED_CEILING }, structured: ["schema"], modalities: ["text"] },
  });
  for (const effort of ["high", "max"] as const) {
    const { sent } = await drive({ model, reply: textReply, capability, params: { effort } });
    const thinking = z.object({ ["budget_tokens"]: z.number() }).parse(sent.body["thinking"]);
    expect(sent.body["max_tokens"], effort).toBe(STATED_CEILING);
    expect(STATED_CEILING - thinking["budget_tokens"], effort).toBeGreaterThanOrEqual(STATED_CEILING / 2);
  }
  // The positive control: a budget that fits beside the reserve is sent whole.
  const fits = await drive({ model, reply: textReply, capability, params: { thinkingBudgetTokens: 2048 } });
  expect(fits.sent.body["thinking"]).toMatchObject({ ["budget_tokens"]: 2048 });
  expect(fits.sent.body["max_tokens"]).toBe(STATED_CEILING);
});

test("a minimal turn sends exactly one request body, so a provider SDK upgrade that reshapes any field fails here", async () => {
  const { sent, ownerId } = await drive({ model: "claude-opus-5-5", reply: textReply });

  expect(sent.body).toEqual({
    model: "claude-opus-5-5",
    ["max_tokens"]: expect.any(Number),
    thinking: { type: "adaptive", display: "summarized" },
    ["output_config"]: { effort: "high" },
    metadata: { ["user_id"]: anthropicOwnerDigest(ownerId) },
    system: [{ type: "text", text: "You are a helpful assistant.", ["cache_control"]: { type: "ephemeral", ttl: "5m" } }],
    messages: [{ role: "user", content: [{ type: "text", text: "What is the weather in Paris?" }] }],
    stream: true,
  });
});

test("a turn's cache writes are priced at the rate of the retention its marks were sent with", async () => {
  // Opus 5.5's curated price: input 4, five-minute write 5, one-hour write 8 and output 20 per MTok.
  const reply = (model: string): AnthropicStreamEvent[] => [
    messageStart(model, { input: 10, cacheWrite: 1000 }),
    ...textBlock(0, "ok"),
    ...messageEnd({ stopReason: "end_turn", outputTokens: 3 }),
  ];
  const oneHour = await drive({ model: "claude-opus-5-5", reply, promptCache: { ...SHIPPED_PROMPT_CACHE, ttl: PROMPT_CACHE_LONG_TTL } });
  expect(oneHour.sent.body["system"]).toMatchObject([{ ["cache_control"]: { ttl: "1h" } }]);
  // 10 x 4 + 1,000 x 8 + 3 x 20.
  expect(oneHour.turn.usage).toMatchObject({ cacheWriteTokens: 1000, costProvenance: "estimated", costUsd: expect.closeTo(0.0081, 12) });
  // The control: the same counts on a connection that stores no lifetime send the shipped five-minute marks and pay the
  // five-minute write rate.
  const fiveMinute = await drive({ model: "claude-opus-5-5", reply });
  expect(fiveMinute.sent.body["system"]).toMatchObject([{ ["cache_control"]: { ttl: "5m" } }]);
  expect(fiveMinute.turn.usage).toMatchObject({ cacheWriteTokens: 1000, costProvenance: "estimated", costUsd: expect.closeTo(0.0051, 12) });
});

// Anthropic answers 400 to a request with more than four cache breakpoints, top-level automatic caching included
// (`docs/law/anthropic-api-surface.md`, prompt caching). The ceiling is the vendor's, stated here.
const ANTHROPIC_MAX_BREAKPOINTS = 4;

/** Every `cache_control` a request body carries, at any depth. */
function cacheMarkersIn(value: unknown): number {
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, item) => sum + cacheMarkersIn(item), 0);
  }
  if (!isPlainObject(value)) {
    return 0;
  }
  return Object.entries(value).reduce((sum, [key, inner]) => sum + (key === "cache_control" ? 1 : 0) + cacheMarkersIn(inner), 0);
}

test("a turn that marks the system block, both history depths and the tool list sends no more breakpoints than Anthropic takes", async () => {
  // Every row clears the model's cache floor, so each placement the plan asks for is placed.
  const long = (label: string): string => `${label} ${"the long remembered evening ".repeat(600)}`;
  const history: ChatHistoryMessage[] = Array.from({ length: 9 }, (_, index) => ({
    role: index % 2 === 0 ? "user" : "assistant",
    content: [{ type: "text", text: long(`row ${String(index)}`) }],
  }));
  const { sent } = await drive({
    model: "claude-opus-5-5",
    reply: textReply,
    tools: [WEATHER],
    history,
    systemPrompt: { static: long("system"), dynamic: "" },
    cacheBreakpointDepth: 1,
  });

  // The busiest explicit plan reaches the ceiling, so a fifth marker from any placer fails here.
  expect(cacheMarkersIn(sent.body)).toBe(ANTHROPIC_MAX_BREAKPOINTS);
  // The control: the system block, the last tool and two history rows are the four marked.
  expect(sent.body["system"]).toMatchObject([{ ["cache_control"]: { type: "ephemeral" } }]);
  expect(sent.body["tools"]).toMatchObject([{ ["cache_control"]: { type: "ephemeral" } }]);
});

type BilledUsage = Pick<NonNullable<Parameters<typeof messageStart>[1]>, "speed" | "inferenceGeo" | "serviceTier">;

test("a turn the service ran in fast mode or pinned to the US pays that rate, and a standard turn the base rate", async () => {
  // The same counts each time: 1,000 uncached input, 100 cache-read and 200 output tokens, the usage the service
  // reports for a standard, a fast and a `us` turn alike.
  const reply =
    (usage: BilledUsage) =>
    (model: string): AnthropicStreamEvent[] => [
      messageStart(model, { input: 1000, cacheRead: 100, ...usage }),
      ...textBlock(0, "ok"),
      ...messageEnd({ stopReason: "end_turn", outputTokens: 200 }),
    ];
  const costOf = async (model: string, usage: BilledUsage): Promise<number | null> => (await drive({ model, reply: reply(usage) })).turn.usage.costUsd;
  // Opus 5.5 per MTok: base 4 input, 0.2 cache read, 20 output; fast 8, 0.4, 40.
  expect(await costOf("claude-opus-5-5", { speed: "standard", inferenceGeo: "global" })).toBeCloseTo((1000 * 4 + 100 * 0.2 + 200 * 20) / 1e6, 12);
  expect(await costOf("claude-opus-5-5", { speed: "fast" })).toBeCloseTo((1000 * 8 + 100 * 0.4 + 200 * 40) / 1e6, 12);
  // Haiku 5.5 per MTok: 0.1 input, 0.01 cache read, 0.5 output, each 1.1x in the US.
  expect(await costOf("claude-haiku-5-5", { inferenceGeo: "us" })).toBeCloseTo((1.1 * (1000 * 0.1 + 100 * 0.01 + 200 * 0.5)) / 1e6, 12);
  // Fast and the US stack: the region's factor applies to the fast rates.
  expect(await costOf("claude-opus-5-5", { speed: "fast", inferenceGeo: "us" })).toBeCloseTo((1.1 * (1000 * 8 + 100 * 0.4 + 200 * 40)) / 1e6, 12);
});

test("a turn the reply says a priced tier served notes the standard-rate cost with that tier, and a standard or unnamed tier says nothing", async () => {
  const noteOf = async (serviceTier: BilledUsage["serviceTier"], server?: ProviderDef): Promise<readonly unknown[]> => {
    const { turn } = await drive({
      model: "claude-opus-5-5",
      ...(server === undefined ? {} : { server }),
      reply: (model) => [
        messageStart(model, { input: 10, ...(serviceTier === undefined ? {} : { serviceTier }) }),
        ...textBlock(0, "ok"),
        ...messageEnd({ stopReason: "end_turn", outputTokens: 3 }),
      ],
    });
    return turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.serviceTierPricedStandard ? [event.value] : []));
  };
  expect(await noteOf("priority")).toEqual(["priority"]);
  expect(await noteOf("batch")).toEqual(["batch"]);
  expect(await noteOf("standard")).toEqual([]);
  expect(await noteOf(undefined)).toEqual([]);
  // A router on the same wire states no standard tier: it bills and reports the tier it was asked for, so the note would
  // claim a rate the router did not charge.
  expect(await noteOf("priority", OPENROUTER_MESSAGES)).toEqual([]);
});

test("a request's service_tier policy names no serving tier, so a reply that names none notes nothing", async () => {
  const { turn } = await drive({ model: "claude-opus-5-5", reply: textReply, extras: { ["service_tier"]: "standard_only" } });
  expect(warningsOf(turn, WARNING_CODE.serviceTierPricedStandard)).toEqual([]);
});

test("a connection's fast-mode extra rides only to a model that runs fast mode, and drops loudly elsewhere", async () => {
  const fastReply = (model: string): AnthropicStreamEvent[] => [
    messageStart(model, { input: 10, speed: "fast" }),
    ...textBlock(0, "ok"),
    ...messageEnd({ stopReason: "end_turn" }),
  ];
  const ignored = (turn: ChatResult): readonly (string | undefined)[] =>
    turn.events.flatMap((event) =>
      event.kind === "warning" && event.code === WARNING_CODE.customParametersIgnored && event.key !== undefined ? [event.key] : [],
    );
  // Haiku 5.5 answers `speed` with a 400, so the key never reaches its wire.
  const haiku = await drive({ model: "claude-haiku-5-5", reply: textReply, extras: { speed: "fast" } });
  expect(haiku.sent.body).not.toHaveProperty("speed");
  expect(ignored(haiku.turn)).toEqual(["speed"]);
  // Opus 5.5 takes it, and the service's own report of the fast run prices the turn at the fast rate.
  const opus = await drive({ model: "claude-opus-5-5", reply: fastReply, extras: { speed: "fast" } });
  expect(opus.sent.body["speed"]).toBe("fast");
  expect(ignored(opus.turn)).toEqual([]);
  // Opus 5.5 fast per MTok: 8 input, 40 output.
  expect(opus.turn.usage.costUsd).toBeCloseTo((10 * 8 + 3 * 40) / 1e6, 12);
});

test("a connection's inference-region extra rides to Claude 4.6 and later, and drops by name before 4.6", async () => {
  const ignored = (turn: ChatResult): readonly (string | undefined)[] =>
    turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.customParametersIgnored ? [event.key] : []));
  // Haiku 4.5 answers `inference_geo` with a 400, so the key never reaches its wire.
  const haiku = await drive({ model: "claude-haiku-4-5-20251001", reply: textReply, params: {}, extras: { inferenceGeo: "us" } });
  expect(haiku.sent.body).not.toHaveProperty("inference_geo");
  expect(ignored(haiku.turn)).toEqual(["inferenceGeo"]);
  for (const model of ["claude-opus-4-6", "claude-sonnet-5-5"]) {
    const taken = await drive({ model, reply: textReply, extras: { inferenceGeo: "us" } });
    expect(taken.sent.body["inference_geo"], model).toBe("us");
    expect(ignored(taken.turn), model).toEqual([]);
  }
});

test("a thinking turn on a Claude 4.6-or-earlier model drops temperature and top_k by name, and an unthinking one keeps them", async () => {
  const droppedKnobs = (turn: ChatResult): readonly (string | undefined)[] =>
    turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped ? [event.knob] : []));
  // An unset effort runs the house adaptive default on Opus 4.6, so the unthinking turn asks for none: the sampler rides.
  const off = await drive({ model: "claude-opus-4-6", reply: textReply, params: { temperature: 0.7, effort: "none" } });
  expect([off.sent.body["thinking"], off.sent.body["temperature"], droppedKnobs(off.turn)]).toEqual([{ type: "disabled" }, 0.7, []]);
  const thinking = await drive({ model: "claude-opus-4-6", reply: textReply, params: { temperature: 0.7, effort: "high" } });
  expect(thinking.sent.body).not.toHaveProperty("temperature");
  expect(droppedKnobs(thinking.turn)).toEqual(["temperature"]);
  // Haiku 4.5 thinks on a budget; top_k goes the same way.
  const budget = await drive({ model: "claude-haiku-4-5-20251001", reply: textReply, params: { topK: 40, thinkingBudgetTokens: 2048 } });
  expect(budget.sent.body).not.toHaveProperty("top_k");
  expect(droppedKnobs(budget.turn)).toEqual(["topK"]);
});

test("the user's own body rides this wire verbatim: fallbacks and a context edit reach the body, a modelled key rides the SDK's spelling, and a belt key drops", async () => {
  const fallbacks = [{ model: "claude-sonnet-5-5" }];
  const contextManagement = { edits: [{ type: "compact_20260112" }] };
  const { turn, sent } = await drive({
    model: "claude-opus-5-5",
    reply: textReply,
    extras: { fallbacks, ["context_management"]: contextManagement, inferenceGeo: "us", stream: false },
  });

  const refused = turn.events.flatMap((event) =>
    event.kind === "warning" && event.code === WARNING_CODE.customParametersIgnored && event.key !== undefined ? [event.key] : [],
  );
  expect(refused).toEqual(["stream"]);
  expect(sent.body["fallbacks"]).toEqual(fallbacks);
  expect(sent.body["context_management"]).toEqual(contextManagement);
  // The SDK models `inferenceGeo` and spells it for the wire, so it rides once, as `inference_geo`.
  expect(sent.body["inference_geo"]).toBe("us");
  expect(sent.body).not.toHaveProperty("inferenceGeo");
  expect(sent.body["stream"]).toBe(true);
});

test("a delivered trailing assistant row on a model that refuses prefill is a typed refusal and nothing is sent", async () => {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      recorded.push(await recordRequest(input, init));
      return new Response("", { status: 500 });
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "anthropic",
    model: "claude-opus-5-5",
    baseUrl: null,
    key: "sk-ant-not-a-real-key",
  });

  const refused = await root.app.runtime.executor
    .runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      params: { effort: "high" },
      systemPrompt: { static: "S.", dynamic: "" },
      history: [
        { role: "user", content: [{ type: "text", text: "Continue:" }] },
        { role: "assistant", content: [{ type: "text", text: "Once upon a" }] },
      ],
    })
    .catch((error: unknown) => error);

  expect(refused).toBeInstanceOf(ProviderError);
  expect(refused).toMatchObject({ kind: "uncomposable", retryable: false });
  expect(recorded).toHaveLength(0);

  // The control: the same model, with no trailing assistant row, is sent.
  const control = await drive({ model: "claude-opus-5-5", reply: textReply });
  expect(control.sent.body["model"]).toBe("claude-opus-5-5");
});

test("a prefill on a model that takes one goes out with thinking off and a warning, because the API refuses a prefill while thinking is on", async () => {
  const model = "claude-sonnet-4-5";
  const prefill = [ASK, { role: "assistant", content: [{ type: "text", text: "In Paris it is" }] }] as const satisfies readonly ChatHistoryMessage[];
  const continued = await drive({ model, reply: textReply, params: { effort: "high" }, history: prefill });
  expect(thinkingOf(continued.sent)).toEqual({ type: "disabled" });
  expect(assistantContent(continued.sent)).toMatchObject([{ type: "text", text: "In Paris it is" }]);
  expect(warningCodes(continued.turn.events)).toContain(WARNING_CODE.reasoningDroppedForPrefill);
  // Control: the same ask on a turn that ends on the user thinks.
  const opened = await drive({ model, reply: textReply, params: { effort: "high" } });
  expect(thinkingOf(opened.sent)).toMatchObject({ type: "enabled" });
  expect(warningCodes(opened.turn.events)).not.toContain(WARNING_CODE.reasoningDroppedForPrefill);
});

test("a forced tool choice goes out as auto, with the tools kept and a warning, on every model that rejects it, and unchanged on those that accept it", async () => {
  const forced = [{ type: "required" }, { type: "tool", toolName: "get_weather" }] as const satisfies readonly ToolChoice[];
  for (const model of ["claude-fable-5-1", "claude-mythos-5-1", "claude-opus-5-5", "claude-sonnet-5-5"]) {
    for (const toolChoice of forced) {
      const { turn, sent } = await drive({ model, reply: textReply, tools: [WEATHER], toolChoice });
      expect(sent.body["tool_choice"], `${model} ${toolChoice.type}`).toMatchObject({ type: "auto" });
      expect(sent.body["tools"], model).toMatchObject([{ name: "get_weather" }]);
      expect(warningCodes(turn.events), `${model} ${toolChoice.type}`).toContain(WARNING_CODE.toolChoiceDowngraded);
    }
  }
  for (const model of ["claude-opus-5", "claude-fable-5"]) {
    const required = await drive({ model, reply: textReply, tools: [WEATHER], toolChoice: { type: "required" } });
    expect(required.sent.body["tool_choice"], model).toMatchObject({ type: "any" });
    expect(warningCodes(required.turn.events), model).not.toContain(WARNING_CODE.toolChoiceDowngraded);
    const named = await drive({ model, reply: textReply, tools: [WEATHER], toolChoice: { type: "tool", toolName: "get_weather" } });
    expect(named.sent.body["tool_choice"], model).toMatchObject({ type: "tool", name: "get_weather" });
  }
});

test("manual extended thinking refuses a forced tool choice: a budget-thinking turn sends auto, and the same model with thinking off keeps it", async () => {
  const model = "claude-sonnet-4-5";
  const thinking = await drive({ model, reply: textReply, tools: [WEATHER], toolChoice: { type: "required" }, params: { effort: "high" } });
  expect(thinkingOf(thinking.sent)).toMatchObject({ type: "enabled" });
  expect(thinking.sent.body["tool_choice"]).toMatchObject({ type: "auto" });
  expect(warningCodes(thinking.turn.events)).toContain(WARNING_CODE.toolChoiceDowngraded);

  const off = await drive({ model, reply: textReply, tools: [WEATHER], toolChoice: { type: "required" }, params: { effort: "none" } });
  expect(off.sent.body["tool_choice"]).toMatchObject({ type: "any" });
});

test("reasoning off never sends thinking disabled where the model refuses it: Opus clamps to the lowest effort, Sonnet sends the bare between-tools type", async () => {
  const opus = await drive({ model: "claude-opus-5-5", reply: textReply, params: { effort: "none" } });
  expect(thinkingOf(opus.sent)).toMatchObject({ type: "adaptive" });
  expect(opus.sent.body["output_config"]).toMatchObject({ effort: "low" });
  expect(opus.turn.appliedEffort).toBe("low");
  expect(warningCodes(opus.turn.events)).toContain(WARNING_CODE.reasoningMandatoryClamp);

  const sonnet = await drive({ model: "claude-sonnet-5-5", reply: textReply, params: { effort: "none", carryReasoning: "conversation" } });
  expect(thinkingOf(sonnet.sent)).toEqual({ type: "between_tools" });
  // The SDK rewrites a `disabled` on this id itself and announces it, so its silence shows the wire spelled the request first.
  expect(warningCodes(sonnet.turn.events)).not.toContain(WARNING_CODE.sdkUnsupportedSetting);
  expect(sonnet.sent.body["output_config"]).toBeUndefined();
  expect(sonnet.turn.appliedEffort).toBe("none");

  const level = await drive({ model: "claude-sonnet-5-5", reply: textReply, params: { effort: "xhigh" } });
  expect(thinkingOf(level.sent)).toMatchObject({ type: "adaptive", display: "summarized" });
  expect(level.sent.body["output_config"]).toMatchObject({ effort: "xhigh" });

  const control = await drive({ model: "claude-sonnet-5", reply: textReply, params: { effort: "none" } });
  expect(thinkingOf(control.sent)).toEqual({ type: "disabled" });
  expect(control.turn.appliedEffort).toBe("none");
});

test("carry on a prefix-bound model asks the API to drop a stale thinking block, and nowhere else", async () => {
  const bound = ["claude-opus-5-5", "claude-fable-5-1"];
  for (const model of bound) {
    for (const carryReasoning of ["conversation", "tool-chain"] as const) {
      const { sent } = await drive({ model, reply: textReply, params: { effort: "high", carryReasoning } });
      expect(thinkingOf(sent), `${model} ${carryReasoning}`).toMatchObject({
        type: "adaptive",
        ["block_binding"]: { ["prefix_mismatch_behavior"]: "drop_block" },
      });
    }
  }
  const noCarry = await drive({ model: "claude-opus-5-5", reply: textReply, params: { effort: "high", carryReasoning: "off" } });
  expect(thinkingOf(noCarry.sent)).not.toHaveProperty("block_binding");
  const notBound = await drive({ model: "claude-opus-5", reply: textReply, params: { effort: "high", carryReasoning: "conversation" } });
  expect(thinkingOf(notBound.sent)).not.toHaveProperty("block_binding");
});

test("an unmeasured Claude release with the carry on fails closed under the binding beta, and a measured older id or its dated snapshot keeps its wire", async () => {
  for (const model of ["claude-opus-5-6", "claude-sonnet-5-1", "claude-fable-5-2"]) {
    const { sent } = await drive({ model, reply: textReply, params: { effort: "high", carryReasoning: "conversation" } });
    expect(thinkingOf(sent), model).toMatchObject({ type: "adaptive", ["block_binding"]: { ["prefix_mismatch_behavior"]: "drop_block" } });
    expect(sent.headers["anthropic-beta"], model).toContain("thinking-binding-controls");
  }
  // A dated snapshot is its generation at a fixed version: it reads the generation's rows through the model key,
  // whatever its date.
  for (const model of ["claude-opus-5", "claude-opus-4-5", "claude-opus-4-1-20250805", "claude-opus-5-20261104"]) {
    const { sent } = await drive({ model, reply: textReply, params: { effort: "high", carryReasoning: "conversation" } });
    expect(thinkingOf(sent), model).not.toHaveProperty("block_binding");
    expect(sent.headers["anthropic-beta"] ?? "", model).not.toContain("thinking-binding-controls");
  }
});

test("a thinking block the API dropped for a prefix mismatch is counted on the record and raised as an operator alarm, and a clean turn raises none", async () => {
  const paths = ["messages.1.content.0", "messages.3.content.0"];
  const transformations = paths.map((path) => ({ type: "thinking_dropped", path, reason: "prefix_binding_mismatch" }));
  const params = { effort: "high", carryReasoning: "conversation" } satisfies SentIntent;

  const dropped = await drive({ model: "claude-fable-5-2", reply: (model) => textReply(model, "ok", transformations), params });
  expect(dropped.turn.providerMetadata).toMatchObject({ wire: "anthropic-messages", thinkingDropped: 2 });
  expect(dropped.errorLog.find((line) => line["event"] === "provider.thinking_dropped")).toMatchObject({ dropped: 2, paths, model: "claude-fable-5-2" });

  const clean = await drive({ model: "claude-fable-5-2", reply: (model) => textReply(model, "ok", []), params });
  expect(clean.turn.providerMetadata).toMatchObject({ wire: "anthropic-messages", thinkingDropped: 0 });
  expect(clean.errorLog).toEqual([]);
});

test("the Messages arm keeps the usage frame once, in its raw usage, and the rest of the bag beside it", async () => {
  const { turn } = await drive({ model: "claude-fable-5-2", reply: (model) => textReply(model, "ok", []), params: { effort: "high" } });
  const raw = present(turn.providerMetadata?.wire === WIRE.anthropicMessages ? turn.providerMetadata.raw : undefined);
  expect(raw.usage).toMatchObject({ ["output_tokens"]: expect.any(Number) });
  expect(raw.metadata).toMatchObject({ inputTransformations: [] });
  expect(raw.metadata).not.toHaveProperty("usage");
});

test("a turn-scoped system cue after a user row reaches the wire with clear_at under its beta", async () => {
  const { sent } = await drive({
    model: "claude-fable-5-2",
    reply: textReply,
    history: [
      { role: "user", content: [{ type: "text", text: "Where to?" }] },
      { role: "system", content: "CUE", wireMeta: { clearAt: "next_user_message" } },
    ],
  });

  expect(sent.body["messages"]).toMatchObject([{ role: "user" }, { role: "system", ["clear_at"]: "next_user_message" }]);
  expect(sent.headers["anthropic-beta"]).toContain("mid-conversation-system-clear-at");
});

const TURN_SCOPED_CUE: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: "Where to?" }] },
  { role: "system", content: "CUE", wireMeta: { clearAt: "next_user_message" } },
];

test("a turn-scoped system cue keeps clear_at on a model that clears it and takes a row that ends the history, and folds on one that does not take the row", async () => {
  const cleared = await drive({ model: "claude-fable-5-2", reply: textReply, history: TURN_SCOPED_CUE });
  expect(cleared.sent.body["messages"]).toMatchObject([{ role: "user" }, { role: "system", ["clear_at"]: "next_user_message" }]);
  expect(warningsOf(cleared.turn, WARNING_CODE.dynamicContextDemoted)).toEqual([]);
  expect(warningsOf(cleared.turn, WARNING_CODE.historyReshapedForRoleFloor)).toEqual([]);
  // claude-haiku-5-5 clears a row, but its `AnthropicModelFacts.systemRow` in `packages/inference/src/capability/sources/models/anthropic.ts` is `accepts`, not `obeys` (it ignores a trailing
  // system row more often than not), so the chat room never sends it one and the role floor folds this one. The cached
  // prefix keeps block ends, so the fold stays its own row and the Messages converter groups the two as text blocks.
  const folded = await drive({ model: "claude-haiku-5-5", reply: textReply, history: TURN_SCOPED_CUE });
  expect(folded.sent.body["messages"]).toMatchObject([
    {
      role: "user",
      content: [
        { type: "text", text: "Where to?" },
        { type: "text", text: "CUE" },
      ],
    },
  ]);
  expect(JSON.stringify(folded.sent.body["messages"])).not.toContain("clear_at");
  expect(warningsOf(folded.turn, WARNING_CODE.historyReshapedForRoleFloor)).toHaveLength(1);
});

test("the per-turn system half stays in system[] beside the cached static block, on a model with mid-conversation system rows and one without", async () => {
  for (const model of ["claude-opus-5-5", "claude-haiku-4-5"]) {
    const { sent } = await drive({ model, reply: textReply, systemPrompt: { static: "STATIC", dynamic: "DYNAMIC" } });
    expect(sent.body["system"], model).toMatchObject([
      { type: "text", text: "STATIC", ["cache_control"]: { type: "ephemeral" } },
      { type: "text", text: "DYNAMIC" },
    ]);
    expect(JSON.stringify(sent.body["system"]), model).not.toMatch(/DYNAMIC.*cache_control/u);
    expect(JSON.stringify(sent.body["messages"]), model).not.toContain("DYNAMIC");
  }
});

test("the parallel-tool switch off sends disable_parallel_tool_use, and unset sends none", async () => {
  const off = await drive({ model: "claude-opus-5-5", reply: textReply, tools: [WEATHER], params: { effort: "high", advanced: { parallelToolCalls: false } } });
  expect(off.sent.body["tool_choice"]).toMatchObject({ type: "auto", ["disable_parallel_tool_use"]: true });
  const unset = await drive({ model: "claude-opus-5-5", reply: textReply, tools: [WEATHER] });
  expect(JSON.stringify(unset.sent.body)).not.toContain("disable_parallel_tool_use");
});

test("a structured payload riding a tool sends the parallel switch only where the route's switch reaches", async () => {
  const answer: ResponseFormat = { name: "answer", schema: projectJsonSchema(z.strictObject({ answer: z.string() })) };
  const toolVehicle = { structured: { responseFormat: answer, withheld: ["response-format"] } } as const;
  const unreached = await drive({ model: "claude-opus-5-5", reply: textReply, ...toolVehicle, declaredFeatures: { parallelToolControl: "parallel-only" } });
  expect(unreached.sent.body["tools"]).toMatchObject([{ name: "answer" }]);
  expect(JSON.stringify(unreached.sent.body)).not.toContain("disable_parallel_tool_use");
  // The control: the route's own `field` switch carries the one-call need.
  const reached = await drive({ model: "claude-opus-5-5", reply: textReply, ...toolVehicle });
  expect(reached.sent.body["tool_choice"]).toMatchObject({ ["disable_parallel_tool_use"]: true });
});

test("the route's includeBody merges over the Messages body and its excludeBody keys leave it", async () => {
  const { sent } = await drive({
    model: "claude-opus-5-5",
    reply: textReply,
    extras: { ["fixture_field"]: "kept" },
    rowBody: { includeBody: { ["container"]: "container_fixture" }, excludeBody: ["metadata"] },
  });
  expect(sent.body["container"]).toBe("container_fixture");
  expect(sent.body).not.toHaveProperty("metadata");
  // The control: the connection's own extras still ride beside the route's pair.
  expect(sent.body["fixture_field"]).toBe("kept");
});

test("the cache marker rides the last tool alone, a tool's strict and input examples reach the wire, and tool input streams eagerly", async () => {
  const tick: ChatTool = {
    type: "function",
    name: "tick_clock",
    description: "d",
    inputSchema: present(toolInputOf({ type: "object" })),
    strict: true,
    inputExamples: [{ input: { minutes: 30 } }],
  };
  const roll: ChatTool = { type: "function", name: "roll_dice", description: "d", inputSchema: present(toolInputOf({ type: "object" })) };
  const { sent } = await drive({ model: "claude-opus-5-5", reply: textReply, tools: [tick, roll] });

  const tools = sent.body["tools"];
  if (!Array.isArray(tools)) {
    throw new Error("the turn sent no tools");
  }
  expect(tools[0]).toMatchObject({ name: "tick_clock", strict: true, ["input_examples"]: [{ minutes: 30 }], ["eager_input_streaming"]: true });
  expect(tools[0]).not.toHaveProperty("cache_control");
  expect(tools[1]).toMatchObject({ name: "roll_dice", ["cache_control"]: { type: "ephemeral" } });

  const none = await drive({ model: "claude-opus-5-5", reply: textReply });
  expect(none.sent.body).not.toHaveProperty("tools");
});

const ESTABLISH_STATES = [false, true].flatMap((location) =>
  [false, true].flatMap((timeOfDay) => [false, true].map((presentCast) => ({ location, timeOfDay, presentCast }))),
);

test("the cheap state round's tools reach the wire under a cached static system block and last tool, and update_scene's input examples validate against the schema sent beside them in every establish state", async () => {
  for (const establishScene of ESTABLISH_STATES) {
    const refs: ExtractionRefs = {
      actorRefs: ["Mira"],
      trackerWriteGroups: [],
      gameTrackerKeys: { deltaKeys: [], setKeys: [] },
      conditionNames: [],
      establishScene,
    };
    const tools = withStateToolExamples(buildToolRoundWireTools(refs, rpgGameConfigSchema.parse({}), {}));
    const { sent } = await drive({
      model: "claude-opus-5-5",
      reply: textReply,
      tools,
      toolChoice: { type: "auto" },
      systemPrompt: { static: "STATE ROUND SYSTEM", dynamic: "" },
    });

    const wireTools = sent.body["tools"];
    if (!Array.isArray(wireTools)) {
      throw new Error("the turn sent no tools");
    }
    const scene = wireTools.find((tool) => isPlainObject(tool) && tool["name"] === "update_scene");
    const examples: unknown = isPlainObject(scene) ? scene["input_examples"] : undefined;
    const schema: unknown = isPlainObject(scene) ? scene["input_schema"] : undefined;
    if (!(Array.isArray(examples) && isPlainObject(schema))) {
      throw new Error("update_scene reached the wire without examples or a schema");
    }
    const sentSchema = z.fromJSONSchema(schema);
    expect(examples.length).toBeGreaterThan(0);
    for (const example of examples) {
      expect(sentSchema.safeParse(example).success, JSON.stringify({ establishScene, example })).toBe(true);
    }
    expect(wireTools.at(-1)).toMatchObject({ ["cache_control"]: { type: "ephemeral" } });
    expect(sent.body["system"]).toMatchObject([{ type: "text", text: "STATE ROUND SYSTEM", ["cache_control"]: { type: "ephemeral" } }]);
  }
});

test("the provider's rate-limit headers become the turn's snapshot, and the message id is the generation id", async () => {
  const headers = {
    "anthropic-ratelimit-requests-limit": "5000",
    "anthropic-ratelimit-requests-remaining": "4999",
    "anthropic-ratelimit-requests-reset": RESET,
    "anthropic-ratelimit-tokens-limit": "6000000",
    "anthropic-ratelimit-tokens-remaining": "1500000",
    "anthropic-ratelimit-tokens-reset": RESET,
  };
  const { turn } = await drive({ model: "claude-opus-5-5", reply: textReply, headers });
  expect(turn.rateLimit).toMatchObject({ status: "allowed", rateLimitType: "tokens", resetsAt: Date.parse(RESET) });
  expect(turn.rateLimit?.utilization).toBeCloseTo(0.75);
  expect(turn.generationId).toBe("msg_wire");

  const bare = await drive({ model: "claude-opus-5-5", reply: textReply });
  expect(bare.turn.rateLimit).toBeNull();
});

test("a Messages row pointed at OpenRouter asks for a response replay and reads the verdict back; the direct row sends no replay header and says so", async () => {
  const asked = { enabled: true, ttlSeconds: 120 };
  const hit = {
    "x-openrouter-cache-status": "HIT",
    "x-openrouter-cache-age": "12",
    "x-openrouter-cache-ttl": "108",
    "x-openrouter-cache-source-id": "gen-source",
  };
  const routed = await drive({ model: "claude-opus-5-5", reply: textReply, server: OPENROUTER_MESSAGES, responseCache: asked, headers: hit });
  expect(routed.sent.headers["x-openrouter-cache"]).toBe("true");
  expect(routed.sent.headers["x-openrouter-cache-ttl"]).toBe("120");
  expect(routed.turn.usage.responseCache).toEqual({ status: "hit", ageSeconds: 12, ttlSeconds: 108, sourceGenerationId: "gen-source" });
  expect(warningCodes(routed.turn.events)).not.toContain(WARNING_CODE.cacheControlAdjusted);

  // Positive control: the same request on the direct Anthropic origin has no replay to ask for, and the turn says so.
  const direct = await drive({ model: "claude-opus-5-5", reply: textReply, responseCache: asked, headers: hit });
  expect(direct.sent.headers["x-openrouter-cache"]).toBeUndefined();
  expect(direct.turn.usage.responseCache).toBeUndefined();
  expect(warningCodes(direct.turn.events)).toContain(WARNING_CODE.cacheControlAdjusted);
});

test("a replay the connection's own headers configure is read as typed: the lifetime is clamped to the day, and a request's refresh choice wins over the header", async () => {
  const rowHeaders = { ["x-openrouter-cache"]: "True", ["x-openrouter-cache-ttl"]: "999999999", ["x-openrouter-cache-clear"]: "TRUE" };
  const configured = await drive({ model: "claude-opus-5-5", reply: textReply, server: OPENROUTER_MESSAGES, rowHeaders });
  expect(configured.sent.headers["x-openrouter-cache"]).toBe("true");
  expect(configured.sent.headers["x-openrouter-cache-ttl"]).toBe("86400");
  expect(configured.sent.headers["x-openrouter-cache-clear"]).toBe("true");

  // The request says not to refresh: the clear header the row carried does not go out.
  const declined = await drive({ model: "claude-opus-5-5", reply: textReply, server: OPENROUTER_MESSAGES, rowHeaders, responseCache: { refresh: false } });
  expect(declined.sent.headers["x-openrouter-cache"]).toBe("true");
  expect(declined.sent.headers["x-openrouter-cache-clear"]).toBeUndefined();
});

test("a configured replay lifetime that is not a number is dropped with a warning, never sent as typed, and a request's own lifetime still wins over it", async () => {
  const rowHeaders = { ["x-openrouter-cache"]: "true", ["x-openrouter-cache-ttl"]: "soon" };
  const dropped = await drive({ model: "claude-opus-5-5", reply: textReply, server: OPENROUTER_MESSAGES, rowHeaders });
  expect(dropped.sent.headers["x-openrouter-cache"]).toBe("true");
  expect(dropped.sent.headers["x-openrouter-cache-ttl"]).toBeUndefined();
  expect(dropped.turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.cacheControlAdjusted)).toEqual([
    expect.objectContaining({ message: unusableReplayTtlWarning("soon") }),
  ]);

  // The request names a lifetime: it replaces the configured one, so nothing was dropped and nothing is warned.
  const overridden = await drive({ model: "claude-opus-5-5", reply: textReply, server: OPENROUTER_MESSAGES, rowHeaders, responseCache: { ttlSeconds: 90 } });
  expect(overridden.sent.headers["x-openrouter-cache-ttl"]).toBe("90");
  expect(warningCodes(overridden.turn.events)).not.toContain(WARNING_CODE.cacheControlAdjusted);

  // A row that configures no lifetime sends none and warns of none.
  const unset = await drive({ model: "claude-opus-5-5", reply: textReply, server: OPENROUTER_MESSAGES, rowHeaders: { ["x-openrouter-cache"]: "true" } });
  expect(unset.sent.headers["x-openrouter-cache-ttl"]).toBeUndefined();
  expect(warningCodes(unset.turn.events)).not.toContain(WARNING_CODE.cacheControlAdjusted);

  // The control: a lifetime written as digits is the configured one and raises no warning.
  const typed = await drive({
    model: "claude-opus-5-5",
    reply: textReply,
    server: OPENROUTER_MESSAGES,
    rowHeaders: { ...rowHeaders, ["x-openrouter-cache-ttl"]: "120" },
  });
  expect(typed.sent.headers["x-openrouter-cache-ttl"]).toBe("120");
  expect(warningCodes(typed.turn.events)).not.toContain(WARNING_CODE.cacheControlAdjusted);
});

test("a request that asks for a refresh clears the replay, and one that does not sends no clear header", async () => {
  const asked = await drive({ model: "claude-opus-5-5", reply: textReply, server: OPENROUTER_MESSAGES, responseCache: { enabled: true, refresh: true } });
  expect(asked.sent.headers["x-openrouter-cache-clear"]).toBe("true");

  const plain = await drive({ model: "claude-opus-5-5", reply: textReply, server: OPENROUTER_MESSAGES, responseCache: { enabled: true } });
  expect(plain.sent.headers["x-openrouter-cache"]).toBe("true");
  expect(plain.sent.headers["x-openrouter-cache-clear"]).toBeUndefined();
});

test("a replay source id that carries the connection's key is dropped from the reported verdict, and a clean one is kept", async () => {
  const hit = { "x-openrouter-cache-status": "HIT", "x-openrouter-cache-age": "3", "x-openrouter-cache-ttl": "60" };
  const leaking = await drive({
    model: "claude-opus-5-5",
    reply: textReply,
    server: OPENROUTER_MESSAGES,
    responseCache: { enabled: true },
    headers: { ...hit, "x-openrouter-cache-source-id": "gen-sk-ant-not-a-real-key" },
  });
  expect(leaking.turn.usage.responseCache).toEqual({ status: "hit", ageSeconds: 3, ttlSeconds: 60, sourceGenerationId: null });

  const clean = await drive({
    model: "claude-opus-5-5",
    reply: textReply,
    server: OPENROUTER_MESSAGES,
    responseCache: { enabled: true },
    headers: { ...hit, "x-openrouter-cache-source-id": "gen-clean" },
  });
  expect(clean.turn.usage.responseCache).toEqual({ status: "hit", ageSeconds: 3, ttlSeconds: 60, sourceGenerationId: "gen-clean" });
});

test("the connection's own headers ride the Messages request, beside the replay controls where the row states a replay", async () => {
  const rowHeaders = { ["x-proxy-auth"]: "local-server-token" };
  const direct = await drive({ model: "claude-opus-5-5", reply: textReply, rowHeaders });
  expect(direct.sent.headers["x-proxy-auth"]).toBe("local-server-token");
  const routed = await drive({ model: "claude-opus-5-5", reply: textReply, server: OPENROUTER_MESSAGES, responseCache: { enabled: true }, rowHeaders });
  expect({ auth: routed.sent.headers["x-proxy-auth"], replay: routed.sent.headers["x-openrouter-cache"] }).toEqual({
    auth: "local-server-token",
    replay: "true",
  });
});

test("a classifier block is a filter finish with a refusal event carrying its category, and a plain end carries none", async () => {
  const { turn } = await drive({ model: "claude-fable-5-2", reply: refusalReply });
  expect(turn.finishReason).toBe("filter");
  expect(turn.stopReason).toBe("refusal");
  expect(turn.events.find((event) => event.kind === "refusal")).toMatchObject({
    kind: "refusal",
    model: "claude-fable-5-2",
    category: "cyber",
    explanation: "blocked under the Usage Policy",
    retried: false,
    fallbackModel: null,
  });

  const plain = await drive({ model: "claude-fable-5-2", reply: textReply });
  expect(plain.turn.events).toEqual([]);
});

const ASKED = "claude-opus-5.5";
const FALLBACK = "claude-sonnet-5.5";

function fallbackReply(fallbackModel: string): (model: string) => AnthropicStreamEvent[] {
  return (model) => [
    messageStart(model),
    ...textBlock(0, "ok"),
    ...messageEnd({
      stopReason: "end_turn",
      iterations: [
        { type: "message", model, ["input_tokens"]: 1000, ["output_tokens"]: 10 },
        { type: "fallback_message", model: fallbackModel, ["input_tokens"]: 1000, ["output_tokens"]: 200 },
      ],
    }),
  ];
}

test("a server-side fallback bills both iterations: their tokens sum, and each is priced at its own model's route price", async () => {
  const { turn } = await drive({ model: ASKED, reply: fallbackReply(FALLBACK) });
  // The pricing page's rates: Opus 5.5 at $4 in and $20 out per MTok for the refused attempt, Sonnet 5.5 at $2 and $10
  // for the answer.
  const asked = (1000 * 4 + 10 * 20) / 1_000_000;
  const answered = (1000 * 2 + 200 * 10) / 1_000_000;
  expect(turn.usage).toMatchObject({ tokensIn: 2000, tokensOut: 210, costProvenance: "estimated" });
  expect(turn.usage.costUsd).toBeCloseTo(asked + answered, 12);
  // Two prices billed the turn, so no single route price stands beside its total.
  expect(turn.usage.costDetails).not.toHaveProperty("pricing");
});

test("a turn whose every iteration ran on the asked model states that one route price beside its total", async () => {
  const sameModel = (model: string): AnthropicStreamEvent[] => [
    messageStart(model),
    ...textBlock(0, "ok"),
    ...messageEnd({
      stopReason: "end_turn",
      iterations: [
        { type: "message", model, ["input_tokens"]: 1000, ["output_tokens"]: 10 },
        { type: "message", model, ["input_tokens"]: 500, ["output_tokens"]: 20 },
      ],
    }),
  ];
  const { turn } = await drive({ model: ASKED, reply: sameModel });
  // Opus 5.5 at $4 in and $20 out per MTok, on both iterations.
  expect(turn.usage.costUsd).toBeCloseTo((1500 * 4 + 30 * 20) / 1_000_000, 12);
  expect(turn.usage.costDetails).toMatchObject({
    promptUsd: expect.closeTo((1500 * 4) / 1_000_000, 12),
    completionUsd: expect.closeTo((30 * 20) / 1_000_000, 12),
    pricing: { inputPerMTok: 4, outputPerMTok: 20 },
  });
});

test("a fallback turn's cache reads and writes count on every iteration and are part of its prompt", async () => {
  const cached = (model: string): AnthropicStreamEvent[] => [
    messageStart(model),
    ...textBlock(0, "ok"),
    ...messageEnd({
      stopReason: "end_turn",
      iterations: [
        { type: "message", model, ["input_tokens"]: 100, ["output_tokens"]: 10, ["cache_read_input_tokens"]: 900, ["cache_creation_input_tokens"]: 50 },
        { type: "fallback_message", model: FALLBACK, ["input_tokens"]: 100, ["output_tokens"]: 200, ["cache_read_input_tokens"]: 700 },
      ],
    }),
  ];
  const { turn } = await drive({ model: ASKED, reply: cached });
  expect(turn.usage).toMatchObject({ tokensIn: 100 + 900 + 50 + 100 + 700, tokensOut: 210, cacheReadTokens: 1600, cacheWriteTokens: 50 });
});

test("a fallback turn's cache writes are priced on every iteration at the rate of the retention its marks were sent with", async () => {
  const written = (model: string): AnthropicStreamEvent[] => [
    messageStart(model),
    ...textBlock(0, "ok"),
    ...messageEnd({
      stopReason: "end_turn",
      iterations: [
        { type: "message", model, ["input_tokens"]: 0, ["output_tokens"]: 0, ["cache_creation_input_tokens"]: 1000 },
        { type: "fallback_message", model: FALLBACK, ["input_tokens"]: 0, ["output_tokens"]: 0, ["cache_creation_input_tokens"]: 1000 },
      ],
    }),
  ];
  // The pricing page's write rates per MTok: Opus 5.5 at 5 for five minutes and 8 for an hour, Sonnet 5.5 at 2.5 and 4.
  const oneHour = await drive({ model: ASKED, reply: written, promptCache: { ...SHIPPED_PROMPT_CACHE, ttl: PROMPT_CACHE_LONG_TTL } });
  expect(oneHour.turn.usage).toMatchObject({ cacheWriteTokens: 2000, costProvenance: "estimated", costUsd: expect.closeTo(0.012, 12) });
  const fiveMinute = await drive({ model: ASKED, reply: written, promptCache: { ...SHIPPED_PROMPT_CACHE, ttl: "5m" } });
  expect(fiveMinute.turn.usage).toMatchObject({ cacheWriteTokens: 2000, costProvenance: "estimated", costUsd: expect.closeTo(0.0075, 12) });
});

test("a fallback iteration on a model the route has no price for leaves the turn's cost unrecorded, never the priced part alone", async () => {
  const { turn } = await drive({ model: ASKED, reply: fallbackReply("claude-unpriced-9") });
  expect(turn.usage).toMatchObject({
    tokensIn: 2000,
    tokensOut: 210,
    costUsd: null,
    costDetails: { unpricedReason: "no-price" },
    costProvenance: "unrecorded",
  });
  const priced = await drive({ model: ASKED, reply: fallbackReply(FALLBACK) });
  expect(priced.turn.usage.costProvenance).toBe("estimated");
});

test("a direct turn sends the temperature and top_k the user set on a model the probe measured, and none on one that refuses them", async () => {
  // Thinking off, because a thinking turn on 4.6 drops both samplers and an unset effort runs the house default.
  const honoured = await drive({ model: "claude-sonnet-4-6", reply: textReply, params: { temperature: 0.7, topK: 40, effort: "none" } });
  expect(honoured.sent.body["temperature"]).toBe(0.7);
  expect(honoured.sent.body["top_k"]).toBe(40);
  expect(warningCodes(honoured.turn.events)).not.toContain(WARNING_CODE.samplingKnobDropped);

  // Positive control: a model whose API answers 400 for both carries neither, and the turn names the drop.
  const refused = await drive({ model: "claude-opus-5-5", reply: textReply, params: { temperature: 0.7, topK: 40 } });
  expect(refused.sent.body["temperature"]).toBeUndefined();
  expect(refused.sent.body["top_k"]).toBeUndefined();
  expect(warningCodes(refused.turn.events)).toContain(WARNING_CODE.samplingKnobDropped);
});

test("a web search the provider ran stays out of the calls we run, and the next turn sends its call and result back verbatim ahead of the prose", async () => {
  const model = "claude-opus-5-5";
  const page = {
    type: "web_search_result",
    url: "https://weather.example/paris",
    title: "Paris weather",
    ["encrypted_content"]: "SEALED-PAGE",
    ["page_age"]: null,
  } as const;
  const first = await drive({
    model,
    reply: (name) => [
      messageStart(name),
      ...webSearchBlocks(0, { id: "srvtoolu_1", inputJson: '{"query":"Paris weather"}', results: [page] }),
      ...textBlock(2, "18C and clear."),
      ...messageEnd({ stopReason: "end_turn" }),
    ],
  });
  expect(first.turn.toolCalls).toBeUndefined();
  expect(first.turn.reply).toBe("18C and clear.");
  const items = present(first.turn.providerItems);
  expect(items).toMatchObject([
    { type: "tool-call", toolCallId: "srvtoolu_1", toolName: "web_search", input: '{"query":"Paris weather"}' },
    // The SDK's own rendering of the result block, which its converter maps back on the next turn.
    { type: "tool-result", toolCallId: "srvtoolu_1", toolName: "web_search", isError: false, result: [{ url: page.url, encryptedContent: "SEALED-PAGE" }] },
  ]);

  const second = await drive({
    model,
    reply: (name) => textReply(name, "Rain tomorrow."),
    history: [
      ASK,
      { role: "assistant", content: [...items.map(providerItemPart), { type: "text", text: "18C and clear." }] },
      { role: "user", content: [{ type: "text", text: "And tomorrow?" }] },
    ],
  });
  expect(assistantContent(second.sent)).toEqual([
    expect.objectContaining({ type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "Paris weather" } }),
    expect.objectContaining({ type: "web_search_tool_result", ["tool_use_id"]: "srvtoolu_1", content: [page] }),
    expect.objectContaining({ type: "text", text: "18C and clear." }),
  ]);
  expect(second.turn.events).not.toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.requestFieldDropped }));
});

/** The turn's `provider.cache` receipt, its fields parsed off the JSON line. */
function cacheReceipt(lines: readonly string[]): Record<string, unknown> | undefined {
  const line = lines.findLast((entry) => entry.includes(`"event":"${PROVIDER_CACHE_EVENT}"`));
  return line === undefined ? undefined : z.record(z.string(), z.unknown()).parse(JSON.parse(line));
}

/** The warnings a turn carried under one code, as their messages. */
function warningsOf(turn: ChatResult, code: string): readonly string[] {
  return turn.events.flatMap((event) => (event.kind === "warning" && event.code === code ? [event.message] : []));
}

test("request-wide automatic caching sends one top-level cache control in place of the system and history marks", async () => {
  const automatic = await drive({
    model: "claude-opus-5-5",
    reply: textReply,
    promptCache: { ...SHIPPED_PROMPT_CACHE, cacheSystem: false, requestAutomatic: true },
  });
  expect(automatic.sent.body["cache_control"]).toEqual({ type: "ephemeral", ttl: "5m" });
  expect(JSON.stringify(automatic.sent.body["system"])).not.toContain("cache_control");
  expect(cacheReceipt(automatic.receipts)?.["breakpointsPlaced"], "the receipt counts the request-wide control").toBe(1);
  // The control: the shipped settings mark the system block and send no top-level control.
  const marked = await drive({ model: "claude-opus-5-5", reply: textReply });
  expect(marked.sent.body).not.toHaveProperty("cache_control");
  expect(marked.sent.body["system"]).toMatchObject([{ ["cache_control"]: { type: "ephemeral" } }]);
});

test("a zero-placement turn logs no provider.cache receipt — the gate is placement, never the wire", async () => {
  const zero = await drive({ model: "claude-opus-5-5", reply: textReply, promptCache: { ...SHIPPED_PROMPT_CACHE, enabled: false } });
  expect(cacheReceipt(zero.receipts), "prompt cache off places no breakpoint, so the receipt stays silent").toBeUndefined();
});

test("a turn-scoped system cue on a model that takes the row but states no clear-at is sent without clear_at and warned as demoted", async () => {
  // A connection that states the row for a model whose curated rows state no clear-at.
  const { sent, turn } = await drive({
    model: "claude-haiku-4-5",
    reply: textReply,
    capability: generationCapability({
      turns: { assistantPrefill: false, midConversationSystem: true, historySystemRows: true, roleHandlingFloor: "slotted", explicitPromptCache: true },
    }),
    history: TURN_SCOPED_CUE,
  });
  expect(sent.body["messages"]).toMatchObject([{ role: "user" }, { role: "system" }]);
  expect(JSON.stringify(sent.body["messages"])).not.toContain("clear_at");
  expect(warningsOf(turn, WARNING_CODE.dynamicContextDemoted)).toHaveLength(1);
});

test("a turn-scoped system cue on claude-haiku-4-5 folds into the user text, because the model refuses any system row", async () => {
  // The curated Anthropic family row states no system row for it: any system row answers 400. The cached prefix keeps
  // block ends, so the fold stays its own row and the Messages converter groups the two as text blocks of one turn.
  const { sent, turn } = await drive({ model: "claude-haiku-4-5", reply: textReply, history: TURN_SCOPED_CUE });
  expect(sent.body["messages"]).toMatchObject([
    {
      role: "user",
      content: [
        { type: "text", text: "Where to?" },
        { type: "text", text: "CUE" },
      ],
    },
  ]);
  expect(JSON.stringify(sent.body["messages"])).not.toContain("clear_at");
  expect(warningsOf(turn, WARNING_CODE.historyReshapedForRoleFloor)).toHaveLength(1);
});

test("a verbosity the row states is dropped with a warning naming the wire, and a row stating none raises none", async () => {
  const stated = await drive({
    model: "claude-opus-5-5",
    reply: textReply,
    capability: generationCapability({ verbosity: ["low", "high"] }),
    params: { verbosity: "low" },
  });
  expect(warningsOf(stated.turn, WARNING_CODE.verbosityDropped)).toHaveLength(1);
  expect(JSON.stringify(stated.sent.body)).not.toContain("verbosity");
  const unstated = await drive({ model: "claude-opus-5-5", reply: textReply, capability: generationCapability(), params: {} });
  expect(warningsOf(unstated.turn, WARNING_CODE.verbosityDropped)).toEqual([]);
});

test("a prior reply's picture is not re-sent inside the assistant turn, and the drop is warned as its own prior-reply code, not as an image the model cannot see", async () => {
  const { sent, turn } = await drive({
    model: "claude-opus-5-5",
    reply: textReply,
    capability: generationCapability({ input: ["text", "image"] }),
    history: [
      { role: "user", content: [{ type: "text", text: "Draw the orb." }] },
      { role: "assistant", content: [{ type: "text", text: "Here it is." }, mediaPart({ kind: "image", url: "data:image/png;base64,aGk=" })] },
      { role: "user", content: [{ type: "text", text: "Make it bluer." }] },
    ],
  });
  expect(assistantContent(sent)).toEqual([{ type: "text", text: "Here it is." }]);
  expect(warningsOf(turn, WARNING_CODE.priorReplyMediaWithheld)).toHaveLength(1);
  expect(warningsOf(turn, WARNING_CODE.imageWithheld)).toEqual([]);
});

test("an Opus 4.5 turn with a budget and an effort sends both, and a budget alone sends no effort", async () => {
  const model = "claude-opus-4-5";
  const both = await drive({ model, reply: textReply, params: { effort: "medium", thinkingBudgetTokens: 4096, maxOutputTokens: 16_000 } });
  expect(thinkingOf(both.sent)).toEqual({ type: "enabled", ["budget_tokens"]: 4096 });
  expect(both.sent.body["output_config"]).toEqual({ effort: "medium" });

  const budgetOnly = await drive({ model, reply: textReply, params: { thinkingBudgetTokens: 4096, maxOutputTokens: 16_000 } });
  expect(thinkingOf(budgetOnly.sent)).toEqual({ type: "enabled", ["budget_tokens"]: 4096 });
  expect(budgetOnly.sent.body).not.toHaveProperty("output_config");
});

test("a Haiku 4.5 budget turn with an effort sends the budget alone and drops the effort by name", async () => {
  // Haiku 4.5 states no effort beside a budget, so a stated effort cannot reach `output_config`.
  const { sent, turn } = await drive({
    model: "claude-haiku-4-5",
    reply: textReply,
    params: { effort: "medium", thinkingBudgetTokens: 4096, maxOutputTokens: 16_000 },
  });
  expect(thinkingOf(sent)).toEqual({ type: "enabled", ["budget_tokens"]: 4096 });
  expect(sent.body).not.toHaveProperty("output_config");
  const dropped = turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.effortDropped);
  expect(dropped).toHaveLength(1);
});

test("a text file held by a URL rides as a document block with a url source", async () => {
  const notes = "https://files.example/notes.txt";
  const { sent, turn } = await drive({
    model: "claude-opus-5-5",
    reply: textReply,
    capability: generationCapability({ input: ["text", "image", "file"] }),
    history: [{ role: "user", content: [{ type: "text", text: "Summarize the notes." }, mediaPart({ kind: "file", url: notes, mediaType: PLAIN_TEXT_MIME })] }],
  });
  expect(userContent(sent)).toEqual([
    { type: "text", text: "Summarize the notes." },
    { type: "document", source: { type: "url", url: notes } },
  ]);
  expect(turn.reply).toBe("ok");
});

test("a task budget extra rides output_config under its beta, and a malformed or unsupported extra drops by name", async () => {
  const { sent, turn } = await drive({
    model: "claude-haiku-4-5",
    reply: textReply,
    extras: { taskBudget: { type: "tokens", total: 20_000 }, inferenceGeo: "mars", speed: "fast" },
  });
  expect(sent.body["output_config"]).toMatchObject({ ["task_budget"]: { type: "tokens", total: 20_000 } });
  expect(sent.headers["anthropic-beta"]).toContain("task-budgets-2026-03-13");
  expect(sent.body).not.toHaveProperty("inference_geo");
  expect(sent.body).not.toHaveProperty("speed");
  const ignored = turn.events.flatMap((event) =>
    event.kind === "warning" && event.code === WARNING_CODE.customParametersIgnored && event.key !== undefined ? [event.key] : [],
  );
  expect(ignored.toSorted((left, right) => left.localeCompare(right))).toEqual(["inferenceGeo", "speed"]);
});

const INTERLEAVED_BETA = "interleaved-thinking-2025-05-14";
test("a tool turn on a budget-thinking Claude model asks for interleaved thinking, so it thinks between calls", async () => {
  const budget = await drive({ model: "claude-haiku-4-5-20251001", reply: textReply, params: { effort: "high" }, tools: [WEATHER] });
  expect(budget.sent.body["thinking"]).toMatchObject({ type: "enabled" });
  expect(budget.sent.headers["anthropic-beta"] ?? "").toContain(INTERLEAVED_BETA);
  // Controls: the same model without tools, and an adaptive model with them, which interleaves on its own.
  const untooled = await drive({ model: "claude-haiku-4-5-20251001", reply: textReply, params: { effort: "high" } });
  expect(untooled.sent.headers["anthropic-beta"] ?? "").not.toContain(INTERLEAVED_BETA);
  const adaptive = await drive({ model: "claude-opus-4-8", reply: textReply, params: { effort: "high" }, tools: [WEATHER] });
  expect(adaptive.sent.headers["anthropic-beta"] ?? "").not.toContain(INTERLEAVED_BETA);
});

test.for(
  ["claude-opus-4-6", "claude-sonnet-4-6"].flatMap((model) =>
    (["low", "medium", "high", "max"] as const satisfies readonly EffortLevel[]).map((effort) => ({ model, effort })),
  ),
)("$model at effort $effort sends adaptive thinking and that effort, max included", async ({ model, effort }) => {
  const { sent, turn } = await drive({ model, reply: textReply, params: { effort } });
  expect(thinkingOf(sent)).toMatchObject({ type: "adaptive" });
  expect(sent.body["output_config"]).toEqual({ effort });
  expect(turn.appliedEffort).toBe(effort);
});

test("Mythos Preview sends a medium effort as asked, where its row once listed max alone and moved it up", async () => {
  const { sent, turn } = await drive({ model: "claude-mythos-preview", reply: textReply, params: { effort: "medium" } });
  expect(sent.body["output_config"]).toEqual({ effort: "medium" });
  expect(turn.appliedEffort).toBe("medium");
});

test("a hidden display keeps a signed thinking block's provenance for the tool loop and blanks its text", async () => {
  const { turn } = await drive({
    model: "claude-opus-5-5",
    reply: thinkingToolReply,
    tools: [WEATHER],
    params: { effort: "high", thinkingDisplay: "omitted" },
  });
  expect(turn.reasoning).toBe("");
  expect(turn.reasoningParts).toEqual([{ type: "reasoning", text: "", meta: { anthropic: { signature: SIGNATURE } } }]);
  const shown = await drive({
    model: "claude-opus-5-5",
    reply: thinkingToolReply,
    tools: [WEATHER],
    params: { effort: "high", thinkingDisplay: "summarized" },
  });
  expect(shown.turn.reasoningParts).toEqual([{ type: "reasoning", text: THINKING, meta: { anthropic: { signature: SIGNATURE } } }]);
});
