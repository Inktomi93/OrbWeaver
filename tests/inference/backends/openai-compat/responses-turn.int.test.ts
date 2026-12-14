// The `/responses` protocol turn, read at the real fetch seam: the exact body the SDK + runner build,
// the stateless-send ruling (`store: false`), the SDK catalog gap that drops `reasoning.effort` for every
// off-catalog model id (closed by the shapeBody injection — a red without it), the structured plan's
// strict flag beating the SDK's default-on strictness, and the raw-reasoning dialect rewrite.
// @subject packages/inference/src/backends/openai-compat/responses.ts
import { mintToolCallId } from "@orb/contracts/chat";
import type { ProviderId } from "@orb/contracts/inference";
import {
  declaredCapabilitySchema,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  providerIdSchema,
  VLLM_PROVIDER_ID,
  WARNING_CODE,
} from "@orb/contracts/inference";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatEvent, ChatHistoryMessage, ChatResult, ChatTool, Resolved, SentIntent } from "@orb/inference";
import { mediaPart, ProviderError, providerItemPart, reasoningPart } from "@orb/inference";
import type { JsonObject } from "@orb/kit/json";
import { jsonObjectSchema, jsonValueSchema } from "@orb/kit/json";
import { projectJsonSchema, toolInputOf } from "@orb/kit/json-schema";
import { nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest, ResponsesReply } from "@orb/testkit/node/helpers";
import { openAiResponsesServer, recordRequest, SLEEP_PROBE_SUFFIX, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import {
  PROVIDER_CACHE_EVENT,
  PROVIDER_CACHE_SYSTEM_DYNAMIC_EVENT,
  PROVIDER_CAPABILITY_EVENT,
  PROVIDER_SAMPLING_EVENT,
  PROVIDER_UNMODELLED_EVENT,
} from "#inference/backends/http/provider-log.ts";
import { REPLAY_DROP_FIELD } from "#inference/contract/compose.ts";
import { INVALID_ENCRYPTED_CONTENT_CODE } from "#inference/contract/wire-vocabulary.ts";
import { createRuntimeRoot, generationCapability, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

type Connection = Omit<Parameters<typeof wireConnection<"chat">>[1], "task">;

const SYSTEM_TEXT = "You are a fixture.";
const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };
const MID_SYSTEM: ChatHistoryMessage = { role: "system", content: "Answer tersely." };

// The deepseek row is the fixture provider (the revival's first served row): its features carry
// `effort: "reasoning_effort"` and the raw-reasoning dialect. Tests that script SDK-native summary
// events narrow the dialect per-connection; the dialect test lets the row's own feature ride.
const DEEPSEEK: ProviderId = providerIdSchema.parse("deepseek");

// Wire-body arms read through schemas, not narrowing `as` (the recorded body is parsed JsonValue): an
// assertion that lies about the wire would sail past the expectations; a parse throws on the wrong shape.
const rolesArray = z.array(z.object({ role: z.string(), content: z.unknown() }));
const formatArm = z.object({ format: z.record(z.string(), jsonValueSchema) });
const wireSchema = z.object({ required: z.array(z.string()), properties: z.record(z.string(), z.record(z.string(), jsonValueSchema)) });
const toolsArray = z.array(z.object({ name: z.string(), type: z.string().optional() }));
const reasoningArmSchema = z.object({ reasoning: z.object({ effort: z.string().optional(), mode: z.string().optional() }).optional() });

// The vendor's raw-reasoning delta event type, named once for the tape arms below.
const DELTA_FRAME_TYPE = "response.reasoning_text.delta";

// MEASURED vendor form (deepseek-v4-pro, 2026-11-17): `response.reasoning_text.delta/done` frames the SDK's chunk
// union never models. vLLM's `/responses` streaming emits the same pair (`streaming_events.py`,
// `ResponseReasoningTextDeltaEvent`), never a `reasoning_summary_*` event. The item-add frames keep the SDK's arm
// fields; the extra vendor keys (`status`, `content`) ride zod's strip — the fact that matters is the missing type.
const RAW_REASONING_FRAMES = [
  { type: "response.created", response: { id: "resp-raw", ["created_at"]: 1, model: "m" } },
  { type: "response.output_item.added", ["output_index"]: 0, item: { type: "reasoning", id: "rs-1", status: "in_progress" } },
  { type: DELTA_FRAME_TYPE, ["item_id"]: "rs-1", ["output_index"]: 0, ["content_index"]: 0, delta: "Thinking " },
  { type: DELTA_FRAME_TYPE, ["item_id"]: "rs-1", ["output_index"]: 0, ["content_index"]: 0, delta: "hard." },
  { type: "response.reasoning_text.done", ["item_id"]: "rs-1", ["output_index"]: 0, ["content_index"]: 0, text: "Thinking hard." },
  { type: "response.output_item.done", ["output_index"]: 0, item: { type: "reasoning", id: "rs-1", status: "completed" } },
  { type: "response.output_item.added", ["output_index"]: 1, item: { type: "message", id: "msg-1" } },
  { type: "response.output_text.delta", ["item_id"]: "msg-1", ["output_index"]: 1, delta: "391" },
  { type: "response.output_item.done", ["output_index"]: 1, item: { type: "message", id: "msg-1" } },
  { type: "response.completed", response: { id: "resp-raw", ["created_at"]: 1, model: "m", usage: { ["input_tokens"]: 10, ["output_tokens"]: 5 } } },
];

/** Narrow a rejected turn to its ProviderError; anything else is a failure of the test's premise. */
function providerRejection(error: unknown): ProviderError {
  if (!(error instanceof ProviderError)) {
    throw new Error("the turn rejected with a non-provider failure", { cause: error });
  }
  return error;
}

/** A rejection arm's send must have REJECTED; a resolved send means the tape premise fell over, and
 *  reading `.kind` off it would assert on a field that does not exist. */
function rejectedTurn(result: ProviderError | Sent, label: string): ProviderError {
  if (!(result instanceof ProviderError)) {
    throw new Error(`${label}: expected a ProviderError rejection, but the turn resolved (stopReason ${result.turn.stopReason})`);
  }
  return result;
}

interface Sent {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: RecordedRequest["body"];
  readonly connectionId: Resolved["connectionId"];
  readonly turn: ChatResult;
  readonly events: readonly ChatEvent[];
  /** The root ring's log lines at turn end — the `provider.*` receipts ride them at debug level. */
  readonly receipts: readonly string[];
}

/** One `/responses` turn against a scripted endpoint; what the endpoint received and what the turn reported. */
async function send(
  row: Partial<Connection> = {},
  options: {
    readonly reply?: ResponsesReply;
    readonly params?: SentIntent;
    readonly history?: readonly ChatHistoryMessage[];
    readonly responseFormat?: ResponseFormat;
    readonly tools?: ChatTool[];
    readonly fetch?: typeof fetch;
    readonly prefillReasoning?: string;
    /** The per-turn half of the system prompt. */
    readonly dynamicSystem?: string;
    /** The static half of the system prompt; unset is {@link SYSTEM_TEXT}. */
    readonly staticSystem?: string;
  } = {},
): Promise<Sent> {
  const recorded: RecordedRequest[] = [];
  const customFetch = options.fetch;
  const reply = options.reply ?? ({ kind: "text", text: "Here you go." } as const);
  using server = openAiResponsesServer(recorded, () => reply);
  // A custom fetch (the raw-dialect tape) still gets its requests captured into the same record.
  const providerFetch =
    customFetch === undefined
      ? server.execute
      : async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
          recorded.push(await recordRequest(input, init));
          return await customFetch(input, init);
        };
  await using root = await createRuntimeRoot({ providerFetch, logLevel: "debug" });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: DEEPSEEK,
    model: "deepseek-v4-pro",
    api: "responses",
    capability: generationCapability(),
    declaredFeatures: { responsesReasoningStream: "summary" },
    ...row,
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: options.params ?? {},
    systemPrompt: { static: options.staticSystem ?? SYSTEM_TEXT, dynamic: options.dynamicSystem ?? "" },
    history: options.history ?? [USER_LINE],
    ...(options.responseFormat === undefined ? {} : { responseFormat: options.responseFormat }),
    ...(options.tools === undefined ? {} : { tools: options.tools, toolChoice: { type: "auto" as const } }),
    ...(options.prefillReasoning === undefined ? {} : { prefillReasoning: options.prefillReasoning }),
  });
  // A custom fetch also records the sleep probe a vLLM row reads before the turn, so the turn's request is the one to
  // `/responses`.
  const first = recorded.find((request) => new URL(request.url).pathname.endsWith("/responses"));
  if (first === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return {
    url: first.url,
    headers: first.headers,
    body: first.body,
    connectionId: connection.connectionId,
    turn,
    events: turn.events,
    receipts: root.observability.logLines(1000),
  };
}

