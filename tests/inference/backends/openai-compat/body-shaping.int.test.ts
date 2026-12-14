// The outbound body of an openai-compat chat turn, read at the provider edge: the user's own body (extras,
// includeBody, excludeBody) is the last word, and every computed key leaves a key they settled alone.
// @subject packages/inference/src/backends/openai-compat/body.ts
import { responsesItemIdSchema, toolCallIdSchema } from "@orb/contracts/chat";
import type { DeclaredCapability, EndpointFeatures, OwnServerFeature, ProviderId, ResolvedWarning } from "@orb/contracts/inference";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  DEFAULT_ATTACHMENT_QUALITY,
  DEFAULT_SLEEPING_KEY,
  declaredCapabilitySchema,
  EFFORT_SPELLING,
  isBeltOwnedBodyKey,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  OWN_SERVER_FEATURES,
  providerIdSchema,
  VLLM_PROVIDER_ID,
  WARNING_CODE,
  WIRE,
} from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatEvent, ChatHistoryMessage } from "@orb/inference";
import { mediaPart, providerItemPart, reasoningPart, toChatRequest, toolCallPart } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import type { JsonObject } from "@orb/kit/json";
import { jsonObjectSchema } from "@orb/kit/json";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { inlineSpeaker } from "@orb/kit/speaker-label";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import {
  openAiResponsesServer,
  openAiServer,
  recordRequest,
  SLEEP_PROBE_SUFFIX,
  transcriptConnection,
  vllmTokenizeResponse,
  warningCodes,
} from "@orb/testkit/node/helpers";
import { z } from "zod";
import { PROVIDER_CACHE_EVENT } from "#inference/backends/http/provider-log.ts";
import { buildWirePlan } from "#inference/backends/language-model/prompt.ts";
import { shapeOutboundBody } from "#inference/backends/openai-compat/body.ts";
import { carriesHistory } from "#inference/contract/chat.ts";
import { REPLAY_DROP_FIELD } from "#inference/contract/compose.ts";
import type { ScrubbedWarning } from "#inference/contract/scrubbed.ts";
import { floorHistoryOf } from "#inference/plan/compose.ts";
import { NO_CHAT_BODY } from "#inference/plan/turns.ts";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

type Connection = Parameters<typeof wireConnection<"chat">>[1];

const SYSTEM_TEXT = "You are a fixture.";
const USER_TEXT = "Hello.";
const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: USER_TEXT }] };
const ASSISTANT_OPENING: ChatHistoryMessage = { role: "assistant", content: [{ type: "text", text: "Once upon a" }] };

interface Sent {
  readonly url: string;
  readonly body: RecordedRequest["body"];
  readonly events: readonly ChatEvent[];
  /** The root ring's log lines at turn end — the `provider.*` receipts ride them. */
  readonly receipts: readonly string[];
}

const RESPONSES_PATH = "/responses";

/** What vLLM's `/tokenize` answers for a text: the toy tokenizer's pieces and ids, unless a case scripts its own ids. */
type Tokenizer = (text: string) => readonly number[];

/** The provider edge: vLLM's `/tokenize` answers from the toy tokenizer and its sleep check says awake; every other
 *  request is the scripted turn. */
function vllmEdge(chat: { readonly execute: typeof fetch }, tokenized: string[], tokenizer?: Tokenizer): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith(SLEEP_PROBE_SUFFIX)) {
      return Response.json({ [DEFAULT_SLEEPING_KEY]: false });
    }
    if (request.url.endsWith("/tokenize")) {
      const prompt = z.string().parse((await recordRequest(request)).body["prompt"]);
      tokenized.push(prompt);
      return vllmTokenizeResponse(prompt, tokenizer?.(prompt));
    }
    return chat.execute(request);
  };
}

/** One chat turn against a scripted openai-compatible endpoint; what the endpoint received and what the turn reported. */
async function send(
  row: Omit<Connection, "task" | "model" | "providerId"> & { readonly providerId?: ProviderId; readonly model?: string },
  options: {
    readonly params?: UserIntent;
    readonly history?: readonly ChatHistoryMessage[];
    readonly responseFormat?: ResponseFormat;
    readonly prefillReasoning?: string;
    readonly cacheBreakpointDepth?: number;
    readonly slopAllowNames?: readonly string[];
    /** The per-turn half of the system prompt; the static half is {@link SYSTEM_TEXT}. */
    readonly dynamicSystem?: string;
    /** Collects every text the turn asked the server to tokenize. */
    readonly tokenized?: string[];
    /** The ids the server's tokenizer answers, where a case needs a split the toy tokenizer cannot make. */
    readonly tokenizer?: Tokenizer;
  } = {},
): Promise<Sent> {
  const recorded: RecordedRequest[] = [];
  // The scripted server speaks the api the row dials: the Responses stream, or the chat stream.
  using servers = new DisposableStack();
  await using root = await createRuntimeRoot({
    providerFetch: vllmEdge(
      row.api === "responses"
        ? servers.use(openAiResponsesServer(recorded, () => ({ kind: "text", text: "ok" })))
        : servers.use(openAiServer(recorded, () => ({}))),
      options.tokenized ?? [],
      options.tokenizer,
    ),
    logLevel: "debug",
  });
  const connection = await wireConnection(root, {
    api: "chat-completions",
    ...row,
    task: "chat",
    providerId: row.providerId ?? CUSTOM_OPENAI_PROVIDER_ID,
    model: row.model ?? "shaping-model",
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    // The turn's lists expand once, through the runtime's own mint, as a chat turn expands them.
    params: await root.app.runtime.wordedIntent(connection, options.params ?? {}, options.slopAllowNames ?? null),
    systemPrompt: { static: SYSTEM_TEXT, dynamic: options.dynamicSystem ?? "" },
    history: options.history ?? [USER_LINE],
    ...(options.responseFormat === undefined ? {} : { responseFormat: options.responseFormat }),
    ...(options.prefillReasoning === undefined ? {} : { prefillReasoning: options.prefillReasoning }),
    ...(options.cacheBreakpointDepth === undefined ? {} : { cacheBreakpointDepth: options.cacheBreakpointDepth }),
    ...(options.slopAllowNames === undefined ? {} : { slopAllowNames: options.slopAllowNames }),
  });
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return { url: first.url, body: first.body, events: turn.events, receipts: root.observability.logLines(1000) };
}

function ignoredKeys(events: readonly ChatEvent[]): string[] {
  return events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.customParametersIgnored ? [String(event.key)] : []));
}

const NO_THINKING_SWITCH = generationCapability({ reasoning: { mode: "none", enabled: false } });
const EFFORT = generationCapability({ reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] } });

test("a minimal turn sends exactly one request body on each transport, so a provider SDK upgrade that reshapes any field fails here", async () => {
  const params = { effort: "high" } satisfies UserIntent;
  const compatible = await send({ capability: EFFORT, declaredFeatures: { effort: EFFORT_SPELLING.reasoningEffort } }, { params });
  expect(compatible.body).toEqual({
    model: "shaping-model",
    ["reasoning_effort"]: "high",
    messages: [
      { role: "system", content: SYSTEM_TEXT },
      { role: "user", content: USER_TEXT },
    ],
    stream: true,
    ["stream_options"]: { ["include_usage"]: true },
  });

  const openRouter = await send(
    { providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID), model: "anthropic/claude-opus-5.5", capability: generationCapability() },
    { params },
  );
  expect(openRouter.body).toEqual({
    model: "anthropic/claude-opus-5.5",
    messages: [
      { role: "system", content: [{ type: "text", text: SYSTEM_TEXT, ["cache_control"]: { type: "ephemeral", ttl: "5m" } }] },
      { role: "user", content: USER_TEXT },
    ],
    reasoning: { effort: "high" },
    stream: true,
    plugins: [{ id: "context-compression", enabled: false }],
  });
});

// An undetected Custom endpoint is an unknown server: it gets the OpenAI chat standard and nothing one server adds
// (docs/law/inference-model-facts-detail.md, standard 3). The vLLM row is the control that the same preset does carry
// those keys where the server is known to read them.
test("an undetected Custom endpoint sends the OpenAI standard knobs and none of vLLM's", async () => {
  // States the thinking switch and nothing about sampling, so the sampler set each row folds is what the turn reads.
  const declared = {
    kind: "generation",
    server: { detectServer: false },
    generation: { reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] } },
  } satisfies DeclaredCapability;
  const params = {
    effort: "high",
    temperature: 0.7,
    topP: 0.9,
    frequencyPenalty: 0.3,
    presencePenalty: 0.2,
    topK: 40,
    minP: 0.05,
    repetitionPenalty: 1.1,
  } satisfies UserIntent;
  const standard = ["temperature", "top_p", "frequency_penalty", "presence_penalty"] as const;
  const vllmOnly = ["top_k", "min_p", "repetition_penalty", "chat_template_kwargs"] as const;

  const vllm = await send({ providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), declared }, { params });
  for (const key of [...standard, ...vllmOnly]) {
    expect(vllm.body, `vllm control sends ${key}`).toHaveProperty([key]);
  }

  const custom = await send({ declared }, { params });
  for (const key of standard) {
    expect(custom.body, `custom sends ${key}`).toHaveProperty([key]);
  }
  for (const key of vllmOnly) {
    expect(custom.body, `custom must not send ${key}`).not.toHaveProperty([key]);
  }
});

test("the connection's own body beats the preset knob and a computed key, a belt-owned key is dropped by name, and a fresh key rides", async () => {
  const belt = ["model", "stream", "messages"] as const;
  for (const key of belt) {
    expect(isBeltOwnedBodyKey(key)).toBe(true);
  }
  const preset = { temperature: 0.7 };
  const control = await send({ capability: NO_THINKING_SWITCH }, { params: preset });
  expect(control.body["temperature"]).toBe(0.7);

  const sent = await send(
    { capability: NO_THINKING_SWITCH, extras: { model: "evil", stream: false, messages: [], temperature: 1.2, ["mirostat_tau"]: 5 } },
    { params: preset },
  );

  expect(sent.body["temperature"]).toBe(1.2);
  expect(sent.body["mirostat_tau"]).toBe(5);
  expect(sent.body["model"]).toBe(control.body["model"]);
  expect(sent.body["stream"]).toBe(true);
  expect(sent.body["messages"]).toEqual(control.body["messages"]);
  expect(ignoredKeys(sent.events).toSorted()).toEqual([...belt].toSorted());
  expect(ignoredKeys(control.events)).toEqual([]);
});