test("system rows ride in place on this protocol — leading AND mid-conversation, as `system` role items", async () => {
  // The turns cells' claim (MEASURED 2026-11-17: a `system` row mid-`input` answers 200): the floor says
  // the model may take system rows anywhere, so the transport must actually place them there.
  const turnCap = generationCapability({
    turns: { assistantPrefill: false, midConversationSystem: true, historySystemRows: true, roleHandlingFloor: "none", explicitPromptCache: false },
  });
  const sent = await send({ capability: turnCap }, { history: [USER_LINE, MID_SYSTEM, { role: "user", content: [{ type: "text", text: "And again." }] }] });
  const input = rolesArray.parse(sent.body["input"]);
  expect(input.map((item) => item.role)).toEqual(["system", "user", "system", "user"]);
  expect(input[2]?.content).toContain("Answer tersely.");
});

test("a plain turn POSTs a stateless body to <base>/v1/responses and folds the terminal receipt", async () => {
  const sent = await send({}, { params: { maxOutputTokens: 1024 } satisfies SentIntent, reply: { kind: "text", text: "Here you go.", cachedTokens: 384 } });
  // The deepseek row's own base URL is fixed (an apiKey row may not name one), so this also pins that
  // `responsesModelFor` hangs `/responses` off the row's versioned root, not a re-derived path.
  expect(sent.url).toBe("https://api.deepseek.com/v1/responses");
  expect(sent.headers["authorization"]).toBe(`Bearer ${RUNTIME_KEY}`);
  expect(sent.body["model"]).toBe("deepseek-v4-pro");
  expect(sent.body["store"]).toBe(false);
  expect(sent.body["stream"]).toBe(true);
  expect(sent.body["max_output_tokens"]).toBe(1024);
  const input = rolesArray.parse(sent.body["input"]);
  expect(input.map((item) => item.role)).toEqual(["system", "user"]);
  expect(sent.turn.reply).toBe("Here you go.");
  expect(sent.turn.finishReason).toBe("stop");
  expect(sent.turn.generationId).toBe("resp-1");
  expect(sent.turn.usage.tokensIn).toBe(10);
  expect(sent.turn.usage.tokensOut).toBe(5);
  // The terminal `response.completed` usage carries the cache receipt (no `[DONE]`, no extra read).
  expect(sent.turn.usage.cacheReadTokens).toBe(384);
});

test("an effort request rides `reasoning.effort` despite the SDK catalog — the body seam injects what the converter drops", async () => {
  const sent = await send({}, { params: { effort: "medium" } satisfies SentIntent, reply: { kind: "text", text: "Medium." } });
  // `deepseek-v4-pro` is off `@ai-sdk/openai`'s own regex catalog, so the converter gates the whole
  // `reasoning` arm off the body; the shapeBody seam writes it back (red without the injection).
  expect(sent.body["reasoning"]).toEqual({ effort: "medium" });
  expect(sent.turn.appliedEffort).toBe("medium");

  // No effort to spell (reasoning off at the capability) ⇒ no reasoning arm at all — the model rides its default.
  const bare = await send({ capability: generationCapability({ reasoning: { mode: "none", enabled: false } }) }, { reply: { kind: "text", text: "Default." } });
  expect(bare.body).not.toHaveProperty("reasoning");
  expect(bare.turn.appliedEffort).toBeNull();
});

test("samplers the Responses body does not model drop loudly under their own knob name; temperature rides", async () => {
  // The capability exposes topK, so the funnel resolves it and only the route rule can drop it.
  const capability = generationCapability({ sampling: { temperature: { min: 0, max: 1 }, topK: { min: 1, max: 100 } } });
  const sent = await send({ capability }, { params: { temperature: 0.7, topK: 40 } satisfies SentIntent });
  expect(sent.body["temperature"]).toBe(0.7);
  expect(sent.body).not.toHaveProperty("top_k");
  const dropped = sent.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped ? [event.knob] : []));
  expect(dropped, "the route's drop names the knob the receipt reports").toEqual(["topK"]);
  const sampling = lastReceipt(sent.receipts, PROVIDER_SAMPLING_EVENT);
  expect(sampling["dropped"]).toContainEqual(expect.objectContaining({ knob: "topK" }));
});

test("OpenRouter's Responses route sends top_k and both penalties in the body, where the SDK would drop them", async () => {
  const range = { min: -2, max: 2 };
  const capability = generationCapability({
    sampling: { temperature: { min: 0, max: 2 }, topK: { min: 1, max: 100 }, frequencyPenalty: range, presencePenalty: range },
  });
  const params = { temperature: 0.7, topK: 5, frequencyPenalty: 0.1, presencePenalty: 0.2 } satisfies SentIntent;
  const sent = await send({ providerId: OPENROUTER_PROVIDER_ID, model: "openai/gpt-oss-20b", capability, declaredFeatures: {} }, { params });
  expect({
    temperature: sent.body["temperature"],
    topK: sent.body["top_k"],
    frequencyPenalty: sent.body["frequency_penalty"],
    presencePenalty: sent.body["presence_penalty"],
  }).toEqual({ temperature: 0.7, topK: 5, frequencyPenalty: 0.1, presencePenalty: 0.2 });
  const dropped = sent.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped ? [event.knob] : []));
  expect(dropped).toEqual([]);
});

// vLLM's `/v1/responses` request has no `bad_words` field (`ResponsesRequest` in vllm `entrypoints/openai/responses/protocol.py`
// at 19d5513c311412275c2e054e2ed4221a8f93c1a1), so a phrase ban on that route is a named drop, and the turn names the chat
// route of the same server, which carries it.
test("a vLLM phrase ban on /responses drops by name, and the turn names the chat route that carries it", async () => {
  const capability = generationCapability({ sampling: { bannedStrings: true } });
  const sent = await send(
    { providerId: VLLM_PROVIDER_ID, model: "Qwen/Qwen3-32B", capability, declaredFeatures: {} },
    { params: { bannedStrings: ["Elara"] } },
  );
  expect(sent.body).not.toHaveProperty("bad_words");
  const warnings = sent.events.flatMap((event) => (event.kind === "warning" ? [event] : []));
  expect(warnings.flatMap((warning) => (warning.code === WARNING_CODE.samplingKnobDropped ? [warning.knob] : []))).toEqual(["bannedStrings"]);
  expect(warnings.flatMap((warning) => (warning.code === WARNING_CODE.pinnedRouteFellBack ? [warning.autoApi] : []))).toEqual(["chat-completions"]);
});

// Claude on OpenRouter's Responses route, on its curated facts: the declaration states the kind alone.
const OPENROUTER_CLAUDE: Connection = {
  providerId: OPENROUTER_PROVIDER_ID,
  model: "anthropic/claude-haiku-5.5",
  declared: declaredCapabilitySchema.parse({ kind: "generation" }),
};

test("Claude on OpenRouter's Responses route sends its stop sequences in the body, where the SDK would drop them", async () => {
  const sent = await send(OPENROUTER_CLAUDE, { params: { stop: ["PELICAN"] } satisfies SentIntent });
  expect(sent.body["stop"]).toEqual(["PELICAN"]);
  const dropped = sent.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.sdkUnsupportedSetting ? [event.message] : []));
  expect(dropped).toEqual([]);
});

test("Claude on OpenRouter's Responses route marks its cached system prefix with prompt_cache_breakpoint", async () => {
  const sent = await send(OPENROUTER_CLAUDE);
  const input = rolesArray.parse(sent.body["input"]);
  expect(JSON.stringify(input[0])).toContain('"prompt_cache_breakpoint"');
  expect(JSON.stringify(sent.body)).not.toContain('"cache_control"');
});