const ROUTER_PLUGINS = [{ id: "web", ["max_results"]: 3 }, { id: "response-healing" }];

test("the OpenRouter transport passes every extras key through, as a compatible server does, and drops none", async () => {
  const sent = await send({
    providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
    capability: NO_THINKING_SWITCH,
    extras: {
      provider: { order: ["Anthropic"], zdr: true },
      plugins: ROUTER_PLUGINS,
      ["chat_template_kwargs"]: { ["enable_thinking"]: false },
      ["mirostat_tau"]: 5,
    },
  });

  expect(ignoredKeys(sent.events)).toEqual([]);
  expect(sent.body["chat_template_kwargs"]).toEqual({ ["enable_thinking"]: false });
  expect(sent.body["mirostat_tau"]).toBe(5);
  // The user's own routing replaces the computed pin whole: it states no `allow_fallbacks`, so none rides.
  expect(sent.body["provider"]).toEqual({ order: ["Anthropic"], zdr: true });
  // A stored preset's deprecated `web` plugin and a plugin id the app has never seen both ride as written.
  expect(sent.body["plugins"]).toEqual(ROUTER_PLUGINS);
});

test("an OpenRouter Claude turn pins no upstream of its own, and the user's own provider block goes out whole", async () => {
  const pinned = { providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID), model: "anthropic/claude-sonnet-5.5" };
  // The control: with no provider block of the user's, the route sends none, so sticky routing stays on.
  const control = await send(pinned);
  expect(control.body["plugins"]).toEqual([{ id: "context-compression", enabled: false }]);
  expect(control.body["provider"]).toBeUndefined();

  const own = { order: ["Google"], zdr: true };
  const sent = await send({ ...pinned, extras: { provider: own } });
  expect(sent.body["provider"]).toEqual(own);
});

test("a prototype-pollution key in the connection's body never lands on the wire, at any depth", async () => {
  const poisoned = jsonObjectSchema.parse(JSON.parse('{"__proto__": {"polluted": true}, "nested": {"constructor": {"prototype": {"x": 1}}, "ok": 1}}'));
  const sent = await send({ capability: NO_THINKING_SWITCH, extras: poisoned });

  const nested = sent.body["nested"];
  expect(nested).toEqual({ ok: 1 });
  expect(Object.hasOwn(sent.body, "__proto__")).toBe(false);
  expect(Object.hasOwn(new Object(nested), "constructor")).toBe(false);
  expect(Object.hasOwn(sent.body, "polluted")).toBe(false);
});

test("includeBody replaces a modelled field and an extra whole, and excludeBody still drops a key the overrides set", async () => {
  const sent = await send(
    {
      capability: NO_THINKING_SWITCH,
      extras: { ["top_k"]: 40 },
      transport: { includeBody: { temperature: 0.1, ["top_k"]: 10, stop: { replaced: true }, seed: 7 }, excludeBody: ["seed"] },
    },
    { params: { temperature: 0.7, stop: ["</s>"] } },
  );

  expect(sent.body["temperature"]).toBe(0.1);
  expect(sent.body["top_k"]).toBe(10);
  expect(sent.body["stop"]).toEqual({ replaced: true });
  expect(sent.body).not.toHaveProperty("seed");
});

test("the output cap keeps the row's word, and a cap the user's body states stands over the rename", async () => {
  const declaredFeatures = { outputCapField: "max_completion_tokens" } as const;
  const params = { maxOutputTokens: 512 };
  const renamed = await send({ capability: NO_THINKING_SWITCH, declaredFeatures }, { params });
  expect(renamed.body["max_completion_tokens"]).toBe(512);
  expect(renamed.body).not.toHaveProperty("max_tokens");

  const fromExtras = await send({ capability: NO_THINKING_SWITCH, declaredFeatures, extras: { ["max_completion_tokens"]: 4096 } }, { params });
  expect(fromExtras.body["max_completion_tokens"]).toBe(4096);
  expect(fromExtras.body).not.toHaveProperty("max_tokens");

  const fromInclude = await send({ capability: NO_THINKING_SWITCH, declaredFeatures, transport: { includeBody: { ["max_tokens"]: 50 } } }, { params });
  expect(fromInclude.body["max_tokens"]).toBe(50);
  expect(fromInclude.body).not.toHaveProperty("max_completion_tokens");

  const excluded = await send({ capability: NO_THINKING_SWITCH, declaredFeatures, transport: { excludeBody: ["max_completion_tokens"] } }, { params });
  expect(excluded.body).not.toHaveProperty("max_completion_tokens");
  expect(excluded.body).not.toHaveProperty("max_tokens");
});

test("a reasoning-off turn tells the template not to think and zeroes the budget, and the user's own thinking switch outranks both", async () => {
  const off = { effort: "none" } satisfies UserIntent;
  const control = await send({ providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT }, { params: off });
  expect(control.body["chat_template_kwargs"]).toMatchObject({ ["enable_thinking"]: false });
  expect(control.body["thinking_token_budget"]).toBe(0);

  const keepsTheirKwargs = await send(
    { providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT, extras: { ["chat_template_kwargs"]: { ["custom_flag"]: "x" } } },
    { params: off },
  );
  expect(keepsTheirKwargs.body["chat_template_kwargs"]).toMatchObject({ ["custom_flag"]: "x", ["enable_thinking"]: false });

  const theirsOn = await send(
    { providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT, extras: { ["chat_template_kwargs"]: { ["enable_thinking"]: true } } },
    { params: off },
  );
  expect(theirsOn.body["chat_template_kwargs"]).toMatchObject({ ["enable_thinking"]: true });
  expect(theirsOn.body).not.toHaveProperty("thinking_token_budget");

  const excluded = await send(
    { providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT, transport: { excludeBody: ["chat_template_kwargs"] } },
    { params: off },
  );
  expect(excluded.body).not.toHaveProperty("chat_template_kwargs");
  expect(excluded.body).not.toHaveProperty("thinking_token_budget");

  const theirBudget = await send(
    { providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT, extras: { ["thinking_token_budget"]: 256 } },
    { params: off },
  );
  expect(theirBudget.body["thinking_token_budget"]).toBe(256);
});