// A breakpoint route whose model caches nothing under its minimum leaves a system prefix that short unmarked, as the chat
// route does; a breakpoint there would buy nothing.
test("a breakpoint route leaves a system prefix under the model's cache minimum unmarked, and marks one past it", async () => {
  const minimum = 1024;
  const capability = generationCapability({
    turns: {
      assistantPrefill: false,
      midConversationSystem: true,
      historySystemRows: true,
      roleHandlingFloor: "none",
      explicitPromptCache: true,
      promptCacheFormat: "openai-breakpoint",
      promptCacheDefaultEnabled: true,
      cacheMinTokens: minimum,
    },
  });
  const short = await send({ capability });
  expect(JSON.stringify(short.body["input"])).not.toContain('"prompt_cache_breakpoint"');
  // The control: the same route with a system prefix past the minimum marks it.
  const long = await send({ capability }, { staticSystem: `${SYSTEM_TEXT} `.repeat(minimum) });
  expect(JSON.stringify(rolesArray.parse(long.body["input"])[0])).toContain('"prompt_cache_breakpoint"');
});

// The Responses converter has no media part for an assistant item, so a prior reply's picture leaves the history with
// the prior-reply warning, never silently.
test("a prior reply's picture is withheld from the assistant item with the prior-reply warning, and a text-only reply raises none", async () => {
  const pictured: ChatHistoryMessage[] = [
    { role: "user", content: [{ type: "text", text: "Draw the orb." }] },
    { role: "assistant", content: [{ type: "text", text: "Here it is." }, mediaPart({ kind: "image", url: "data:image/png;base64,aGk=" })] },
    { role: "user", content: [{ type: "text", text: "Make it bluer." }] },
  ];
  const withheldOf = (events: readonly ChatEvent[]): number =>
    events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.priorReplyMediaWithheld).length;
  const sent = await send({ capability: generationCapability({ input: ["text", "image"] }) }, { history: pictured });
  expect(JSON.stringify(sent.body["input"])).not.toContain("aGk=");
  expect(withheldOf(sent.events)).toBe(1);
  // The control: the same history with a text-only reply warns nothing.
  const plain = await send(
    { capability: generationCapability({ input: ["text", "image"] }) },
    { history: pictured.map((message) => (message.role === "assistant" ? { role: "assistant", content: [{ type: "text", text: "Here it is." }] } : message)) },
  );
  expect(withheldOf(plain.events)).toBe(0);
});

// A marking route splits the system prompt on this protocol as on chat: the static half is an `input` row of its own and
// carries the marker, the per-turn half follows as a row without one, so the cached prefix stays the static half.
test("Claude on OpenRouter's Responses route with a per-turn system half marks the static half alone and logs no unmarked system block", async () => {
  const dynamic = await send(OPENROUTER_CLAUDE, { dynamicSystem: "It is dusk." });
  const rows = rolesArray.parse(dynamic.body["input"]);
  const [first, second] = rows.filter((item) => item.role === "system");
  expect(rows.filter((item) => item.role === "system")).toHaveLength(2);
  expect(JSON.stringify(first)).toContain(SYSTEM_TEXT);
  expect(JSON.stringify(first)).toContain('"prompt_cache_breakpoint"');
  expect(JSON.stringify(second)).toContain("It is dusk.");
  expect(JSON.stringify(second)).not.toContain('"prompt_cache_breakpoint"');
  expect(JSON.stringify(second)).not.toContain(SYSTEM_TEXT);
  expect(nonEmpty(dynamic.receipts).some((line) => line.includes(PROVIDER_CACHE_SYSTEM_DYNAMIC_EVENT))).toBe(false);

  // The control: a turn with no per-turn half sends one marked system row, so the split is what a per-turn half adds.
  const plain = await send(OPENROUTER_CLAUDE);
  const single = rolesArray.parse(plain.body["input"]).filter((item) => item.role === "system");
  expect(single).toHaveLength(1);
  expect(JSON.stringify(single[0])).toContain('"prompt_cache_breakpoint"');
});

// A route in automatic prefix-cache mode places no marker, and the vendor matches the prefix on the first bytes of the
// system row, so the joined row keeps the static half first and nothing is split or warned about.
test("a Responses route that places no cache marker sends the system halves as one row and logs no unmarked system block", async () => {
  const sent = await send({}, { dynamicSystem: "It is dusk." });
  const system = rolesArray.parse(sent.body["input"]).filter((item) => item.role === "system");
  expect(system).toHaveLength(1);
  expect(JSON.stringify(system[0])).toContain(`${SYSTEM_TEXT}\\n\\nIt is dusk.`);
  expect(JSON.stringify(sent.body)).not.toContain("prompt_cache_breakpoint");
  expect(nonEmpty(sent.receipts).some((line) => line.includes(PROVIDER_CACHE_SYSTEM_DYNAMIC_EVENT))).toBe(false);
  // The receipt's own gate: this route places no marker, so its zero-placement turn logs no cache receipt.
  expect(
    nonEmpty(sent.receipts).some((line) => line.includes(`"event":"${PROVIDER_CACHE_EVENT}"`)),
    "no placement, no receipt",
  ).toBe(false);
});

test("Claude's raw reasoning frames on OpenRouter's Responses route fold onto reasoning deltas, beside its upstream echo frame", async () => {
  // The echo OpenRouter sends after the envelope when the body asks for it (live): the capture's, never the turn's.
  const debug = { type: "response.debug", debug: { ["echo_upstream_body"]: { model: "claude-haiku-5-5" } } };
  const [created, ...rest] = RAW_REASONING_FRAMES;
  const folded = await send(OPENROUTER_CLAUDE, { fetch: frameTape([...(created === undefined ? [] : [created]), debug, ...rest]) });
  expect(folded.turn.reasoning).toBe("Thinking hard.");
  expect(folded.turn.reply).toBe("391");
  expect(folded.events).not.toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.unmodelledWireField }));
});

test("the structured plan's strict flag rides explicitly — strict on default-on, off when the row declines to force it", async () => {
  const format: ResponseFormat = { name: "report", schema: projectJsonSchema(z.object({ mood: z.string(), note: z.string().optional() })) };
  const capability = generationCapability({
    output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], structuredLimits: { maxOptionalProps: 0 }, modalities: ["text"] },
  });

  const strict = await send({ capability }, { responseFormat: format, reply: { kind: "text", text: '{"mood":"glad","note":null}' } });
  const arm = formatArm.parse(strict.body["text"]);
  expect(arm.format["type"]).toBe("json_schema");
  expect(arm.format["name"]).toBe("report");
  // The SDK default is strict `true` anyway, but the PLAN states it — and the plan's strict-compatible
  // scrub has already projected the optional `note` to required-with-null (the vendor's grammar rule).
  expect(arm.format["strict"]).toBe(true);
  const schema = wireSchema.parse(arm.format["schema"]);
  expect(schema.required).toContain("note");
  expect(schema.properties["note"]).toHaveProperty("anyOf");
  // The scripted reply carries the projection's `note: null`; the plan's `nullMeansAbsent` decode drops
  // it back to absent, so the caller sees the schema-shaped object it declared, not the wire's padding.
  expect(strict.turn.reply).toBe('{"mood":"glad"}');

  // A non-strict mode is where the SDK default bites: the plan says no strictness (`STRICT_FORMAT_MODES`
  // is mode-keyed, not feature-keyed — `strict-compatible` and `guided-decoding` are the strict pair), and
  // the SDK's `strictJsonSchema ?? true` would lie to the grammar unless the runner states the plan's
  // flag — so the body must carry `strict: false`. The deepseek cell's `maxOptionalProps: 0` is its own
  // strict-grammar rule, so this connection restates its ceilings like an admin row would.
  const permissive = generationCapability({
    output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], structuredLimits: { maxOptionalProps: 8 }, modalities: ["text"] },
  });
  const advisory = await send(
    { capability: permissive, declaredFeatures: { responsesReasoningStream: "summary", structuredMode: "hosted-common" } },
    { responseFormat: format, reply: { kind: "text", text: '{"mood":"glad"}' } },
  );
  expect(formatArm.parse(advisory.body["text"]).format["strict"]).toBe(false);
});

test("a tool round sends the tool and returns the call with the vendor's own call id", async () => {
  const sent = await send(
    {},
    {
      tools: [
        {
          type: "function",
          name: "get_weather",
          description: "Weather for a city.",
          inputSchema: present(toolInputOf({ type: "object", properties: { city: { type: "string" } }, required: ["city"] })),
        },
      ],
      reply: { kind: "tool-call", name: "get_weather", arguments: '{"city":"Oslo"}' },
    },
  );
  const tools = toolsArray.parse(sent.body["tools"]);
  expect(tools[0]?.name).toBe("get_weather");
  expect(sent.turn.toolCalls?.[0]).toMatchObject({ toolCallId: "call-1", name: "get_weather" });
  expect(JSON.stringify(sent.turn.toolCalls?.[0]?.arguments)).toContain("Oslo");
});

// The tool channel: a turn whose tools rode and drew no call reports none called, and a turn that offered none reports
// no channel, so a consumer waiting on a call can tell a quiet model from tools that never reached it.
test("a prose reply states an empty tool channel when tools rode and no channel when none were offered", async () => {
  const tool: ChatTool = {
    type: "function",
    name: "get_weather",
    description: "Weather for a city.",
    inputSchema: present(toolInputOf({ type: "object", properties: { city: { type: "string" } }, required: ["city"] })),
  };
  const offered = await send({}, { tools: [tool] });
  expect(toolsArray.parse(offered.body["tools"])).toHaveLength(1);
  expect(offered.turn.toolCalls).toEqual([]);
  const plain = await send();
  expect(plain.turn.toolCalls).toBeNull();
});

test("the row's raw-reasoning dialect folds onto reasoning deltas; another spelling refuses the raw frames by name", async () => {
  // The vendor form the SDK's chunk union never models; the tape is shared with the vLLM row's own case below.
  const frames = RAW_REASONING_FRAMES;
  const rawFetch: typeof fetch = () => {
    const sse = frames.map((f) => `event: ${f.type}\ndata: ${JSON.stringify(f)}\n\n`).join("");
    return Promise.resolve(new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } }));
  };
  // The row's own feature (`responsesReasoningStream: "text"`) rides — an empty declared override keeps it.
  const folded = await send({ declaredFeatures: {} }, { fetch: rawFetch, params: { effort: "medium" } satisfies SentIntent });
  expect(folded.turn.reasoning).toBe("Thinking hard.");
  expect(folded.turn.reply).toBe("391");
  expect(folded.turn.appliedEffort).toBe("medium");
  // The effort injection survived the dialect path too.
  expect(folded.body["reasoning"]).toEqual({ effort: "medium" });

  // The SAME bytes on a connection pinned to the summary spelling: that row declared no fold, so the guard
  // refuses the raw spelling BY NAME. The old runner left these frames to the SDK catch-all and resolved the
  // turn with empty reasoning — the silent drop this guard exists to end. A resolved turn here means the
  // refusal stopped happening, so the case fails instead of reading an empty string as success.
  const refusedRaw = rejectedTurn(
    await send({ declaredFeatures: { responsesReasoningStream: "summary" } }, { fetch: rawFetch }).catch(providerRejection),
    "raw frames on a summary row",
  );
  expect(refusedRaw.kind).toBe("invalid");
  expect(refusedRaw.message).toContain(`"${DELTA_FRAME_TYPE}"`);
  expect(refusedRaw.message).toMatch(/declares no responsesReasoningStream "text"/u);

  // The SSE spec makes the post-`data:` space OPTIONAL and both line endings LEGAL (WHATWG §9.2.5/§9.2.6):
  // a conformant vendor or a rewriting proxy may send either, and reasoning must survive both. The
  // measured DeepSeek form is LF with spaces — these arms cover the rest of the legal dialect surface.
  for (const [spelling, render] of [
    ["no-space data lines", (f: { type: string }): string => `event: ${f.type}\ndata:${JSON.stringify(f)}\n\n`],
    ["CRLF lines", (f: { type: string }): string => `event: ${f.type}\r\ndata: ${JSON.stringify(f)}\r\n\r\n`],
  ] as const) {
    const variant = await send(
      { declaredFeatures: {} },
      {
        fetch: () => Promise.resolve(new Response(frames.map((f) => render(f)).join(""), { status: 200, headers: { "content-type": "text/event-stream" } })),
        params: { effort: "medium" } satisfies SentIntent,
      },
    );
    expect(variant.turn.reasoning, `reasoning lost on the ${spelling} spelling`).toBe("Thinking hard.");
    expect(variant.turn.reply, `reply lost on the ${spelling} spelling`).toBe("391");
  }

  // An OVER-cap frame delivered ATOMICALLY still folds whole: the boundary loop reads a single chunk to
  // completion before the cap is ever consulted (`sseFrameTransform` in packages/inference/src/backends/http/sse.ts), so the
  // 1.2 MB delta never faces buffering pressure — the giant delta arrives folded end to end. The cap only
  // bites when bytes arrive in pieces, which is what the next arm delivers.
  const giant = "G".repeat(1_200_000);
  const giantBody = frames
    .map((f) => ("delta" in f && f.type === DELTA_FRAME_TYPE && f.delta === "Thinking " ? { ...f, delta: giant } : f))
    .map((f) => `event: ${f.type}\ndata: ${JSON.stringify(f)}\n\n`)
    .join("");
  const atomic = await send(
    { declaredFeatures: {} },
    { fetch: () => Promise.resolve(new Response(giantBody, { status: 200, headers: { "content-type": "text/event-stream" } })) },
  );
  expect(atomic.turn.reasoning.length, "the atomic-delivery giant delta did not fold whole").toBe(giant.length + "hard.".length);
  expect(atomic.turn.reply).toBe("391");

  // The cap under REAL streaming: a frame larger than the 1 MiB buffer can only be withheld past the cap
  // when the bytes arrive in pieces (a single chunk is drained by the frame loop before the cap is ever
  // consulted — an unchunked tape measures nothing). Delivered in 64 KiB chunks the giant frame crosses the
  // cap unframed, and the arm pins the OUTCOME that is this cap's whole contract: graceful degradation — the
  // stream survives, the named frames still fold, the over-cap delta is lost (the vendor's raw
  // `reasoning_text.delta` name is what the SDK's catch-all drops) and `hard.` (later, under-cap) is not.
  // Whether the withheld bytes pass through byte-identical is the sse.ts header claim; this
  // test asserts the turn-level degradation, not the byte equality.
  const chunkedTape: typeof fetch = () => {
    const bytes = new TextEncoder().encode(giantBody);
    let offset = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller): void {
        if (offset >= bytes.length) {
          controller.close();
          return;
        }
        controller.enqueue(bytes.slice(offset, offset + 65_536));
        offset += 65_536;
      },
    });
    return Promise.resolve(new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }));
  };
  const overflowed = await send({ declaredFeatures: {} }, { fetch: chunkedTape });
  expect(overflowed.turn.reasoning, "the over-cap delta folded — the cap never fired on a chunked stream").toBe("hard.");
  expect(overflowed.turn.reply).toBe("391");

  const accTape: typeof fetch = () =>
    Promise.resolve(
      new Response(
        frames
          .map((f) =>
            "delta" in f && f.type === DELTA_FRAME_TYPE && f.delta === "hard."
              ? `event: ${f.type}\ndata: ${JSON.stringify({ ...f, delta: "Multi-" })}\ndata: ${JSON.stringify(f)}\n\n`
              : `event: ${f.type}\ndata: ${JSON.stringify(f)}\n\n`,
          )
          .join(""),
        { status: 200, headers: { "content-type": "text/event-stream" } },
      ),
    );
  // Multi-line `data:` accumulation is a frame the dialect does not name: rewriting the first line only
  // would corrupt it, so it rides untouched (byte-identical) in BOTH spellings — the guard has no legal way
  // to name a frame it cannot parse, and refusing it would manufacture a failure the vendor did not send.
  // MEASURED here: the SDK parses EVERY frame's payload, so the accumulated JSON pair surfaces as a
  // ProviderError — the #758 policy (a malformed data line is a protocol error the caller sees), not a
  // silent drop. The guarded-spelling arm uses an allowlisted frame type so the raw-spelling refusal above
  // cannot shadow it: the failure it reports is the SDK's parse error, not the guard's own class.
  const surfaced = await send({ declaredFeatures: {} }, { fetch: accTape }).catch(providerRejection);
  expect(rejectedTurn(surfaced, "multi-line accumulation").kind).toBe("invalid");
  expect(rejectedTurn(surfaced, "multi-line accumulation").retryable).toBe(false);
  expect(rejectedTurn(surfaced, "multi-line accumulation").message).toMatch(/JSON parsing failed/);
  const guardedAccTape: typeof fetch = () =>
    Promise.resolve(
      new Response(
        `event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", ["item_id"]: "msg-1", ["output_index"]: 0, delta: "A" })}\ndata: ${JSON.stringify({ type: "response.output_text.delta", ["item_id"]: "msg-1", ["output_index"]: 0, delta: "B" })}\n\n`,
        { status: 200, headers: { "content-type": "text/event-stream" } },
      ),
    );
  const untouched = await send({ declaredFeatures: { responsesReasoningStream: "summary" } }, { fetch: guardedAccTape }).catch(providerRejection);
  expect(rejectedTurn(untouched, "guarded-spelling repeat").kind).toBe("invalid");
  expect(rejectedTurn(untouched, "guarded-spelling repeat").retryable).toBe(false);
  expect(rejectedTurn(untouched, "guarded-spelling repeat").message).toMatch(/JSON parsing failed/);
  // The classification control: a plain 400 on the SAME feature-ON path reaches the same kind by its status, where
  // the malformed frames above reach it by the SDK's own error class, which decides before any word of the quoted
  // body is read. Neither is the catch-all, which would read "unknown".
  const refused = await send({ declaredFeatures: {} }, { fetch: () => Promise.resolve(new Response("bad request", { status: 400 })) }).catch(providerRejection);
  expect(rejectedTurn(refused, "400 classification control").kind).toBe("invalid");
});