const prefillCapability = (): ReturnType<typeof generationCapability> =>
  generationCapability({
    reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
    turns: { assistantPrefill: true, midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict", explicitPromptCache: false },
  });

test("a delivered prefill sends the continue pair and turns thinking off for the server, unless the user's body decides the prefill", async () => {
  const prefill = prefillCapability();
  const history = [USER_LINE, ASSISTANT_OPENING];
  const params = { effort: "high" } satisfies UserIntent;

  const pair = await send({ providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: prefill }, { params, history });
  expect(pair.body["continue_final_message"]).toBe(true);
  expect(pair.body["add_generation_prompt"]).toBe(false);
  expect(pair.body["chat_template_kwargs"]).toMatchObject({ ["enable_thinking"]: false });
  expect(pair.body).not.toHaveProperty("reasoning_effort");
  expect(warningCodes(pair.events)).toContain(WARNING_CODE.reasoningDroppedForPrefill);

  const noPrefillTurn = await send({ providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: prefill }, { params, history: [USER_LINE] });
  expect(noPrefillTurn.body).not.toHaveProperty("continue_final_message");
  expect(warningCodes(noPrefillTurn.events)).not.toContain(WARNING_CODE.reasoningDroppedForPrefill);

  const theirDecision = await send(
    { providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: prefill, transport: { excludeBody: ["continue_final_message"] } },
    { params, history },
  );
  expect(theirDecision.body).not.toHaveProperty("continue_final_message");
  expect(theirDecision.body).not.toHaveProperty("add_generation_prompt");
  expect(warningCodes(theirDecision.events)).not.toContain(WARNING_CODE.reasoningDroppedForPrefill);
});

test("a messages array the user's body sets is theirs whole: the plan's prefill pair and interlock never touch it", async () => {
  const prefill = prefillCapability();
  const theirs = [{ role: "user", content: "Their own row." }];
  const params = { effort: "high" } satisfies UserIntent;
  const history = [USER_LINE, ASSISTANT_OPENING];

  const control = await send({ providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: prefill }, { params, history });
  expect(control.body["continue_final_message"]).toBe(true);

  const owned = await send(
    { providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: prefill, transport: { includeBody: { messages: theirs } } },
    { params, history },
  );
  expect(owned.body["messages"]).toEqual(theirs);
  expect(owned.body).not.toHaveProperty("continue_final_message");
  expect(owned.body).not.toHaveProperty("add_generation_prompt");
  expect(owned.body["reasoning_effort"]).toBe("high");
  expect(warningCodes(owned.events)).not.toContain(WARNING_CODE.reasoningDroppedForPrefill);
});

test("a reasoning-on turn tells the template to think, but never over an off the user's own body already set", async () => {
  const on = { effort: "high" } satisfies UserIntent;
  const thinks = await send({ providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT }, { params: on });
  expect(thinks.body["chat_template_kwargs"]).toMatchObject({ ["enable_thinking"]: true });

  const theirOff = await send(
    { providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT, extras: { ["chat_template_kwargs"]: { ["enable_thinking"]: false } } },
    { params: on },
  );
  expect(theirOff.body["chat_template_kwargs"]).toMatchObject({ ["enable_thinking"]: false });
});

test("an effort the row cannot spell is dropped with a warning, and one the user's body sets stays", async () => {
  const params = { effort: "high" } satisfies UserIntent;
  const dropped = await send({ capability: EFFORT }, { params });
  expect(dropped.body).not.toHaveProperty("reasoning_effort");
  expect(warningCodes(dropped.events)).toContain(WARNING_CODE.effortDropped);

  const theirs = await send({ capability: EFFORT, extras: { ["reasoning_effort"]: "low" } }, { params });
  expect(theirs.body["reasoning_effort"]).toBe("low");

  const spelled = await send({ providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT }, { params });
  expect(spelled.body["reasoning_effort"]).toBe("high");
});

test("a turn whose reasoning carry is off tells the template not to replay thinking, beside the user's kwargs and never over their decision", async () => {
  const params = { effort: "high", carryReasoning: "off" } satisfies UserIntent;
  const replaying = generationCapability({ reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"], replay: "text" } });
  const control = await send(
    { providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: replaying },
    { params: { effort: "high", carryReasoning: "conversation" } },
  );
  expect(control.body["chat_template_kwargs"]).not.toHaveProperty("preserve_reasoning");

  const carried = await send({ providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT }, { params });
  expect(carried.body["chat_template_kwargs"]).toMatchObject({ ["enable_thinking"]: true, ["preserve_reasoning"]: false });

  const theirKwargs = await send(
    { providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT, extras: { ["chat_template_kwargs"]: { ["custom_flag"]: "x" } } },
    { params },
  );
  expect(theirKwargs.body["chat_template_kwargs"]).toMatchObject({ ["custom_flag"]: "x", ["preserve_reasoning"]: false });

  const theirKey = await send(
    { providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT, extras: { ["chat_template_kwargs"]: { ["preserve_reasoning"]: true } } },
    { params },
  );
  expect(theirKey.body["chat_template_kwargs"]).toMatchObject({ ["preserve_reasoning"]: true });

  const excluded = await send(
    { providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT, transport: { excludeBody: ["chat_template_kwargs"] } },
    { params },
  );
  expect(excluded.body).not.toHaveProperty("chat_template_kwargs");
});

test("template kwargs the user set to a non-object are theirs whole: no thinking switch, budget or preserve key merges into them", async () => {
  const off = { effort: "none", carryReasoning: "off" } satisfies UserIntent;
  const control = await send({ providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT }, { params: off });
  expect(control.body["chat_template_kwargs"]).toMatchObject({ ["enable_thinking"]: false, ["preserve_reasoning"]: false });
  expect(control.body["thinking_token_budget"]).toBe(0);

  const theirs = await send(
    { providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: EFFORT, extras: { ["chat_template_kwargs"]: "raw" } },
    { params: off },
  );
  expect(theirs.body["chat_template_kwargs"]).toBe("raw");
  expect(theirs.body).not.toHaveProperty("thinking_token_budget");
});

const SEES_IMAGES = generationCapability({
  image: { detail: true },
  input: ["text", "image"],
  output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], modalities: ["text", "image"] },
});

function wireRows(body: RecordedRequest["body"]): readonly Record<string, unknown>[] {
  const rows = body["messages"];
  if (!Array.isArray(rows)) {
    throw new Error("the endpoint received no messages array");
  }
  return rows.flatMap((row) => (isPlainObject(row) ? [row] : []));
}

/** The `function` block of the planned tool at `index`, narrowed by the guards like `wireRows`, never asserted. */
function wireTool(body: RecordedRequest["body"], index: number): Record<string, unknown> | undefined {
  const tools = body["tools"];
  if (!Array.isArray(tools)) {
    throw new Error("the endpoint received no tools array");
  }
  const tool = tools[index];
  return isPlainObject(tool) && isPlainObject(tool["function"]) ? tool["function"] : undefined;
}

test("on a floor that sends rows as built, participant names, a prior reply's image and the image detail ride the wire rows, and a messages array the user set takes none of them", async () => {
  // A merging floor writes each speaker into the text instead (the role-floor step); a `none` floor keeps the field.
  const asBuilt = generationCapability({
    image: { detail: true },
    input: ["text", "image"],
    output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema"], modalities: ["text", "image"] },
    turns: { assistantPrefill: false, midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "none", explicitPromptCache: true },
  });
  const picture = "data:image/png;base64,AAAA";
  const history: ChatHistoryMessage[] = [
    {
      role: "user",
      name: "Mira",
      content: [{ type: "text", text: "Look." }, mediaPart({ kind: "image", url: picture })],
    },
    {
      role: "assistant",
      name: "Aria",
      content: [{ type: "text", text: "Seen." }, mediaPart({ kind: "image", url: picture })],
    },
    { role: "user", content: [{ type: "text", text: "Again." }] },
  ];
  const sent = await send({ capability: asBuilt }, { history });
  const [, first, second] = wireRows(sent.body);
  expect(first?.["name"]).toBe("Mira");
  expect(second?.["name"]).toBe("Aria");
  const imageParts = wireRows(sent.body)
    .flatMap((row) => (Array.isArray(row["content"]) ? row["content"] : []))
    .filter((part) => typeof part === "object" && part !== null && "image_url" in part);
  expect(imageParts).toHaveLength(2);
  for (const part of imageParts) {
    expect(part).toMatchObject({ ["image_url"]: { url: picture, detail: DEFAULT_ATTACHMENT_QUALITY.imageDetail } });
  }

  const theirs = [{ role: "user", content: "Their own row." }];
  const owned = await send({ capability: asBuilt, transport: { includeBody: { messages: theirs } } }, { history });
  expect(owned.body["messages"]).toEqual(theirs);
});

// No shipped converter changes the row count, so the guard is driven at the shaper's own door with a converted body one
// row short of the plan: names and media land on no row, and the skip is told under its own code.
test("a converted body whose rows no longer match the plan gets no names or media, and the skip is warned as a reattach skip", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, {
    api: "chat-completions",
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "shaping-model",
    capability: SEES_IMAGES,
  });
  const systemPrompt = { static: SYSTEM_TEXT, dynamic: "" };
  const request = toChatRequest({
    connection,
    params: {},
    systemPrompt,
    history: [
      { role: "user", name: "Mira", content: [{ type: "text", text: "Look." }] },
      { role: "assistant", content: [{ type: "text", text: "Seen." }, mediaPart({ kind: "image", url: "data:image/png;base64,AAAA" })] },
    ],
    signal: new AbortController().signal,
  });
  if (!carriesHistory(request)) {
    throw new Error("a chat-completions request carries its history");
  }
  const plan = buildWirePlan({ systemPrompt, history: floorHistoryOf(request, { user: "wire", assistant: "wire" }) });
  const converted = [
    { role: "system", content: SYSTEM_TEXT },
    { role: "user", content: "Look." },
  ];
  const warnings: ScrubbedWarning[] = [];
  const shaped = shapeOutboundBody(
    { messages: converted },
    { plan, features: connection.features, extras: null, transport: null, chatBody: NO_CHAT_BODY, foldSameRole: false, replyImages: false, warnings },
  );
  expect(shaped["messages"]).toEqual(converted);
  expect(warnings.map(({ code }) => code)).toEqual([WARNING_CODE.rowReattachSkipped]);
});

// Tier-3b-Providers §8: motion goes out as video. The media resolver hands an animated GIF over as `video/mp4`, so
// both a user row and a prior reply that carry one send `video_url`, never `image_url`.
test("a moving picture on a user row and on a prior reply both ride the wire as video", async () => {
  const motion = "data:video/mp4;base64,AAAA";
  const history: ChatHistoryMessage[] = [
    { role: "user", content: [{ type: "text", text: "Watch." }, mediaPart({ kind: "video", url: motion })] },
    { role: "assistant", content: [{ type: "text", text: "Watched." }, mediaPart({ kind: "video", url: motion })] },
    { role: "user", content: [{ type: "text", text: "Again." }] },
  ];
  const sent = await send({ capability: generationCapability({ input: ["text", "image", "video"] }) }, { history });
  const [, user, reply] = wireRows(sent.body);
  for (const row of [user, reply]) {
    const parts = Array.isArray(row?.["content"]) ? row["content"] : [];
    expect(parts).toContainEqual({ type: "video_url", ["video_url"]: { url: motion } });
    expect(nonEmpty(parts).filter((part) => isPlainObject(part) && "image_url" in part)).toEqual([]);
  }
});

// A prior reply's recording, document and text file ride the wire in the spelling the compatible converter gives the same
// attachment on a user row: `input_audio` with a base64 payload and its format, a `file` part holding the PDF's data
// URL, and a text file as the text it holds. None of them is a `video_url`.
test("a prior reply's recording, PDF and text file each ride the wire as their own part kind", async () => {
  const hello = Buffer.from("hello there").toString("base64");
  const history: ChatHistoryMessage[] = [
    { role: "user", content: [{ type: "text", text: "Play it." }] },
    {
      role: "assistant",
      content: [
        { type: "text", text: "Played." },
        mediaPart({ kind: "audio", url: "data:audio/wav;base64,QUJD", mediaType: "audio/wav" }),
        mediaPart({ kind: "audio", url: "data:audio/mpeg;base64,REVG", mediaType: "audio/mpeg" }),
        mediaPart({ kind: "file", url: "data:application/pdf;base64,JVBE", mediaType: "application/pdf" }),
        mediaPart({ kind: "file", url: `data:text/plain;base64,${hello}`, mediaType: "text/plain" }),
      ],
    },
    { role: "user", content: [{ type: "text", text: "Again." }] },
  ];
  const sent = await send({ capability: generationCapability({ input: ["text", "audio", "file"] }) }, { history });
  const [, , reply] = wireRows(sent.body);
  const parts = Array.isArray(reply?.["content"]) ? reply["content"] : [];
  expect(parts).toEqual([
    { type: "text", text: "Played." },
    { type: "input_audio", ["input_audio"]: { data: "QUJD", format: "wav" } },
    { type: "input_audio", ["input_audio"]: { data: "REVG", format: "mp3" } },
    { type: "file", file: { filename: "document.pdf", ["file_data"]: "data:application/pdf;base64,JVBE" } },
    { type: "text", text: "hello there" },
  ]);
});