// vLLM serves `/v1/responses` beside its chat route, and its stream carries reasoning in the same raw
// `response.reasoning_text.*` spelling DeepSeek uses. The row now lists the route, so the connection is admitted;
// its own `responsesReasoningStream: "text"` folds the frames the SDK's chunk union would drop silently.
test("the vLLM row serves /responses and folds the raw reasoning its stream emits", async () => {
  const rawFetch: typeof fetch = () =>
    Promise.resolve(
      new Response(RAW_REASONING_FRAMES.map((f) => `event: ${f.type}\ndata: ${JSON.stringify(f)}\n\n`).join(""), {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
    );
  const sent = await send({ providerId: VLLM_PROVIDER_ID, model: "Qwen/Qwen3-32B", declaredFeatures: {} }, { fetch: rawFetch });
  expect(sent.turn.reasoning).toBe("Thinking hard.");
  expect(sent.turn.reply).toBe("391");
});

test("a vLLM row on /responses reads its sleep probe from the server, which answers it awake and records only the turn", async () => {
  const recorded: RecordedRequest[] = [];
  const reached: string[] = [];
  using server = openAiResponsesServer(recorded, () => ({ kind: "text", text: "Awake." }));
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      reached.push(input instanceof Request ? input.url : String(input));
      return await server.execute(input, init);
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: VLLM_PROVIDER_ID,
    model: "Qwen/Qwen3-32B",
    api: "responses",
    capability: generationCapability(),
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: SYSTEM_TEXT, dynamic: "" },
    history: [USER_LINE],
  });
  expect(turn.reply).toBe("Awake.");
  // The product asked whether the server sleeps, and the scripted server answered it without spending the turn's reply.
  expect(reached.filter((url) => url.endsWith(SLEEP_PROBE_SUFFIX))).toHaveLength(1);
  expect(recorded.map(({ url }) => new URL(url).pathname)).toEqual(["/v1/responses"]);
});

test("a /responses usage's reported cost and its input/output split are the measured cost", async () => {
  // OpenRouter's `/responses` usage names the split by phase (`upstream_inference_input_cost`/`_output_cost`), where
  // its chat completions usage says prompt and completions.
  const usage = {
    ["input_tokens"]: 10,
    ["output_tokens"]: 5,
    cost: 0.0012,
    ["is_byok"]: false,
    ["cost_details"]: { ["upstream_inference_cost"]: null, ["upstream_inference_input_cost"]: 0.0008, ["upstream_inference_output_cost"]: 0.0004 },
  };
  const frames = RAW_REASONING_FRAMES.map((frame) =>
    frame.type === "response.completed" ? { type: frame.type, response: { id: "resp-raw", ["created_at"]: 1, model: "m", usage } } : frame,
  );
  const rawFetch: typeof fetch = () =>
    Promise.resolve(
      new Response(frames.map((f) => `event: ${f.type}\ndata: ${JSON.stringify(f)}\n\n`).join(""), {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
    );
  const sent = await send({ declaredFeatures: {} }, { fetch: rawFetch });
  expect(sent.turn.usage).toMatchObject({
    costUsd: 0.0012,
    costProvenance: "measured",
    costDetails: { totalUsd: 0.0012, promptUsd: 0.0008, completionUsd: 0.0004 },
  });
});

// The `/responses` protocol models no forced continuation (a trailing assistant input item reads
// continuation-LIKE but may restart — `docs/law/deepseek-api-surface.md`), so an authored chain of thought has
// no continue row to ride: it drops with its own code instead of vanishing silently.
test("a continue seed drops loudly on this route — there is no continuation to seed", async () => {
  const sent = await send({}, { prefillReasoning: "(I answer in Spanish: azul.)" });
  expect(JSON.stringify(sent.body["input"])).not.toContain("azul");
  expect(sent.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.prefillReasoningDropped }));
});

// The row's `extras` merge and `includeBody`/`excludeBody` are shape-agnostic body rules — they carried on
// the chat wire since §8.1 and now carry here too; only the chat shaper's chat-specific rules stay behind.
test("the row's extras and includeBody/excludeBody ride the Responses body — excludeBody has the last word", async () => {
  const sent = await send(
    { extras: { vendorFlag: true }, transport: { includeBody: { store: true }, excludeBody: ["temperature"] } },
    { params: { temperature: 0.5 } },
  );
  expect(sent.body["vendorFlag"], "extras merged into the Responses body").toBe(true);
  expect(sent.body["store"], "includeBody overrode the SDK's store:false").toBe(true);
  expect(sent.body["temperature"], "excludeBody removed the modelled sampler").toBeUndefined();
});

// The body's `reasoning.mode` is a curated fact, not an SDK default: `@ai-sdk/openai` gates its own `mode` write on a
// model catalog that is stale for these ids, so the runner merges it into the arm beside the effort. A route that states
// no modes drops the ask by name and sends no mode, rather than letting the SDK's catalog decide.
test("a stated reasoning mode rides the body's reasoning arm, and a route that states none drops the ask by name", async () => {
  const capability = generationCapability({
    reasoning: { mode: "adaptive", enabled: true, effortLevels: ["low", "medium", "high"], executionModes: ["standard", "pro"] },
  });
  const stated = await send({ capability }, { params: { reasoningMode: "pro", effort: "high" } });
  expect(reasoningArmSchema.parse(stated.body)["reasoning"]).toMatchObject({ effort: "high", mode: "pro" });

  // Control: the same ask on the fixture's own capability, which states no execution modes.
  const silent = await send({}, { params: { reasoningMode: "pro", effort: "high" } });
  expect(reasoningArmSchema.parse(silent.body)["reasoning"]?.["mode"], "the mode is never sent where the route states none").toBeUndefined();
  expect(silent.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.reasoningModeDropped }));
});

/** The last `provider.*` line of this event the root ring holds, fields parsed off the JSON line. */
function lastReceipt(lines: readonly string[], event: string): JsonObject {
  const matching = lines.filter((line) => line.includes(`"event":"${event}"`));
  const last = matching.at(-1);
  if (last === undefined) {
    throw new Error(`no ${event} line in the root ring (${lines.length} lines captured)`);
  }
  return jsonObjectSchema.parse(JSON.parse(last));
}

// The `emitTurnReceipts` lines are the operator's only view of what the funnel resolved and what the
// wire actually sent. Pinned through the root's own log ring, so the shared receipts cannot drift a field in
// silence. One hosted wire pins the canon; the cache line's two placer wires ride the same function with
// caller-supplied counts.
test("the turn's capability and sampling receipts reach the root log with the funnel's answers", async () => {
  const spoken = await send(
    { capability: generationCapability({ verbosity: ["low", "medium", "high"] }) },
    { params: { verbosity: "low", temperature: 0.5 }, prefillReasoning: "(thinking in Spanish.)" },
  );
  const capability = lastReceipt(spoken.receipts, PROVIDER_CAPABILITY_EVENT);
  expect(capability["api"]).toBe("responses");
  expect(capability["requestedModel"]).toBe("deepseek-v4-pro");
  // The scripted endpoint answers as model "m": the line names what the endpoint served, not what was asked.
  expect(capability["servedModel"]).toBe("m");
  expect(capability["droppedWarnings"]).toContainEqual(expect.objectContaining({ code: WARNING_CODE.prefillReasoningDropped }));
  const sampling = lastReceipt(spoken.receipts, PROVIDER_SAMPLING_EVENT);
  expect(sampling["applied"]).toMatchObject({ verbosity: "low", temperature: 0.5 });

  // Negative fold: with no verbosity cell the resolver drops the ask, so the receipt must not CLAIM
  // verbosity in `applied` and its code must read in `dropped` — the split the per-wire intent table
  // exists to keep honest.
  const silent = await send({}, { params: { verbosity: "low" } });
  const silentSampling = lastReceipt(silent.receipts, PROVIDER_SAMPLING_EVENT);
  expect(silentSampling).not.toHaveProperty(["applied", "verbosity"]);
  expect(silentSampling["dropped"]).toContainEqual(expect.objectContaining({ reason: expect.stringContaining("verbosity ignored") }));
});

// A frame type the route's table does not name is WITNESSED, never the SDK's silent drop and never a failed turn that
// still has content. `@ai-sdk/openai@4.0.130`'s chunk union has a catch-all arm that turns every unknown frame into an
// `unknown_chunk` it drops, so the raw-chunk tap is what names it: the turn completes with an `unmodelled_wire_field`
// warning, and is refused only when it ended with no content.
const UNKNOWN_FRAME_TYPE = "response.future_content_kind.delta";
const UNKNOWN_FRAME = { type: UNKNOWN_FRAME_TYPE, ["item_id"]: "new-1", delta: "something new" };
const CREATED_FRAME = RAW_REASONING_FRAMES[0];
const COMPLETED_FRAME = RAW_REASONING_FRAMES.at(-1);
const MESSAGE_FRAMES = RAW_REASONING_FRAMES.slice(6);
const UNKNOWN_FRAME_ROWS = [{ declaredFeatures: {} }, { declaredFeatures: { responsesReasoningStream: "summary" as const } }];

function frameTape(frames: readonly { readonly type: string }[]): typeof fetch {
  return () =>
    Promise.resolve(
      new Response(frames.map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join(""), {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
    );
}

test.for(UNKNOWN_FRAME_ROWS)("a frame outside the /responses table is witnessed and the turn completes (row $declaredFeatures)", async (row) => {
  if (CREATED_FRAME === undefined || COMPLETED_FRAME === undefined) {
    throw new Error("the raw reasoning tape opens with its created frame and ends with its completed frame");
  }
  const sent = await send(row, { fetch: frameTape([CREATED_FRAME, UNKNOWN_FRAME, ...MESSAGE_FRAMES]) });
  expect(sent.turn.reply, "the answer the SDK did read survives the unread frame").toBe("391");
  expect(
    sent.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField),
    "one warning, naming the frame type and the route",
  ).toMatchObject([{ key: UNKNOWN_FRAME_TYPE, route: { provider: "deepseek", api: "responses" } }]);

  // The backstop: the same unknown frame on a tape that ends with no content may have been the answer.
  const empty = rejectedTurn(
    await send(row, { fetch: frameTape([CREATED_FRAME, UNKNOWN_FRAME, COMPLETED_FRAME]) }).catch(providerRejection),
    "unknown frame, no content",
  );
  expect(empty.kind).toBe("invalid");
  expect(empty.retryable).toBe(false);
  expect(empty.message).toMatch(/after the frame type "response\.future_content_kind\.delta" arrived on the deepseek responses route/u);
});

// A server, or a debugging proxy in front of it, can echo the request's key into a frame. The turn's error quotes the
// frame it refused and names a frame type it does not know, and neither may carry the key to the caller.
function dataTape(data: string): typeof fetch {
  return () => Promise.resolve(new Response(`data: ${data}\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } }));
}

const ECHOING_FRAMES = [
  { name: "a data frame that is not a JSON object", data: JSON.stringify(`upstream echo Bearer ${RUNTIME_KEY}`), refusal: /not a JSON object/u },
  { name: 'a data frame with no string "type"', data: JSON.stringify({ echo: `key=${RUNTIME_KEY}` }), refusal: /no string "type"/u },
];

test.for(ECHOING_FRAMES)("$name is refused without quoting the key it echoes", async ({ data, refusal }) => {
  const refused = rejectedTurn(await send({}, { fetch: dataTape(data) }).catch(providerRejection), "echoing frame");

  expect(refused.message).toMatch(refusal);
  expect(refused.message).not.toContain(RUNTIME_KEY);
});

// The refusal quotes a bounded preview of the frame. Each pad moves the repeated key against that bound, so whatever the
// bound is, at least one case cuts a key in the middle of its spelling, where only a scrub that runs before the cut finds it.
const STRADDLE_PADS = [0, 8, 16, 24];

test.for(STRADDLE_PADS)("a refused frame's bounded preview keeps no part of a key the bound cuts (pad %i)", async (pad) => {
  const data = JSON.stringify(`${"x".repeat(pad)}${`${RUNTIME_KEY} `.repeat(20)}`);

  const refused = rejectedTurn(await send({}, { fetch: dataTape(data) }).catch(providerRejection), "echoing frame past the bound");

  expect(refused.message).toMatch(/not a JSON object/u);
  expect(refused.message).not.toContain(RUNTIME_KEY.slice(0, 4));
});

test("a turn error never carries the key, even inside a frame type the route does not know", async () => {
  if (CREATED_FRAME === undefined || COMPLETED_FRAME === undefined) {
    throw new Error("the raw reasoning tape opens with its created frame and ends with its completed frame");
  }
  const keyed = { type: `response.${RUNTIME_KEY}.delta` };

  const refused = rejectedTurn(await send({}, { fetch: frameTape([CREATED_FRAME, keyed, COMPLETED_FRAME]) }).catch(providerRejection), "keyed frame type");

  expect(refused.message).toMatch(/after the frame type "response\..+\.delta" arrived on the deepseek responses route/u);
  expect(refused.message).not.toContain(RUNTIME_KEY);
});

// A turn that still has content completes, and the witness reports the unknown frame type as a warning event and a log
// line, beside the error path above.
test("a frame type named after the key is witnessed by a warning and a log line that do not carry the key", async () => {
  if (CREATED_FRAME === undefined) {
    throw new Error("the raw reasoning tape opens with its created frame");
  }
  const keyed = { type: `response.${RUNTIME_KEY}.delta`, ["item_id"]: "new-1", delta: "something new" };

  const sent = await send({}, { fetch: frameTape([CREATED_FRAME, keyed, ...MESSAGE_FRAMES]) });

  const witnessed = sent.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField);
  expect(witnessed).toMatchObject([{ key: expect.stringMatching(/^response\..+\.delta$/u), route: { provider: "deepseek", api: "responses" } }]);
  expect(nonEmpty(sent.receipts.filter((line) => line.includes(PROVIDER_UNMODELLED_EVENT))).join("\n")).toMatch(/response\..+\.delta/u);
  expect(JSON.stringify(sent.events)).not.toContain(RUNTIME_KEY);
  expect(sent.receipts.join("\n")).not.toContain(RUNTIME_KEY);
});

test("a tape made only of table frames folds the turn, so the witness above is the unknown name", async () => {
  // Positive control: the SAME machinery on a tape made only of allowlisted frames folds the turn. Two of those
  // frames (`response.content_part.added`, `response.output_text.done`) are ones the SDK itself drops by name —
  // they ride the table's `dropped:` verdict — so the witness above is the unknown NAME, not the presence of a
  // frame this route does not fold.
  const allowed: typeof fetch = () =>
    Promise.resolve(
      new Response(
        [
          ...RAW_REASONING_FRAMES.slice(0, 3),
          { type: "response.content_part.added", ["item_id"]: "rs-1", ["output_index"]: 0, part: { type: "summary_text", text: "" } },
          ...RAW_REASONING_FRAMES.slice(3, -3),
          { type: "response.output_text.done", ["item_id"]: "msg-1", ["output_index"]: 1, text: "391" },
          ...RAW_REASONING_FRAMES.slice(-3),
        ]
          .map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`)
          .join(""),
        { status: 200, headers: { "content-type": "text/event-stream" } },
      ),
    );
  const folded = await send({ declaredFeatures: {} }, { fetch: allowed });
  expect(folded.turn.reasoning).toBe("Thinking hard.");
  expect(folded.turn.reply).toBe("391");

  // The summary row's control cannot reuse the raw tape — that spelling is refused BY DESIGN on a row with no fold.
  // Its own scripted endpoint speaks the SDK-native summary frames, and those fold.
  const summaryFold = await send({ declaredFeatures: { responsesReasoningStream: "summary" } }, { reply: { kind: "text", text: "Summary row." } });
  expect(summaryFold.turn.reply).toBe("Summary row.");
});