// A document a URL names has no spelling on this wire, so a prior reply that carries one refuses the turn by name before
// any request leaves. The control is the case above: the same kind as inline data rides. A recording of a format the wire
// has no name for never reaches the body: the route's attachment fit withholds it first, so no `input_audio` part is sent.
test("a prior reply's document a URL names refuses the turn before it is sent, and a recording of an unnamed format is withheld", async () => {
  const withReply = (media: ReturnType<typeof mediaPart>): ChatHistoryMessage[] => [
    { role: "user", content: [{ type: "text", text: "Play it." }] },
    { role: "assistant", content: [{ type: "text", text: "Played." }, media] },
    { role: "user", content: [{ type: "text", text: "Again." }] },
  ];
  const capability = generationCapability({ input: ["text", "audio", "file"] });
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.reject(new Error("a refused turn must not reach the endpoint")) });
  const connection = await wireConnection(root, {
    api: "chat-completions",
    capability,
    task: "chat",
    providerId: providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID),
    model: "shaping-model",
  });
  const linked = await settledProviderError(() =>
    root.app.runtime.executor.runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      params: {},
      systemPrompt: { static: SYSTEM_TEXT, dynamic: "" },
      history: withReply(mediaPart({ kind: "file", url: "https://files.example/report.pdf", mediaType: "application/pdf" })),
    }),
  );
  expect(linked.error).toMatchObject({
    kind: "invalid",
    retryable: false,
    message: "A prior reply's file part rides this wire only as inline data, not a URL",
  });
  const ogg = await send({ capability }, { history: withReply(mediaPart({ kind: "audio", url: "data:audio/ogg;base64,QUJD", mediaType: "audio/ogg" })) });
  const [, , reply] = wireRows(ogg.body);
  expect(reply?.["content"]).toEqual("Played.");
});

// The placement floor sits below the fixture's tiny rows, so a requested depth places its breakpoint.
const CACHEABLE = generationCapability({
  turns: {
    assistantPrefill: false,
    midConversationSystem: false,
    historySystemRows: false,
    roleHandlingFloor: "strict",
    explicitPromptCache: true,
    cacheMinTokens: 1,
  },
});
// The curated openai rows' spelling for a user who TURNED explicit caching on: the default-enabled fact
// (resolve-task reads it into `promptSettings.enabled`; the curated rows ship it `false`) and a placement
// floor lowered off the fixture's tiny rows — the placement arithmetic, not the token estimate, is what
// the receipt arm pins.
const OPENAI_SPELLING = generationCapability({
  turns: {
    assistantPrefill: false,
    midConversationSystem: false,
    historySystemRows: false,
    roleHandlingFloor: "strict",
    explicitPromptCache: true,
    promptCacheFormat: "openai-breakpoint",
    promptCacheDefaultEnabled: true,
    cacheMinTokens: 1,
  },
});
const ANTHROPIC_ON_OPENROUTER = {
  providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
  model: "anthropic/claude-sonnet-5.5",
  capability: CACHEABLE,
} as const;

function contentOf(body: RecordedRequest["body"], index: number): unknown {
  return wireRows(body)[index]?.["content"];
}