test("own-server samplers ride the /responses body inside the envelope the vLLM row states, as on its chat route", async () => {
  const probability = { min: 0, max: 1 };
  const capability = generationCapability({ sampling: { minP: probability, topA: probability } });
  const sent = await send(
    { providerId: VLLM_PROVIDER_ID, model: "Qwen/Qwen3-32B", capability, declaredFeatures: { samplerEnvelope: "vllm-xargs" } },
    { params: { minP: 0.05, topA: 0.2 } },
  );
  expect(sent.body["vllm_xargs"]).toEqual({ ["min_p"]: 0.05, ["top_a"]: 0.2, ["close_thinking"]: true });
  expect(sent.body).not.toHaveProperty("min_p");
});

// Reasoning replay without vendor storage: the body stays `store: false`, a route whose `reasoningItemReplay` is
// `encrypted-content` asks for each reasoning item encrypted, and a later turn sends the item back as its encrypted
// content. A route that takes none back drops the item by name, and its prose still rides.
const OPENAI: ProviderId = providerIdSchema.parse(OPENAI_PROVIDER_ID);
const ENCRYPTED = "enc-item-sealed-by-the-vendor";
// An id `@ai-sdk/openai` has no catalog entry for, so the SDK adds no `include` of its own: what rides is the plan's.
const OFF_CATALOG_MODEL = "orb-reasoner-1";
const reasoningItems = z.array(z.looseObject({ type: z.string().optional(), id: z.string().optional(), ["encrypted_content"]: z.string().optional() }));

function reasoningInput(body: RecordedRequest["body"]): z.infer<typeof reasoningItems> {
  return reasoningItems.parse(body["input"]).filter((item) => item.type === "reasoning");
}

test("an encrypting route asks for the item encrypted and keeps it on the reasoning part; another route asks nothing", async () => {
  const reply: ResponsesReply = { kind: "text", text: "Aye.", reasoning: "Weighing the oath.", encryptedContent: ENCRYPTED };
  const asked = await send({ providerId: OPENAI, model: OFF_CATALOG_MODEL }, { reply, params: { effort: "medium" } satisfies SentIntent });
  expect(asked.body["store"]).toBe(false);
  expect(asked.body["include"]).toEqual(["reasoning.encrypted_content"]);
  // The item names the route and connection it came from, so only that connection takes it back.
  expect(asked.turn.reasoningParts).toEqual([
    {
      type: "reasoning",
      text: "Weighing the oath.",
      meta: {
        openai: {
          itemId: "rs-1",
          encryptedContent: ENCRYPTED,
          origin: { provider: OPENAI, wire: "openai-compat", api: "responses", connection: asked.connectionId },
        },
      },
    },
  ]);

  // The same reply on a route that states no encrypted replay: nothing is asked, so nothing comes back to keep.
  const plain = await send({}, { reply, params: { effort: "medium" } satisfies SentIntent });
  expect(plain.body).not.toHaveProperty("include");
  expect(plain.turn.reasoningParts ?? []).toEqual([]);
  // A route that takes none back names no drop when the history stored nothing to drop.
  expect(replayDrops(plain.events, REPLAY_DROP_FIELD.encryptedReasoning)).toEqual([]);
});

/** The encrypted item a first turn on the OpenAI route keeps, as the next turn's history carries it. */
async function storedOpenAiItem(): Promise<ChatHistoryMessage[]> {
  const reply: ResponsesReply = { kind: "text", text: "Aye.", reasoning: "Weighing the oath.", encryptedContent: ENCRYPTED };
  const first = await send({ providerId: OPENAI, model: OFF_CATALOG_MODEL }, { reply, params: { effort: "medium" } satisfies SentIntent });
  return [
    USER_LINE,
    { role: "assistant", content: [...(first.turn.reasoningParts ?? []).map(reasoningPart), { type: "text", text: "Aye." }] },
    { role: "user", content: [{ type: "text", text: "And now?" }] },
  ];
}

function replayDrops(events: readonly ChatEvent[], field: string): readonly ChatEvent[] {
  return events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.requestFieldDropped && event.field === field);
}

test("a later turn sends the encrypted item back on its own route, and a route of another origin drops it by name", async () => {
  const history = await storedOpenAiItem();
  const carried = await send({ providerId: OPENAI, model: OFF_CATALOG_MODEL }, { history, params: { effort: "medium" } satisfies SentIntent });
  expect(reasoningInput(carried.body)).toEqual([expect.objectContaining({ type: "reasoning", id: "rs-1", ["encrypted_content"]: ENCRYPTED })]);
  expect(replayDrops(carried.events, REPLAY_DROP_FIELD.encryptedReasoning)).toEqual([]);

  const refused = await send({}, { history, params: { effort: "medium" } satisfies SentIntent });
  expect(JSON.stringify(refused.body["input"])).not.toContain(ENCRYPTED);
  expect(replayDrops(refused.events, REPLAY_DROP_FIELD.encryptedReasoning)).toMatchObject([{ route: { provider: "deepseek", api: "responses" } }]);
});

test("an OpenAI route stated to take no encrypted item sends the stored one nowhere, and names the drop", async () => {
  const history = await storedOpenAiItem();
  const refused = await send(
    { providerId: OPENAI, model: OFF_CATALOG_MODEL, declaredFeatures: { reasoningItemReplay: "none" } },
    { history, params: { effort: "medium" } satisfies SentIntent },
  );
  const input = JSON.stringify(refused.body["input"]);
  expect(input).not.toContain(ENCRYPTED);
  expect(input).not.toContain("rs-1");
  expect(replayDrops(refused.events, REPLAY_DROP_FIELD.encryptedReasoning)).toMatchObject([{ route: { provider: OPENAI_PROVIDER_ID, api: "responses" } }]);
});

test("an encrypted item goes back only on the connection whose key produced it; another connection to the same route drops it by name", async () => {
  const reply: ResponsesReply = { kind: "text", text: "Aye.", reasoning: "Weighing the oath.", encryptedContent: ENCRYPTED };
  const recorded: RecordedRequest[] = [];
  using server = openAiResponsesServer(recorded, () => reply);
  await using root = await createRuntimeRoot({ providerFetch: server.execute, logLevel: "debug" });
  // Two keys on the built-in OpenAI row, as a personal and a work organization hold them.
  const wire = async (label: string): Promise<Resolved<"chat">> =>
    await wireConnection(root, { task: "chat", label, providerId: OPENAI, model: OFF_CATALOG_MODEL, api: "responses", capability: generationCapability() });
  const personal = await wire("Personal organization");
  const work = await wire("Work organization");
  const turn = async (connection: Resolved<"chat">, rows: readonly ChatHistoryMessage[]): Promise<ChatResult> =>
    await root.app.runtime.executor.runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      params: { effort: "medium" } satisfies SentIntent,
      systemPrompt: { static: SYSTEM_TEXT, dynamic: "" },
      history: rows,
    });
  const first = await turn(personal, [USER_LINE]);
  const history: ChatHistoryMessage[] = [
    USER_LINE,
    { role: "assistant", content: [...(first.reasoningParts ?? []).map(reasoningPart), { type: "text", text: "Aye." }] },
    { role: "user", content: [{ type: "text", text: "And now?" }] },
  ];

  const elsewhere = await turn(work, history);
  const home = await turn(personal, history);
  const [, elsewhereBody, homeBody] = recorded.map((request) => request.body);
  if (elsewhereBody === undefined || homeBody === undefined) {
    throw new Error("a later turn reached no endpoint");
  }
  const elsewhereInput = JSON.stringify(elsewhereBody["input"]);
  expect(elsewhereInput).not.toContain(ENCRYPTED);
  expect(elsewhereInput).not.toContain("rs-1");
  expect(replayDrops(elsewhere.events, REPLAY_DROP_FIELD.encryptedReasoning)).toMatchObject([{ route: { provider: OPENAI_PROVIDER_ID, api: "responses" } }]);

  expect(reasoningInput(homeBody)).toEqual([expect.objectContaining({ type: "reasoning", id: "rs-1", ["encrypted_content"]: ENCRYPTED })]);
  expect(replayDrops(home.events, REPLAY_DROP_FIELD.encryptedReasoning)).toEqual([]);
  // The origin the strip reads rides in the prompt's part options; none of it, the connection least of all, reaches the vendor.
  expect(JSON.stringify(homeBody)).not.toContain(personal.connectionId);
});