test("an OpenRouter cache breakpoint rides its row's last text part, and a tool exchange never holds it", async () => {
  const withText: ChatHistoryMessage[] = [
    { role: "user", content: [{ type: "text", text: "One." }] },
    { role: "assistant", content: [{ type: "text", text: "Two." }] },
    { role: "user", content: [{ type: "text", text: "Three." }] },
  ];
  const own = await send(ANTHROPIC_ON_OPENROUTER, { history: withText, cacheBreakpointDepth: 1 });
  expect(contentOf(own.body, 2)).toEqual([expect.objectContaining({ text: "Two.", ["cache_control"]: expect.anything() })]);
  expect(contentOf(own.body, 1)).toBe("One.");

  const withToolExchange: ChatHistoryMessage[] = [
    { role: "user", content: [{ type: "text", text: "One." }] },
    { role: "assistant", content: [{ type: "text", text: "Two." }] },
    // A within-turn exchange: it postdates the depth's computation, so it is transparent to it.
    { role: "assistant", toolExchange: true, content: [toolCallPart({ toolCallId: toolCallIdSchema.parse("c1"), name: "look", arguments: "{}" })] },
    {
      role: "tool",
      toolExchange: true,
      content: [{ type: "tool-result", toolCallId: toolCallIdSchema.parse("c1"), toolName: "look", output: { type: "text", value: "{}" } }],
    },
    { role: "user", content: [{ type: "text", text: "Three." }] },
  ];
  // A tool exchange is transparent to depth, so the breakpoint lands on the last conversational row before it.
  const moved = await send(ANTHROPIC_ON_OPENROUTER, { history: withToolExchange, cacheBreakpointDepth: 1 });
  expect(contentOf(moved.body, 2)).toEqual([expect.objectContaining({ text: "Two.", ["cache_control"]: expect.anything() })]);
  expect(wireRows(moved.body)[3]).not.toHaveProperty("cache_control");
  expect(wireRows(moved.body)[3]?.["content"]).toBeNull();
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

// The `provider.cache` receipt follows the placement, which is gated on the resolved plan, not on the dialect: a row
// whose curated spelling is `prompt_cache_breakpoint` places real breakpoints and so emits the line.
test("the provider.cache receipt fires on placement, not dialect: a plain openai-compatible row that spells the breakpoint format gets the line", async () => {
  const history: ChatHistoryMessage[] = [
    { role: "user", content: [{ type: "text", text: "One." }] },
    { role: "assistant", content: [{ type: "text", text: "Two." }] },
    { role: "user", content: [{ type: "text", text: "Three." }] },
  ];
  const sent = await send(
    { capability: OPENAI_SPELLING, promptCache: { enabled: true, cacheSystem: false, historyDepth: null, ttl: "1h" } },
    { history, cacheBreakpointDepth: 1 },
  );
  // The wire bytes first: the placed breakpoint was translated to the provider's spelling.
  expect(JSON.stringify(sent.body), "the breakpoint was sent in the openai spelling").toContain("prompt_cache_breakpoint");
  const cache = lastReceipt(sent.receipts, PROVIDER_CACHE_EVENT);
  expect(cache["breakpointsPlaced"], "the receipt counts the breakpoint the placer wrote").toBe(1);
});

// The gate's other side: the same row with no depth request places no breakpoint, and the zero-placement
// turn logs no cache receipt — placement, never dialect.
test("the provider.cache receipt stays silent on a zero-placement turn", async () => {
  const history: ChatHistoryMessage[] = [
    { role: "user", content: [{ type: "text", text: "One." }] },
    { role: "assistant", content: [{ type: "text", text: "Two." }] },
    { role: "user", content: [{ type: "text", text: "Three." }] },
  ];
  const sent = await send({ capability: OPENAI_SPELLING, promptCache: { enabled: true, cacheSystem: false, historyDepth: null, ttl: "1h" } }, { history });
  expect(
    nonEmpty(sent.receipts).some((line) => line.includes(`"event":"${PROVIDER_CACHE_EVENT}"`)),
    "no placement, no receipt",
  ).toBe(false);
});

test("same-role rows fold into one message of parts on a block-end-preserving prefix, each marker on its own part, and stay separate elsewhere", async () => {
  const history: ChatHistoryMessage[] = [
    { role: "user", content: [{ type: "text", text: "One." }] },
    { role: "user", content: [{ type: "text", text: "Uno." }] },
    { role: "assistant", content: [{ type: "text", text: "Two." }] },
    { role: "user", content: [{ type: "text", text: "Three." }] },
  ];
  const folded = await send(ANTHROPIC_ON_OPENROUTER, { history, cacheBreakpointDepth: 2 });
  expect(contentOf(folded.body, 1)).toEqual([{ type: "text", text: "One." }, expect.objectContaining({ text: "Uno.", ["cache_control"]: expect.anything() })]);
  expect(wireRows(folded.body)).toHaveLength(4);

  // A floor that passes rows through preserves no block ends, so the wire folds nothing and neither does the role floor.
  const passThrough = generationCapability({
    turns: {
      assistantPrefill: false,
      midConversationSystem: false,
      historySystemRows: false,
      roleHandlingFloor: "none",
      explicitPromptCache: true,
      cacheMinTokens: 1,
    },
  });
  const plain = await send({ capability: passThrough }, { history });
  expect(wireRows(plain.body)).toHaveLength(5);
});

test("a tool-call row and a replayed-reasoning row keep their own message when same-role rows fold, and a named row folds with its speaker written in", async () => {
  const replaying = generationCapability({
    reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"], replay: "text" },
    turns: { assistantPrefill: false, midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict", explicitPromptCache: true },
  });
  const history: ChatHistoryMessage[] = [
    { role: "user", content: [{ type: "text", text: "One." }] },
    { role: "user", name: "Mira", content: [{ type: "text", text: "Two." }] },
    { role: "assistant", content: [{ type: "text", text: "Three." }] },
    { role: "assistant", content: [toolCallPart({ toolCallId: toolCallIdSchema.parse("c1"), name: "look", arguments: "{}" })] },
    { role: "tool", content: [{ type: "tool-result", toolCallId: toolCallIdSchema.parse("c1"), toolName: "look", output: { type: "text", value: "{}" } }] },
    { role: "assistant", content: [{ type: "text", text: "Four." }] },
    {
      role: "assistant",
      content: [
        reasoningPart({ type: "reasoning", text: "A thought.", meta: { openrouter: { reasoningDetails: [{ type: "reasoning.text", text: "A thought." }] } } }),
        { type: "text", text: "Five." },
      ],
    },
    { role: "user", content: [{ type: "text", text: "Six." }] },
  ];
  const sent = await send({ ...ANTHROPIC_ON_OPENROUTER, capability: replaying }, { history, params: { effort: "high", carryReasoning: "conversation" } });
  const rows = wireRows(sent.body);
  // Only the two user rows fold: every other row is still its own wire message, in order, after the system row.
  expect(rows.map((row) => row["role"])).toEqual(["system", "user", "assistant", "assistant", "tool", "assistant", "assistant", "user"]);
  expect(contentOf(sent.body, 1)).toEqual([
    { type: "text", text: "One." },
    { type: "text", text: inlineSpeaker("Mira", "Two.") },
  ]);
  expect(rows[1]).not.toHaveProperty("name");
  expect(rows[3]).toHaveProperty("tool_calls");
});

test("a plain same-role pair and a named row after it fold into one message, the speaker written in", async () => {
  const history: ChatHistoryMessage[] = [
    { role: "user", content: [{ type: "text", text: "One." }] },
    { role: "user", content: [{ type: "text", text: "Two." }] },
    { role: "user", name: "Mira", content: [{ type: "text", text: "Three." }] },
  ];
  const sent = await send(ANTHROPIC_ON_OPENROUTER, { history });
  expect(wireRows(sent.body).map((row) => row["role"])).toEqual(["system", "user"]);
  expect(contentOf(sent.body, 1)).toEqual([
    { type: "text", text: "One." },
    { type: "text", text: "Two." },
    { type: "text", text: inlineSpeaker("Mira", "Three.") },
  ]);
});

test("an image detail is stamped only where the capability admits one", async () => {
  const picture = "data:image/png;base64,AAAA";
  const history: ChatHistoryMessage[] = [
    {
      role: "user",
      content: [{ type: "text", text: "Look." }, mediaPart({ kind: "image", url: picture })],
    },
  ];
  const without = generationCapability({ input: ["text", "image"] });
  const sent = await send({ capability: without }, { history });
  const images = wireRows(sent.body)
    .flatMap((row) => (Array.isArray(row["content"]) ? row["content"] : []))
    .filter((part) => typeof part === "object" && part !== null && "image_url" in part);
  expect(images).toHaveLength(1);
  expect(images[0]).toMatchObject({ ["image_url"]: { url: picture } });
  expect(images[0]).not.toHaveProperty("image_url.detail");

  const admits = await send({ capability: SEES_IMAGES }, { history });
  expect(JSON.stringify(admits.body["messages"])).toContain(DEFAULT_ATTACHMENT_QUALITY.imageDetail);
});

test("a messages array the user set keeps its own cache marker where they put it", async () => {
  const theirs = [{ role: "user", content: [{ type: "text", text: "Their row." }], ["cache_control"]: { type: "ephemeral" } }];
  const history: ChatHistoryMessage[] = [{ role: "user", content: [{ type: "text", text: "Ours." }] }];
  const sent = await send({ ...ANTHROPIC_ON_OPENROUTER, transport: { includeBody: { messages: theirs } } }, { history, cacheBreakpointDepth: 0 });
  expect(sent.body["messages"]).toEqual(theirs);
});

test("a reply that may carry an image asks for both modalities, and the user's own modalities stand", async () => {
  const wants = { replyMedia: "text+image" } satisfies UserIntent;
  const control = await send({ capability: SEES_IMAGES }, { params: {} });
  expect(control.body).not.toHaveProperty("modalities");

  const asked = await send({ capability: SEES_IMAGES }, { params: wants });
  expect(asked.body["modalities"]).toEqual(["text", "image"]);

  const theirs = await send({ capability: SEES_IMAGES, extras: { modalities: ["text"] } }, { params: wants });
  expect(theirs.body["modalities"]).toEqual(["text"]);
});

test("a mandatory-reasoning model keeps its thinking and its effort through a delivered prefill", async () => {
  const mandatory = generationCapability({
    reasoning: { mode: "effort", enabled: true, mandatory: true, effortLevels: ["low", "medium", "high"] },
    turns: { assistantPrefill: true, midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict", explicitPromptCache: false },
  });
  const params = { effort: "high" } satisfies UserIntent;
  const history = [USER_LINE, ASSISTANT_OPENING];

  const sent = await send({ providerId: providerIdSchema.parse(VLLM_PROVIDER_ID), capability: mandatory }, { params, history });
  expect(sent.body["continue_final_message"]).toBe(true);
  expect(sent.body["chat_template_kwargs"]).toMatchObject({ ["enable_thinking"]: true });
  expect(sent.body["reasoning_effort"]).toBe("high");
  expect(warningCodes(sent.events)).not.toContain(WARNING_CODE.reasoningDroppedForPrefill);
});

test("the shipped deepseek row spells effort words literally, turns thinking off with `none`, and never writes template kwargs", async () => {
  const deepseek = providerIdSchema.parse("deepseek");
  const capability = generationCapability({ reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "high", "max"] } });

  const on = await send({ providerId: deepseek, capability }, { params: { effort: "high" } });
  expect(on.body["reasoning_effort"]).toBe("high");
  expect(on.body).not.toHaveProperty("chat_template_kwargs");

  // The row's `effortMaxLiteral`: our `max` rides the wire as the word the vendor spells, not the V4 `xhigh`
  // mapping — DeepSeek's own enum includes `max` and silently down-maps `xhigh`.
  const max = await send({ providerId: deepseek, capability }, { params: { effort: "max" } });
  expect(max.body["reasoning_effort"]).toBe("max");

  const mapped = await send({ capability, declaredFeatures: { effort: EFFORT_SPELLING.reasoningEffort } }, { params: { effort: "max" } });
  expect(mapped.body["reasoning_effort"]).toBe("xhigh");

  // `thinkingOff: "reasoning_effort"`: the off is the effort word itself, no kwargs beside it.
  const off = await send({ providerId: deepseek, capability }, { params: { effort: "none" } });
  expect(off.body["reasoning_effort"]).toBe("none");
  expect(off.body).not.toHaveProperty("chat_template_kwargs");
});

test("a `prefix-flag` row stamps the converted trailing assistant row and rides that turn on the beta route alone", async () => {
  const deepseek = providerIdSchema.parse("deepseek");
  const prefill = prefillCapability();
  const params = { effort: "high" } satisfies UserIntent;
  const history = [USER_LINE, ASSISTANT_OPENING];

  const stamped = await send({ providerId: deepseek, capability: prefill }, { params, history });
  expect(wireRows(stamped.body).at(-1)).toMatchObject({ role: "assistant", content: "Once upon a", prefix: true });
  expect(stamped.url).toContain("/beta/v1/chat/completions");

  // The route and the stamp share the prefill gate: a turn that does not end on an assistant row keeps the
  // prod base and gets no stamp anywhere in the array.
  const plain = await send({ providerId: deepseek, capability: prefill }, { params, history: [USER_LINE] });
  expect(plain.url).not.toContain("/beta");
  expect(JSON.stringify(plain.body["messages"])).not.toContain("prefix");

  // A `messages` array the user owns is never stamped, but the route is the stamping gate's superset: the
  // turn still rides `/beta`, where both spellings answer.
  const theirs = [{ role: "user", content: "Their own row." }];
  const owned = await send({ providerId: deepseek, capability: prefill, transport: { includeBody: { messages: theirs } } }, { params, history });
  expect(owned.body["messages"]).toEqual(theirs);
  expect(owned.url).toContain("/beta/v1/chat/completions");
});

// The steered chain of thought (`prefillReasoning`, `docs/law/deepseek-api-surface.md` "Assistant prefill and
// continuation"): the seeded `reasoning_content` on the continue row IS the model's thinking — measured 6/6, the
// answer follows the seed and the model writes no reasoning of its own. Red-proof: lift the seed stamp out of
// rule 5a (`body.ts`) and the continue row keeps its flag but sheds the seed, which the first assertion catches.
test("the continue row carries the authored chain of thought beside the prefix stamp, and an unstampeable turn drops it loudly", async () => {
  const deepseek = providerIdSchema.parse("deepseek");
  const prefill = prefillCapability();
  const params = { effort: "high" } satisfies UserIntent;
  const seed = "(He leans on my counter, dripping on the wood I just polished. I answer short, and in Spanish: azul.)";

  const stamped = await send({ providerId: deepseek, capability: prefill }, { params, history: [USER_LINE, ASSISTANT_OPENING], prefillReasoning: seed });
  expect(wireRows(stamped.body).at(-1)).toMatchObject({ role: "assistant", content: "Once upon a", prefix: true, ["reasoning_content"]: seed });

  // No assistant tail, no continue row, no silent rider on some other row: the seed drops with its own code.
  const dropped = await send({ providerId: deepseek, capability: prefill }, { params, history: [USER_LINE], prefillReasoning: seed });
  expect(JSON.stringify(dropped.body["messages"])).not.toContain("reasoning_content");
  expect(warningCodes(dropped.events)).toContain(WARNING_CODE.prefillReasoningDropped);

  // The plain prefill turn is unchanged: the stamp rides alone, no empty seed appears.
  const plain = await send({ providerId: deepseek, capability: prefill }, { params, history: [USER_LINE, ASSISTANT_OPENING] });
  expect(JSON.stringify(plain.body["messages"])).not.toContain("reasoning_content");
});

const LLAMA_URL = "http://box.local:8080/v1";

/** One chat turn on the shipped llama-cpp row, whose `/tokenize` answers one token per space-led word of the phrase. */
async function sendLlama(params: UserIntent): Promise<{ readonly body: RecordedRequest["body"]; readonly events: readonly ChatEvent[] }> {
  const chats: RecordedRequest[] = [];
  using chat = openAiServer(chats, () => ({}));
  const server: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/tokenize")) {
      const pieces = z
        .string()
        .parse((await recordRequest(request)).body["content"])
        .split(/(?= )/u);
      const tokens = pieces.map((piece) => ({ id: Array.from(piece).reduce((sum, char) => sum + (char.codePointAt(0) ?? 0), 0), piece }));
      return Response.json({ tokens });
    }
    return chat.execute(request);
  };
  await using root = await createRuntimeRoot({ providerFetch: server });
  const connection = await wireConnection(root, { task: "chat", providerId: providerIdSchema.parse("llama-cpp"), model: "local-model", baseUrl: LLAMA_URL });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: await root.app.runtime.wordedIntent(connection, params, null),
    systemPrompt: { static: SYSTEM_TEXT, dynamic: "" },
    history: [USER_LINE],
  });
  const [first] = chats;
  if (first === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return { body: first.body, events: turn.events };
}

function droppedPhraseWarnings(events: readonly ChatEvent[]): string[] {
  return events.flatMap((event) =>
    event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped && event.knob === "bannedStrings" ? [event.message] : [],
  );
}

/** The counts a banned-phrase drop carries: present only when some phrases still rode. */
function droppedPhraseCounts(events: readonly ChatEvent[]): readonly (ResolvedWarning["partial"] | null)[] {
  return events.flatMap((event) =>
    event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped && event.knob === "bannedStrings" ? [event.partial ?? null] : [],
  );
}