/** A later turn on the OpenAI route whose history carries the stored encrypted item, against a vendor that answers each
 *  request by the `input` it carried; every request's `input`, in order, and how the turn ended. */
async function replayAgainst(
  respond: (input: string) => ResponsesReply,
  history: readonly ChatHistoryMessage[] | null = null,
): Promise<{ readonly inputs: readonly string[]; readonly outcome: ChatResult | ProviderError }> {
  const sent = history ?? (await storedOpenAiItem());
  const recorded: RecordedRequest[] = [];
  using server = openAiResponsesServer(recorded, (body) => respond(JSON.stringify(body["input"])));
  await using root = await createRuntimeRoot({ providerFetch: server.execute, logLevel: "debug" });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: OPENAI,
    model: OFF_CATALOG_MODEL,
    api: "responses",
    capability: generationCapability(),
  });
  const outcome = await root.app.runtime.executor
    .runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      params: { effort: "medium" } satisfies SentIntent,
      systemPrompt: { static: SYSTEM_TEXT, dynamic: "" },
      history: sent,
    })
    .catch(providerRejection);
  return { inputs: recorded.map((request) => JSON.stringify(request.body["input"])), outcome };
}

test("a vendor that cannot read the replayed encrypted item gets the request once more without it, and the drop is named", async () => {
  const { inputs, outcome } = await replayAgainst((input) =>
    input.includes(ENCRYPTED)
      ? { kind: "error", status: 400, message: "The encrypted content could not be verified.", code: INVALID_ENCRYPTED_CONTENT_CODE }
      : { kind: "text", text: "Aye again." },
  );
  if (outcome instanceof ProviderError) {
    throw new Error("the turn failed where the stripped request should have answered", { cause: outcome });
  }
  expect(outcome.reply).toBe("Aye again.");
  expect(inputs).toHaveLength(2);
  expect(inputs[0]).toContain(ENCRYPTED);
  expect(inputs[1]).not.toContain(ENCRYPTED);
  expect(replayDrops(outcome.events, REPLAY_DROP_FIELD.encryptedReasoning)).toMatchObject([{ route: { provider: OPENAI_PROVIDER_ID, api: "responses" } }]);
});

test("any other refusal fails the turn with no second request, and a refusal of the stripped request fails it after exactly one", async () => {
  const unreadable = { kind: "error", message: "The encrypted content could not be verified.", code: INVALID_ENCRYPTED_CONTENT_CODE } as const;
  const refusals = [
    { kind: "error", status: 400, message: "Invalid value for 'input'.", code: "invalid_value" },
    // The code on another status is not the refusal the resend answers.
    { ...unreadable, status: 403 },
  ] as const;
  for (const refusal of refusals) {
    const other = await replayAgainst(() => refusal);
    expect(other.outcome).toBeInstanceOf(ProviderError);
    expect(other.inputs).toHaveLength(1);
  }
  // A request that carried no encrypted item has nothing to take out, so it is not sent again.
  const bare = await replayAgainst(() => ({ ...unreadable, status: 400 }), [USER_LINE]);
  expect(bare.outcome).toBeInstanceOf(ProviderError);
  expect(bare.inputs).toHaveLength(1);

  const twice = await replayAgainst(() => ({
    kind: "error",
    status: 400,
    message: "The encrypted content could not be verified.",
    code: INVALID_ENCRYPTED_CONTENT_CODE,
  }));
  expect(twice.outcome).toBeInstanceOf(ProviderError);
  expect(twice.inputs).toHaveLength(2);
  expect(twice.inputs[1]).not.toContain(ENCRYPTED);
});

test("a route that takes no provider-executed item drops a stored web search's call and result by name, and the prose still rides", async () => {
  const search = mintToolCallId("srvtoolu_1");
  const history: ChatHistoryMessage[] = [
    USER_LINE,
    {
      role: "assistant",
      content: [
        providerItemPart({ type: "tool-call", toolCallId: search, toolName: "web_search", input: '{"query":"oaths"}' }),
        providerItemPart({
          type: "tool-result",
          toolCallId: search,
          toolName: "web_search",
          result: [{ url: "https://oaths.example", ["encrypted_content"]: "SEALED-PAGE" }],
          isError: false,
        }),
        { type: "text", text: "Aye." },
      ],
    },
    { role: "user", content: [{ type: "text", text: "And now?" }] },
  ];
  const { body, events } = await send({ providerId: OPENAI, model: OFF_CATALOG_MODEL }, { history });
  const input = JSON.stringify(body["input"]);
  expect(input).not.toContain("SEALED-PAGE");
  expect(input).not.toContain("srvtoolu_1");
  expect(input).toContain("Aye.");
  expect(replayDrops(events, REPLAY_DROP_FIELD.providerExecuted)).toMatchObject([{ route: { provider: OPENAI_PROVIDER_ID, api: "responses" } }]);
});

// A real `@ai-sdk/openai` stream: a completed web search whose action ran several queries has no single `query`, and the
// SDK writes that member as `undefined`, which is no JSON value.
const WEB_SEARCH_FRAMES = [
  { type: "response.created", response: { id: "resp-ws", ["created_at"]: 1, model: OFF_CATALOG_MODEL } },
  {
    type: "response.output_item.added",
    ["output_index"]: 0,
    item: { type: "web_search_call", id: "ws_1", status: "in_progress", action: { type: "search", queries: ["paris weather"] } },
  },
  {
    type: "response.output_item.done",
    ["output_index"]: 0,
    item: { type: "web_search_call", id: "ws_1", status: "completed", action: { type: "search", queries: ["paris weather"] } },
  },
  { type: "response.output_item.added", ["output_index"]: 1, item: { type: "message", id: "msg-1" } },
  { type: "response.output_text.delta", ["item_id"]: "msg-1", ["output_index"]: 1, delta: "18C." },
  {
    type: "response.output_item.done",
    ["output_index"]: 1,
    item: { type: "message", id: "msg-1", content: [{ type: "output_text", text: "18C." }] },
  },
  {
    type: "response.completed",
    response: { id: "resp-ws", ["created_at"]: 1, model: OFF_CATALOG_MODEL, usage: { ["input_tokens"]: 1, ["output_tokens"]: 1 } },
  },
];

test("a web search result carrying a member that is no JSON value is kept without it, and the turn still answers", async () => {
  const sse = WEB_SEARCH_FRAMES.map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join("");
  const { turn } = await send(
    { providerId: OPENAI, model: OFF_CATALOG_MODEL },
    { fetch: () => Promise.resolve(new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })) },
  );
  expect(turn.reply).toBe("18C.");
  expect(turn.toolCalls).toBeNull();
  const result = turn.providerItems?.find((item) => item.type === "tool-result");
  expect(result).toMatchObject({ toolCallId: "ws_1", result: { action: { type: "search", queries: ["paris weather"] } } });
  expect(JSON.stringify(result)).not.toContain('"query"');
});

test("a Responses turn keeps the request id its response header named, and no header outside the closed list", async () => {
  const sse = RAW_REASONING_FRAMES.map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join("");
  const headers = { "content-type": "text/event-stream", "x-request-id": "req_resp_1", "x-amzn-trace-id": "Root=1-trace" };
  const { turn } = await send({ declaredFeatures: {} }, { fetch: () => Promise.resolve(new Response(sse, { status: 200, headers })) });
  expect(turn.reply).toBe("391");
  expect(turn.requestIds).toEqual({ "x-request-id": "req_resp_1" });
});