/** Why each banned-phrase drop says it happened: the closed cause that rides the chat bus in place of the phrases. */
function droppedPhraseCauses(events: readonly ChatEvent[]): readonly (ResolvedWarning["cause"] | null)[] {
  return events.flatMap((event) =>
    event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped && event.knob === "bannedStrings" ? [event.cause ?? null] : [],
  );
}

// llama.cpp tokenizes a string `logit_bias` key and biases every one of its tokens for the whole reply, so a
// multi-token phrase sent there would ban each of its words everywhere.
test("on llama.cpp a one-token banned phrase rides as a false bias, and a multi-token phrase is dropped by name instead of banning its words", async () => {
  const mixed = await sendLlama({ bannedStrings: ["Ozymandias", "her spine"], logitBias: { "42": -5 } });
  expect(mixed.body["logit_bias"]).toEqual({ "42": -5, ["Ozymandias"]: false });
  const [dropped, ...more] = droppedPhraseWarnings(mixed.events);
  expect(dropped).toContain('"her spine"');
  expect(dropped).not.toContain("Ozymandias");
  expect(more).toEqual([]);
  // A partial drop says how many rode, so the notice can say the rest were sent.
  expect(droppedPhraseCounts(mixed.events)).toEqual([{ dropped: 1, sent: 1 }]);
  // The server's own rule is why, which the user can reword around.
  expect(droppedPhraseCauses(mixed.events)).toEqual(["sequence"]);

  const onlyMulti = await sendLlama({ bannedStrings: ["her spine"] });
  expect(onlyMulti.body).not.toHaveProperty("logit_bias");
  expect(droppedPhraseWarnings(onlyMulti.events)).toHaveLength(1);
  expect(droppedPhraseCounts(onlyMulti.events)).toEqual([null]);
  expect(droppedPhraseCauses(onlyMulti.events)).toEqual(["sequence"]);
});

const VLLM = providerIdSchema.parse(VLLM_PROVIDER_ID);
const ENVELOPE = { samplerEnvelope: "vllm-xargs" } as const satisfies EndpointFeatures;
const THINKS = declaredCapabilitySchema.parse({
  kind: "generation",
  generation: { reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "high"] } },
});

test("on a stock vLLM row every sampler rides the top level and no envelope is sent", async () => {
  const stock = await send({ providerId: VLLM }, { params: { minP: 0.05, repetitionPenalty: 1.1, logitBias: { "42": -5 } } });
  expect(stock.body).not.toHaveProperty("vllm_xargs");
  expect(stock.body["min_p"]).toBe(0.05);
  expect(stock.body["repetition_penalty"]).toBe(1.1);
  expect(stock.body["logit_bias"]).toEqual({ "42": -5 });
});

test("a vLLM row that declares the envelope sends the extended samplers, min-p and the bias inside vllm_xargs under llama.cpp's names", async () => {
  const params = {
    minP: 0.05,
    topA: 0.2,
    topNSigma: 1.5,
    xtcProbability: 0.5,
    xtcThreshold: 0.1,
    dryMultiplier: 0.8,
    dryBase: 1.75,
    dryAllowedLength: 2,
    dryPenaltyLastN: 512,
    drySequenceBreakers: ["\n", ":"],
    dynatempRange: 0.5,
    dynatempExponent: 1,
    smoothingFactor: 0.3,
    smoothingCurve: 1,
    adaptiveTarget: 0.5,
    adaptiveDecay: 0.9,
    logitBias: { "42": -5, "7": 2 },
  } satisfies UserIntent;
  const sent = await send({ providerId: VLLM, declaredFeatures: ENVELOPE }, { params });
  expect(sent.body["vllm_xargs"]).toEqual({
    ["min_p"]: 0.05,
    ["top_a"]: 0.2,
    ["top_n_sigma"]: 1.5,
    ["xtc_probability"]: 0.5,
    ["xtc_threshold"]: 0.1,
    ["dry_multiplier"]: 0.8,
    ["dry_base"]: 1.75,
    ["dry_allowed_length"]: 2,
    ["dry_penalty_last_n"]: 512,
    ["dry_sequence_breakers"]: ["\n", ":"],
    ["dynatemp_range"]: 0.5,
    ["dynatemp_exponent"]: 1,
    ["smoothing_factor"]: 0.3,
    ["smoothing_curve"]: 1,
    ["adaptive_target"]: 0.5,
    ["adaptive_decay"]: 0.9,
    ["bias_token_ids"]: [7, 42],
    ["bias_logprobs"]: [2, -5],
  });
  // Nothing the envelope carries is also sent native: vLLM refuses a native min-p or bias under speculative decoding.
  for (const key of ["min_p", "logit_bias", "dry_multiplier", "xtc_probability", "top_n_sigma"]) {
    expect(sent.body).not.toHaveProperty(key);
  }
});

// The unbake takes away what a Custom row assumed, never what the connection says: a declared envelope or a declared
// sampler set is the user's word and still reaches the wire.
test("a Custom connection that declares the vLLM envelope, or its own sampler set, still sends those knobs", async () => {
  const enveloped = await send({ declaredFeatures: ENVELOPE }, { params: { minP: 0.05, dryMultiplier: 0.8, dryBase: 1.75 } });
  expect(enveloped.body["vllm_xargs"]).toEqual({ ["min_p"]: 0.05, ["dry_multiplier"]: 0.8, ["dry_base"]: 1.75 });
  expect(enveloped.body).not.toHaveProperty("min_p");

  const declared = declaredCapabilitySchema.parse({
    kind: "generation",
    server: { detectServer: false },
    generation: { sampling: { topK: { min: 0, max: 100 }, minP: { min: 0, max: 1 } } },
  });
  const own = await send({ declared }, { params: { topK: 40, minP: 0.05 } });
  expect(own.body["top_k"]).toBe(40);
  expect(own.body["min_p"]).toBe(0.05);
  expect(own.body).not.toHaveProperty("vllm_xargs");
});

test("on the envelope a repetition range moves the penalty in beside the window, and without one the penalty stays native", async () => {
  const windowed = await send({ providerId: VLLM, declaredFeatures: ENVELOPE }, { params: { repetitionPenalty: 1.1, repetitionPenaltyRange: 256 } });
  expect(windowed.body["vllm_xargs"]).toEqual({ ["repetition_penalty"]: 1.1, ["repeat_last_n"]: 256 });
  expect(windowed.body).not.toHaveProperty("repetition_penalty");

  const whole = await send({ providerId: VLLM, declaredFeatures: ENVELOPE }, { params: { repetitionPenalty: 1.1 } });
  expect(whole.body["repetition_penalty"]).toBe(1.1);
  expect(whole.body).not.toHaveProperty("vllm_xargs");
});

test("on the envelope a thinking turn asks the server not to end inside its reasoning, and a turn that does not think sends no such key", async () => {
  const thinking = await send(
    {
      providerId: VLLM,
      declared: {
        ...THINKS,
        server: { detectServer: false },
        routes: [
          { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: ENVELOPE },
          { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: ENVELOPE },
        ],
      },
    },
    { params: { effort: "high" } },
  );
  expect(thinking.body["vllm_xargs"]).toEqual({ ["close_thinking"]: true });

  const off = await send(
    {
      providerId: VLLM,
      declared: {
        ...THINKS,
        server: { detectServer: false },
        routes: [
          { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: ENVELOPE },
          { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: ENVELOPE },
        ],
      },
    },
    { params: { effort: "none" } },
  );
  expect(off.body).not.toHaveProperty("vllm_xargs");
});

test("on the envelope a prefill turn whose continuation turned thinking off asks nothing about reasoning, though the user asked to think", async () => {
  const prefill = { capability: prefillCapability(), declaredFeatures: ENVELOPE };
  const continued = await send({ providerId: VLLM, ...prefill }, { params: { effort: "high" }, history: [USER_LINE, ASSISTANT_OPENING] });
  expect(continued.body["continue_final_message"]).toBe(true);
  expect(continued.body).not.toHaveProperty("vllm_xargs");
  // Control: the same route on a turn that does not continue thinks, and asks the server not to end inside it.
  const opened = await send({ providerId: VLLM, ...prefill }, { params: { effort: "high" } });
  expect(opened.body["vllm_xargs"]).toEqual({ ["close_thinking"]: true });
});

// vLLM's `bad_words` bans the bare phrase and adds the space-led form, the one met mid-sentence, only when it has
// the bare form's token count (`SamplingParams.update_from_tokenizer`).
test("on stock vLLM a banned phrase rides bad_words only when vLLM also bans it mid-sentence, and the rest drop by name with counts", async () => {
  const tokenized: string[] = [];
  const mixed = await send({ providerId: VLLM }, { params: { bannedStrings: ["her spine", "waving"] }, tokenized });
  expect(mixed.body["bad_words"]).toEqual(["her spine"]);
  // Stock vLLM is no antislop proxy: the phrases never also ride its top-level field.
  expect(mixed.body).not.toHaveProperty("banned_strings");
  expect(tokenized).toEqual(expect.arrayContaining(["waving", " waving", "her spine", " her spine"]));
  const [dropped, ...more] = droppedPhraseWarnings(mixed.events);
  expect(dropped).toContain('"waving"');
  expect(dropped).not.toContain("her spine");
  expect(more).toEqual([]);
  expect(droppedPhraseCounts(mixed.events)).toEqual([{ dropped: 1, sent: 1 }]);
  expect(droppedPhraseCauses(mixed.events)).toEqual(["sequence"]);

  const none = await send({ providerId: VLLM }, { params: { bannedStrings: ["waving"] } });
  expect(none.body).not.toHaveProperty("bad_words");
  expect(droppedPhraseCounts(none.events)).toEqual([null]);
  expect(droppedPhraseCauses(none.events)).toEqual(["sequence"]);
});

// A row that spells the vLLM phrase ban but names no tokenize endpoint cannot check a phrase, so none ride: a fault of the
// connection, not of the phrase, and the one cause whose fix is not rewording.
test("a banned phrase on a row with no tokenize endpoint drops whole with the tokenizer as its cause, never the server's rule", async () => {
  const unchecked = await send(
    {
      capability: generationCapability({ sampling: { bannedStrings: true } }),
      declaredFeatures: { detectServer: false, bannedStringsSpelling: "vllm-bad-words" },
    },
    { params: { bannedStrings: ["her spine"] } },
  );
  expect(unchecked.body).not.toHaveProperty("bad_words");
  expect(droppedPhraseCounts(unchecked.events)).toEqual([null]);
  expect(droppedPhraseCauses(unchecked.events)).toEqual(["tokenizer"]);
});

// The space-led form must start on another token than the bare phrase: a spaced form that begins on the same token is
// the bare phrase again, banned only where no space precedes it.
test("on stock vLLM a phrase whose space-led form starts on the bare phrase's own token is dropped, though the token counts agree", async () => {
  const ids = new Map<string, readonly number[]>([
    ["her spine", [1, 2]],
    [" her spine", [1, 3]],
    ["kept phrase", [10, 11]],
    [" kept phrase", [12, 13]],
  ]);
  const sent = await send({ providerId: VLLM }, { params: { bannedStrings: ["her spine", "kept phrase"] }, tokenizer: (text) => ids.get(text) ?? [] });
  expect(sent.body["bad_words"]).toEqual(["kept phrase"]);
  const [dropped] = droppedPhraseWarnings(sent.events);
  expect(dropped).toContain('"her spine"');
  expect(dropped).not.toContain("kept phrase");
  expect(droppedPhraseCounts(sent.events)).toEqual([{ dropped: 1, sent: 1 }]);
  expect(droppedPhraseCauses(sent.events)).toEqual(["sequence"]);
});

test("on stock vLLM every phrase vLLM also bans mid-sentence rides bad_words, and a turn that drops none says nothing about the knob", async () => {
  const sent = await send({ providerId: VLLM }, { params: { bannedStrings: ["her spine", "his gaze"] } });
  expect(sent.body["bad_words"]).toEqual(["her spine", "his gaze"]);
  expect(droppedPhraseWarnings(sent.events)).toEqual([]);
  expect(droppedKnobs(sent.events)).toEqual([]);
});

// A `list` row, which a row names no other spelling for, takes the phrases whole under its own key: nothing to tokenize.
test("a row that spells the phrase ban as a list sends every phrase whole and asks its server to tokenize nothing", async () => {
  const phrases = ["her spine", "waving"];
  for (const declaredFeatures of [
    { detectServer: false },
    { detectServer: false, bannedStringsSpelling: "list" },
  ] as const satisfies readonly EndpointFeatures[]) {
    const tokenized: string[] = [];
    const sent = await send(
      { capability: generationCapability({ sampling: { bannedStrings: true } }), declaredFeatures },
      { params: { bannedStrings: phrases }, tokenized },
    );
    expect(sent.body["banned_strings"]).toEqual(phrases);
    expect(tokenized).toEqual([]);
    expect(droppedPhraseWarnings(sent.events)).toEqual([]);
  }
});

test("a word-keyed logit bias on the vLLM envelope rides as its words' token ids beside the id keys, never as a word key", async () => {
  const tokenized: string[] = [];
  const sent = await send({ providerId: VLLM, declaredFeatures: ENVELOPE }, { params: { logitBias: { waving: -5, "42": 2 } }, tokenized });
  // The toy tokenizer splits a bare "waving" into "w" (119) and "aving" (533), and the server's own bias takes ids only.
  expect(tokenized).toEqual(["waving"]);
  expect(sent.body["vllm_xargs"]).toEqual({ ["bias_token_ids"]: [42, 119, 533], ["bias_logprobs"]: [2, -5, -5] });
  expect(sent.body).not.toHaveProperty("logit_bias");
});

const SLOP_FIELDS = ["slop_list", "slop_strength", "slop_allow"] as const;

/** The knobs a turn reported it did not apply. */
function droppedKnobs(events: readonly ChatEvent[]): unknown[] {
  return events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped ? [event.knob] : []));
}

test("an antislop connection sends every banned phrase whole at the top level, with the preset's slop list and the room's names beside it", async () => {
  const tokenized: string[] = [];
  const names = ["Mary Jane Watson", "Mary", "Jane", "Watson", "Nate"];
  const sent = await send(
    { providerId: VLLM, declaredFeatures: { antislop: true } },
    { params: { bannedStrings: ["her spine", "waving"], slopList: "flashnext", slopStrength: 2 }, slopAllowNames: names, tokenized },
  );
  expect(sent.body["banned_strings"]).toEqual(["her spine", "waving"]);
  expect(sent.body["slop_list"]).toBe("flashnext");
  expect(sent.body["slop_strength"]).toBe(2);
  expect(sent.body["slop_allow"]).toEqual(names);
  expect(sent.body).not.toHaveProperty("bad_words");
  expect(tokenized).toEqual([]);
  expect(droppedPhraseWarnings(sent.events)).toEqual([]);
  expect(droppedKnobs(sent.events)).toEqual([]);
});

test("an antislop connection whose Responses route carries a sampler body sends the room's names beside the slop list there too", async () => {
  const names = ["Mary Jane Watson", "Nate"];
  const sent = await send(
    { providerId: VLLM, api: "responses", declaredFeatures: { antislop: true, samplerCarriage: "body" } },
    { params: { slopList: "flashnext", slopStrength: 2 }, slopAllowNames: names },
  );
  expect(new URL(sent.url).pathname.endsWith(RESPONSES_PATH)).toBe(true);
  expect(sent.body["slop_list"]).toBe("flashnext");
  expect(sent.body["slop_allow"]).toEqual(names);
});

// A Responses route takes the phrase ban only where its connection declares both the ban and a sampler body, as the stock
// vLLM body has no `bad_words`. There the phrases go through the same check as on chat, never out unchecked.
test("a Responses route that bans phrases by vLLM's rule checks them as chat does, and drops what it cannot check by name", async () => {
  const sent = await send(
    {
      providerId: VLLM,
      api: "responses",
      capability: generationCapability({ sampling: { bannedStrings: true } }),
      declaredFeatures: { samplerCarriage: "body", bannedStringsSpelling: "vllm-bad-words" },
    },
    { params: { bannedStrings: ["her spine", "waving"] } },
  );
  expect(new URL(sent.url).pathname.endsWith(RESPONSES_PATH)).toBe(true);
  expect({ banned: sent.body["banned_strings"], bad: sent.body["bad_words"], causes: droppedPhraseCauses(sent.events) }).toEqual({
    banned: undefined,
    bad: undefined,
    causes: ["tokenizer"],
  });
});

test("a connection that is no antislop proxy sends none of the preset's slop fields, and the turn names both knobs as not applied", async () => {
  const stock = await send({ providerId: VLLM }, { params: { slopList: "flashnext", slopStrength: 2 }, slopAllowNames: ["Nate"] });
  for (const key of SLOP_FIELDS) {
    expect(stock.body).not.toHaveProperty(key);
  }
  expect(droppedKnobs(stock.events)).toEqual(["slopList", "slopStrength"]);
});

test("an antislop connection whose preset sets no slop list sends the phrases alone, and no slop field without a list", async () => {
  const sent = await send(
    { providerId: VLLM, declaredFeatures: { antislop: true } },
    { params: { bannedStrings: ["her spine"], slopStrength: 2 }, slopAllowNames: ["Nate"] },
  );
  expect(sent.body["banned_strings"]).toEqual(["her spine"]);
  for (const key of SLOP_FIELDS) {
    expect(sent.body).not.toHaveProperty(key);
  }
});

test("a metered row never sends the own-server fields, whatever its connection declares, and the turn says so", async () => {
  const declaredFeatures = { ...ENVELOPE, antislop: true } satisfies EndpointFeatures;
  const params = { bannedStrings: ["waving"], slopList: "rp" } satisfies UserIntent;
  const control = await send({ providerId: VLLM, declaredFeatures }, { params, slopAllowNames: ["Nate"] });
  expect(control.body["slop_list"]).toBe("rp");

  const metered = await send(
    { providerId: providerIdSchema.parse(OPENAI_PROVIDER_ID), capability: generationCapability(), declaredFeatures },
    { params, slopAllowNames: ["Nate"] },
  );
  for (const key of ["vllm_xargs", "banned_strings", "slop_list", "slop_allow"]) {
    expect(metered.body).not.toHaveProperty(key);
  }
  expect(warningCodes(metered.events)).toContain(WARNING_CODE.ownServerFeaturesIgnored);
  expect(warningCodes(control.events)).not.toContain(WARNING_CODE.ownServerFeaturesIgnored);
});

/** The features each own-server notice on the turn names as ignored. */
function ownServerNotices(events: readonly ChatEvent[]): (readonly OwnServerFeature[])[] {
  return events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.ownServerFeaturesIgnored ? [event.features] : []));
}

test("a metered row's turn names only the own-server features its connection declared, and none when it declared none of them", async () => {
  const openai = providerIdSchema.parse(OPENAI_PROVIDER_ID);
  const only = await send({ providerId: openai, capability: generationCapability(), declaredFeatures: { antislop: true } });
  expect(ownServerNotices(only.events)).toEqual([["antislop"]]);
  // Every one declared: one notice names them all, in the order the features are listed.
  const both = await send({ providerId: openai, capability: generationCapability(), declaredFeatures: { antislop: true, phraseBan: true, ...ENVELOPE } });
  expect(ownServerNotices(both.events)).toEqual([OWN_SERVER_FEATURES]);

  // Control: a declaration with no own-server feature on the same row raises nothing, so the notice above is the feature's.
  const unrelated = await send({ providerId: openai, capability: generationCapability(), declaredFeatures: { requestTimeoutMs: 30_000 } });
  expect(ownServerNotices(unrelated.events)).toEqual([]);
  const undeclared = await send({ providerId: openai, capability: generationCapability() });
  expect(ownServerNotices(undeclared.events)).toEqual([]);
});

test("a structured tool is stamped strict only on a route that states strict tools: DeepSeek's plain chat route sends it unstrict", async () => {
  const deepseek = providerIdSchema.parse("deepseek");
  // No `response_format` json_schema carrier and no forced choices: the structured plan rides an offered tool.
  const capability = generationCapability({
    output: { maxTokens: { min: 1, max: 8192 }, structured: [], modalities: ["text"] },
    tools: { parallel: true, requiredChoice: false, namedChoice: false, noneChoice: true, parallelControl: false },
  });
  const format: ResponseFormat = { name: "report", schema: projectJsonSchema(z.object({ mood: z.string() })) };

  // DeepSeek documents strict tools on `/beta` alone, so its plain route, which a structured turn rides first, sends none.
  const plain = await send({ providerId: deepseek, capability }, { responseFormat: format });
  expect(plain.url).not.toContain("/beta");
  expect(plain.body).not.toHaveProperty("response_format");
  expect(wireTool(plain.body, 0)).toMatchObject({ name: "report" });
  expect(wireTool(plain.body, 0)).not.toMatchObject({ strict: true });

  // Control: a second server on the same api whose route states strict tools stamps the same tool strict.
  const strict = await send({ capability, declaredFeatures: { structuredMode: "strict-compatible", strictJson: "default-on" } }, { responseFormat: format });
  expect(strict.url).toContain("/v1/chat/completions");
  expect(wireTool(strict.body, 0)).toMatchObject({ strict: true });
});

test("a chat-completions body carries no stored provider tool call or result, names the drop, and keeps the reply's prose", async () => {
  const search = toolCallIdSchema.parse("srvtoolu_1");
  const reply: ChatHistoryMessage = {
    role: "assistant",
    content: [
      providerItemPart({ type: "tool-call", toolCallId: search, toolName: "web_search", input: '{"query":"oaths"}' }),
      providerItemPart({ type: "tool-result", toolCallId: search, toolName: "web_search", result: [{ encryptedContent: "SEALED-PAGE" }], isError: false }),
      { type: "text", text: "Aye." },
    ],
  };
  const dropped = (events: readonly ChatEvent[]): readonly ChatEvent[] =>
    events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.requestFieldDropped && event.field === REPLAY_DROP_FIELD.providerExecuted);

  const sent = await send({}, { history: [USER_LINE, reply, USER_LINE] });
  const body = JSON.stringify(sent.body["messages"]);
  expect(body).not.toContain("srvtoolu_1");
  expect(body).not.toContain("SEALED-PAGE");
  expect(wireRows(sent.body)).toMatchObject([{ role: "system" }, { role: "user" }, { role: "assistant", content: "Aye." }, { role: "user" }]);
  expect(dropped(sent.events)).toMatchObject([{ route: { api: "chat-completions" } }]);

  // Control: the same history without the provider's items names nothing.
  const plain = await send({}, { history: [USER_LINE, { role: "assistant", content: [{ type: "text", text: "Aye." }] }, USER_LINE] });
  expect(dropped(plain.events)).toEqual([]);
});

test("a reasoning part whose encrypted item a chat-completions route cannot take keeps its prose and loses the item", async () => {
  const reply: ChatHistoryMessage = {
    role: "assistant",
    content: [
      reasoningPart({
        type: "reasoning",
        text: "Weighing the oath.",
        meta: { openai: { itemId: responsesItemIdSchema.parse("rs-1"), encryptedContent: "SEALED-ITEM" } },
      }),
      { type: "text", text: "Aye." },
    ],
  };
  const sent = await send({}, { history: [USER_LINE, reply, USER_LINE] });
  const body = JSON.stringify(sent.body["messages"]);
  expect(body).not.toContain("SEALED-ITEM");
  expect(wireRows(sent.body)[2]).toMatchObject({ role: "assistant", ["reasoning_content"]: "Weighing the oath." });
  expect(
    sent.events.filter(
      (event) => event.kind === "warning" && event.code === WARNING_CODE.requestFieldDropped && event.field === REPLAY_DROP_FIELD.encryptedReasoning,
    ),
  ).toMatchObject([{ route: { api: "chat-completions" } }]);
});

const DYNAMIC_SYSTEM = "It is dusk.";

test("a route that marks its cache sends the per-turn system half as its own row beside the marked static one, and one that does not joins the halves", async () => {
  const marked = await send(ANTHROPIC_ON_OPENROUTER, { dynamicSystem: DYNAMIC_SYSTEM });
  expect(wireRows(marked.body).slice(0, 2)).toEqual([
    { role: "system", content: [{ type: "text", text: SYSTEM_TEXT, ["cache_control"]: expect.anything() }] },
    { role: "system", content: DYNAMIC_SYSTEM },
  ]);

  const joined = await send({ capability: generationCapability() }, { dynamicSystem: DYNAMIC_SYSTEM });
  const systemRows = wireRows(joined.body).filter((row) => row["role"] === "system");
  expect(systemRows).toHaveLength(1);
  expect(String(systemRows[0]?.["content"])).toContain(SYSTEM_TEXT);
  expect(String(systemRows[0]?.["content"])).toContain(DYNAMIC_SYSTEM);
});

const CACHE_DEPTH_UNREACHABLE_EVENT = "provider.cache_depth_unreachable";
const CONVERSATION: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: "One." }] },
  { role: "assistant", content: [{ type: "text", text: "Two." }] },
  { role: "user", content: [{ type: "text", text: "Three." }] },
];
const markedRows = (body: RecordedRequest["body"]): number[] =>
  wireRows(body).flatMap((row, index) => (JSON.stringify(row).includes("cache_control") ? [index] : []));

test("a breakpoint asked deeper than the conversation places nothing and logs the depth, where one the deeper pair only runs off the front of is silent", async () => {
  const tooDeep = await send(ANTHROPIC_ON_OPENROUTER, { history: CONVERSATION, cacheBreakpointDepth: 5 });
  // Only the system row's own marker stands: no history row was marked.
  expect(markedRows(tooDeep.body)).toEqual([0]);
  expect(lastReceipt(tooDeep.receipts, CACHE_DEPTH_UNREACHABLE_EVENT)).toMatchObject({ depth: 5, conversationalRows: 3, applied: null });

  // Depth 1 is in reach: the row above the newest is marked. The pair's deeper leg (depth 3) is past the front, which is no refusal.
  const reachable = await send(ANTHROPIC_ON_OPENROUTER, { history: CONVERSATION, cacheBreakpointDepth: 1 });
  expect(markedRows(reachable.body)).toEqual([0, 2]);
  expect(nonEmpty(reachable.receipts).some((line) => line.includes(CACHE_DEPTH_UNREACHABLE_EVENT))).toBe(false);
});

// Floors are token estimates over the prefix up to the marked row, so one big row moves the shallower marker above a floor
// the deeper one stays under.
const BIG_ROW = "x".repeat(4000);
const FLOORED_CONVERSATION: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: "One." }] },
  { role: "assistant", content: [{ type: "text", text: "Two." }] },
  { role: "user", content: [{ type: "text", text: BIG_ROW }] },
  { role: "assistant", content: [{ type: "text", text: "Four." }] },
  { role: "user", content: [{ type: "text", text: "Five." }] },
];

function flooredOnOpenRouter(cacheMinTokens: number): Omit<typeof ANTHROPIC_ON_OPENROUTER, "model"> & { readonly model: string } {
  // An uncurated model, so no curated row says the route marks a block under the minimum: the system block meets the floor too.
  return {
    ...ANTHROPIC_ON_OPENROUTER,
    model: "acme/plain-model",
    capability: generationCapability({
      turns: {
        promptCacheFormat: "cache-control",
        assistantPrefill: false,
        midConversationSystem: false,
        historySystemRows: false,
        roleHandlingFloor: "strict",
        explicitPromptCache: true,
        cacheMinTokens,
      },
    }),
  };
}

test("a breakpoint whose prefix is under the model's cache minimum is not placed: the deeper of the pair drops alone, and both drop when the shallower is under it", async () => {
  const floor = 300;
  const kept = await send(flooredOnOpenRouter(floor), { history: FLOORED_CONVERSATION, cacheBreakpointDepth: 1 });
  // Depth 1 is the assistant row at wire index 4; depth 3 holds only the two small first rows. The small static system block is under the floor too.
  expect(markedRows(kept.body)).toEqual([4]);

  // The control: a floor every prefix clears places the system block and both of the pair, the deeper one at wire index 2.
  const both = await send(flooredOnOpenRouter(1), { history: FLOORED_CONVERSATION, cacheBreakpointDepth: 1 });
  expect(markedRows(both.body)).toEqual([0, 2, 4]);

  const unmet = await send(flooredOnOpenRouter(100_000), { history: FLOORED_CONVERSATION, cacheBreakpointDepth: 1 });
  expect(markedRows(unmet.body)).toEqual([]);
  // The conversation is deep enough, so this is the floor's refusal and not an unreachable depth.
  expect(nonEmpty(unmet.receipts).some((line) => line.includes(CACHE_DEPTH_UNREACHABLE_EVENT))).toBe(false);
});

test("a history tool result that errored is sent as its text on a wire with no error field, with a warning, and a result that did not error raises none", async () => {
  const call = toolCallIdSchema.parse("c1");
  const history = (output: { readonly type: "text" | "error-text"; readonly value: string }): readonly ChatHistoryMessage[] => [
    USER_LINE,
    { role: "assistant", content: [toolCallPart({ toolCallId: call, name: "look", arguments: "{}" })] },
    { role: "tool", content: [{ type: "tool-result", toolCallId: call, toolName: "look", output }] },
  ];
  const errored = await send({}, { history: history({ type: "error-text", value: "The lookup failed." }) });
  expect(wireRows(errored.body).find((row) => row["role"] === "tool")).toMatchObject({ role: "tool", content: "The lookup failed." });
  expect(warningCodes(errored.events)).toContain(WARNING_CODE.toolResultErrorDropped);

  const fine = await send({}, { history: history({ type: "text", value: "Found." }) });
  expect(wireRows(fine.body).find((row) => row["role"] === "tool")).toMatchObject({ role: "tool", content: "Found." });
  expect(warningCodes(fine.events)).not.toContain(WARNING_CODE.toolResultErrorDropped);
});
