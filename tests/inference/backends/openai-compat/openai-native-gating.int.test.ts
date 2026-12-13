// @subject packages/inference/src/backends/openai-compat/model.ts
// @subject packages/inference/src/backends/openai-compat/chat.ts
// The OpenAI row's chat route is built by `@ai-sdk/openai`'s chat model, and that model gates the request on its own side
// before a byte leaves. Each gate below is read from the installed package (`@ai-sdk/openai@4.0.130`, `dist/index.js`), and
// each case drives a turn through the rebuilt root so a version bump that moves a gate shows as a failing line here:
//
//   - samplers: `getOpenAILanguageModelCapabilities` names a model a reasoning model by its id, and `getArgs` removes
//     temperature, top-p and both penalties from one, with a warning each. `supportsNonReasoningParameters` (gpt-5.1 up
//     to gpt-6, and gpt-6-sol and gpt-6-luna) lets temperature and top-p through when the effort is `none`; the penalties
//     go on every reasoning model;
//   - schemas: `normalizeOpenAIJsonSchema` drops `propertyNames` and a `pattern` with regex lookaround, and rewrites a
//     singleton `allOf: [{ $ref }]` to the bare `$ref`, in a tool's parameters and in a structured request's response
//     format, with a compatibility warning for each of the first two;
//   - service tier: `getArgs` refuses `flex` and `priority` on models the capability table does not list, but only for a
//     tier passed as the typed `serviceTier` option. This package never passes it: a row-stated tier rides the row's
//     `extras` and reaches the body ungated;
//   - cache retention: `getArgs` removes `prompt_cache_retention` from any model with a stated reasoning-effort list
//     (GPT-6 and later) and warns that `promptCacheOptions` is the control there;
//   - reasoning effort: each catalog entry lists its efforts (`none` only on gpt-6-sol and gpt-6-luna, no `minimal` on
//     gpt-5.4 or GPT-6), and `resolveOpenAIReasoningEffort` sends the nearest listed word to an unlisted one, lower first,
//     with a compatibility warning that names the mapping;
//   - output cap: a reasoning model's `max_tokens` is written as `max_completion_tokens`, and any other model keeps
//     `max_tokens`.
//
// Every id below is a key the SDK gates on (an earlier GPT-5 generation, a GPT-4 chat model, GPT-6 sol and luna), so the
// ids stay as written: a current id would not reach the gate a case reads.
// The samplers are stated by a declared capability, so the funnel sends them and the SDK is the only gate in the way.
// The compatible package's route over the same input is the control that the gate is the native factory's.
import type { ProviderId, SamplingRangeKnob } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, EFFORT_LEVELS, OPENAI_PROVIDER_ID, OUTPUT_CAP_FIELD, providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatEvent, ChatHistoryMessage, ChatTool, SentIntent } from "@orb/inference";
import type { JsonObject, JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import { projectJsonSchema, toolInputOf } from "@orb/kit/json-schema";
import { nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { makeChatId, openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, generationCapability, retentionStatingCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

type Connection = Parameters<typeof wireConnection<"chat">>[1];

const OPENAI: ProviderId = providerIdSchema.parse(OPENAI_PROVIDER_ID);
const CUSTOM_OPENAI: ProviderId = providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID);
const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };

// The four samplers `@ai-sdk/openai`'s chat model removes from a reasoning model.
const SAMPLER_KNOBS = ["temperature", "topP", "frequencyPenalty", "presencePenalty"] as const satisfies readonly SamplingRangeKnob[];
type SamplerKnob = (typeof SAMPLER_KNOBS)[number];

/** The wire field each knob is spelled as on a chat-completions body. */
const WIRE_FIELD = {
  temperature: "temperature",
  topP: "top_p",
  frequencyPenalty: "frequency_penalty",
  presencePenalty: "presence_penalty",
} as const satisfies Record<SamplerKnob, string>;

const ASKED = { temperature: 0.7, topP: 0.9, frequencyPenalty: 0.3, presencePenalty: 0.2 } as const satisfies Record<SamplerKnob, number>;

const SAMPLERS_STATED = generationCapability({
  sampling: { temperature: { min: 0, max: 2 }, topP: { min: 0, max: 1 }, frequencyPenalty: { min: -2, max: 2 }, presencePenalty: { min: -2, max: 2 } },
});

interface Turn {
  readonly body: RecordedRequest["body"];
  readonly warnings: readonly Extract<ChatEvent, { readonly kind: "warning" }>[];
}

async function chatTurn(
  providerId: ProviderId,
  model: string,
  options: Pick<Partial<Connection>, "extras" | "capability" | "promptCache" | "declaredFeatures"> & {
    readonly params?: SentIntent;
    readonly tools?: readonly ChatTool[];
  },
): Promise<Turn> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const { params, tools, ...row } = options;
  const connection = await wireConnection(root, { api: "chat-completions", ...row, task: "chat", providerId, model });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    chatId: makeChatId(),
    params: params ?? {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    ...(tools === undefined ? {} : { tools }),
  });
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the chat turn reached no endpoint");
  }
  return { body: first.body, warnings: turn.events.filter((event) => event.kind === "warning") };
}

interface SamplerCell {
  readonly why: string;
  readonly model: string;
  readonly effort: "none" | "medium";
  /** The knobs the model still takes, so the body carries them and the turn names no drop. */
  readonly kept: readonly SamplerKnob[];
}

const SAMPLER_CELLS: readonly SamplerCell[] = [
  // A model with no off-only row, so the SDK's own strip is what drops the four.
  { why: "a reasoning model with thinking on takes none of the four", model: "gpt-5-mini", effort: "medium", kept: [] },
  {
    why: "gpt-5.1 and later take temperature and top-p back with thinking off, and never the penalties",
    model: "gpt-5.4",
    effort: "none",
    kept: ["temperature", "topP"],
  },
  { why: "gpt-5 itself takes none of them, thinking off or not", model: "gpt-5", effort: "none", kept: [] },
  { why: "gpt-6-sol takes temperature and top-p with thinking off", model: "gpt-6-sol", effort: "none", kept: ["temperature", "topP"] },
  { why: "gpt-6.1-sol does not", model: "gpt-6.1-sol", effort: "none", kept: [] },
  { why: "a chat-tuned gpt-5 is not a reasoning model", model: "gpt-5-chat-latest", effort: "none", kept: SAMPLER_KNOBS },
  { why: "gpt-4o is not a reasoning model", model: "gpt-4o", effort: "none", kept: SAMPLER_KNOBS },
];

test.for(SAMPLER_CELLS)("the native route's samplers: $why ($model, effort $effort)", async ({ model, effort, kept }) => {
  const { body, warnings } = await chatTurn(OPENAI, model, { capability: SAMPLERS_STATED, params: { ...ASKED, effort } });
  const sent = SAMPLER_KNOBS.filter((knob) => WIRE_FIELD[knob] in body).map((knob) => [knob, body[WIRE_FIELD[knob]]]);
  expect(Object.fromEntries(sent)).toEqual(Object.fromEntries(kept.map((knob) => [knob, ASKED[knob]])));
  const dropped = warnings.filter((warning) => warning.code === WARNING_CODE.sdkUnsupportedSetting).map((warning) => String(warning.knob));
  expect(dropped.toSorted((a, b) => a.localeCompare(b))).toEqual(SAMPLER_KNOBS.filter((knob) => !kept.includes(knob)).toSorted((a, b) => a.localeCompare(b)));
});

test("on its curated row gpt-5.1 withholds temperature and top-p by name when the effort is unset, and sends them at effort none", async () => {
  const ours = (turn: Turn): readonly string[] =>
    turn.warnings
      .filter((warning) => warning.code === WARNING_CODE.samplingKnobDropped)
      .map((warning) => String(warning.knob))
      .toSorted((a, b) => a.localeCompare(b));
  // The model reasons unless told not to, so an unset effort is a reasoning turn: the funnel drops both, before the SDK.
  const unset = await chatTurn(OPENAI, "gpt-5.1", { params: { temperature: 0.7, topP: 0.9 } });
  expect(nonEmpty(["temperature", "top_p"]).filter((field) => field in unset.body)).toEqual([]);
  expect(ours(unset)).toEqual(["temperature", "topP"]);
  // Control: effort none is the turn that takes them.
  const off = await chatTurn(OPENAI, "gpt-5.1", { params: { temperature: 0.7, effort: "none" } });
  expect([off.body["temperature"], ours(off)]).toEqual([0.7, []]);
});

test("the compatible route sends all four samplers to the same reasoning model, so the stripping is the native factory's", async () => {
  const { body, warnings } = await chatTurn(CUSTOM_OPENAI, "gpt-5.4", { capability: SAMPLERS_STATED, params: { ...ASKED, effort: "medium" } });
  for (const knob of SAMPLER_KNOBS) {
    expect(body[WIRE_FIELD[knob]], knob).toBe(ASKED[knob]);
  }
  expect(nonEmpty(warnings).filter((warning) => warning.code === WARNING_CODE.sdkUnsupportedSetting)).toEqual([]);
});

// A schema OpenAI's grammar refuses in three places: a property-name constraint, a lookaround pattern, and the singleton
// `allOf` a recursive reference is written as.
const REFUSED_SCHEMA: JsonObject = {
  type: "object",
  properties: {
    labels: { type: "object", propertyNames: { type: "string", pattern: "^[a-z]+$" }, additionalProperties: { type: "string" } },
    slug: { type: "string", pattern: "^(?=.*[a-z])[a-z0-9-]+$" },
    child: { allOf: [{ $ref: "#/$defs/node" }] },
  },
  $defs: { node: { type: "object", properties: { name: { type: "string" } } } },
};

const NORMALIZED_SCHEMA: JsonObject = {
  type: "object",
  properties: {
    labels: { type: "object", additionalProperties: { type: "string" } },
    slug: { type: "string" },
    child: { $ref: "#/$defs/node" },
  },
  $defs: { node: { type: "object", properties: { name: { type: "string" } } } },
};

const TOOL: ChatTool = { type: "function", name: "lookup", description: "Look one thing up.", inputSchema: present(toolInputOf(REFUSED_SCHEMA)) };

/** The parameters of the one tool the body carries. */
function toolParameters(body: RecordedRequest["body"]): JsonValue {
  const { tools } = z.object({ tools: z.tuple([z.object({ function: z.object({ parameters: jsonValueSchema }) })]) }).parse(body);
  return tools[0].function.parameters;
}

test("the native route rewrites a tool's schema for OpenAI's grammar and names what it removed", async () => {
  // Effort none: gpt-5.4's Chat route carries tools only with reasoning off; at any other effort the turn goes to Responses.
  const { body, warnings } = await chatTurn(OPENAI, "gpt-5.4", { tools: [TOOL], params: { effort: "none" } });
  expect(toolParameters(body)).toEqual(NORMALIZED_SCHEMA);
  const compatibility = warnings.filter((warning) => warning.code === WARNING_CODE.sdkCompatibility).map((warning) => warning.message);
  expect(compatibility).toHaveLength(2);
  expect(compatibility.some((message) => message.includes("propertyNames"))).toBe(true);
  expect(compatibility.some((message) => message.includes("lookaround"))).toBe(true);
});

test("the compatible route sends the same tool schema untouched, so the rewrite is the native factory's", async () => {
  const { body, warnings } = await chatTurn(CUSTOM_OPENAI, "gpt-5.4", { tools: [TOOL] });
  expect(toolParameters(body)).toEqual(REFUSED_SCHEMA);
  expect(warnings).not.toContainEqual(expect.objectContaining({ code: WARNING_CODE.sdkCompatibility }));
});

/** A structured request's schema as the caller states it: a constrained key and a lookaround pattern, the two constructs
 *  OpenAI's grammar refuses that a zod schema can write. */
const STRUCTURED_SHAPE = projectJsonSchema(
  z.object({ labels: z.record(z.string().regex(/^[a-z]+$/u), z.string()), slug: z.string().regex(/^(?=.*[a-z])[a-z0-9-]+$/u) }),
);

async function structuredSchema(providerId: ProviderId): Promise<string> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: JSON.stringify({ labels: {}, slug: "a" }) }));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "structured",
    providerId,
    model: "gpt-5.4",
    api: "chat-completions",
    capability: generationCapability(),
  });
  await root.app.runtime.executor.structured({
    signal: new AbortController().signal,
    connection,
    inputs: [{ systemPrompt: "Answer in JSON.", userPrompt: "Fill it." }],
    responseFormat: { name: "shape", schema: STRUCTURED_SHAPE },
  });
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the structured turn reached no endpoint");
  }
  // A schema this package projected rides the response format on both routes: the same arm, so the two bodies compare.
  const { ["response_format"]: format } = z
    .object({ ["response_format"]: z.object({ ["json_schema"]: z.object({ schema: jsonValueSchema }) }) })
    .parse(first.body);
  return JSON.stringify(format.json_schema.schema);
}

test("a structured request's schema is rewritten for OpenAI's grammar on the native route, and sent as written on the compatible one", async () => {
  const compatible = await structuredSchema(CUSTOM_OPENAI);
  // The control: the schema as stated does carry both constructs, so their absence below is the factory's rewrite.
  expect(compatible).toContain("propertyNames");
  expect(compatible).toContain("(?=");
  const native = await structuredSchema(OPENAI);
  expect(native).not.toContain("propertyNames");
  expect(native).not.toContain("(?=");
});

// A tier the capability table lists nothing for, on a model it names no processing for: the SDK's gate would refuse it.
const SERVICE_TIER = "flex";
const NO_FLEX_MODEL = "gpt-4o-mini";

test("a row-stated service tier reaches the body ungated, because the SDK's tier gate reads an option this package never sets", async () => {
  const { body, warnings } = await chatTurn(OPENAI, NO_FLEX_MODEL, { extras: { ["service_tier"]: SERVICE_TIER } });
  expect(body["service_tier"]).toBe(SERVICE_TIER);
  expect(nonEmpty(warnings).filter((warning) => warning.message.includes("serviceTier"))).toEqual([]);
});

// A capability that documents 24h retention, with the settings asking for it, so the retention reaches the SDK as the
// typed `promptCacheRetention` option and only the SDK's own gate is in the way.
const RETENTION_STATED = retentionStatingCapability();
const RETENTION = "24h";
const PROMPT_CACHE = { enabled: true, cacheSystem: false, historyDepth: null, ttl: "1h", retention: RETENTION } as const;

interface RetentionCell {
  readonly why: string;
  readonly model: string;
  readonly sent: boolean;
}

const RETENTION_CELLS: readonly RetentionCell[] = [
  { why: "gpt-5.4 sends the retention", model: "gpt-5.4", sent: true },
  { why: "gpt-4o sends the retention", model: "gpt-4o", sent: true },
  { why: "gpt-6.1-sol has a stated effort list, so the retention is removed", model: "gpt-6.1-sol", sent: false },
  { why: "gpt-6-sol has one too", model: "gpt-6-sol", sent: false },
];

test.for(RETENTION_CELLS)("the native route's prompt-cache retention: $why ($model)", async ({ model, sent }) => {
  const { body, warnings } = await chatTurn(OPENAI, model, { capability: RETENTION_STATED, promptCache: PROMPT_CACHE });
  expect(body["prompt_cache_retention"]).toBe(sent ? RETENTION : undefined);
  const refused = warnings.filter((warning) => warning.code === WARNING_CODE.sdkUnsupportedSetting && warning.message.includes("promptCacheRetention"));
  expect(refused).toHaveLength(sent ? 0 : 1);
});

test("the compatible route sends the retention to a gpt-6 model, so the removal is the native factory's", async () => {
  const { body } = await chatTurn(CUSTOM_OPENAI, "gpt-6.1-sol", { capability: RETENTION_STATED, promptCache: PROMPT_CACHE });
  expect(body["prompt_cache_retention"]).toBe(RETENTION);
});

const EFFORTS_STATED = generationCapability({
  reasoning: { mode: "effort", enabled: true, effortLevels: [...EFFORT_LEVELS], displayModes: ["summarized"] },
});

interface EffortCell {
  readonly why: string;
  readonly model: string;
  readonly effort: SentIntent["effort"];
  /** The `reasoning_effort` the body carries. */
  readonly sent: string;
  /** Whether the SDK mapped the asked effort to the nearest one the model's catalog entry lists, and warned. */
  readonly mapped: boolean;
}

const EFFORT_CELLS: readonly EffortCell[] = [
  { why: "gpt-6-sol takes none", model: "gpt-6-sol", effort: "none", sent: "none", mapped: false },
  { why: "gpt-6-luna takes none", model: "gpt-6-luna", effort: "none", sent: "none", mapped: false },
  { why: "gpt-6.1-sol does not take none, so it sends the nearest, low", model: "gpt-6.1-sol", effort: "none", sent: "low", mapped: true },
  { why: "no gpt-6 model takes minimal, so it sends low", model: "gpt-6-sol", effort: "minimal", sent: "low", mapped: true },
  { why: "gpt-6.1-sol takes xhigh", model: "gpt-6.1-sol", effort: "xhigh", sent: "xhigh", mapped: false },
  { why: "gpt-6.1-sol takes high", model: "gpt-6.1-sol", effort: "high", sent: "high", mapped: false },
  { why: "gpt-5.4 lists no minimal either, so it sends low", model: "gpt-5.4", effort: "minimal", sent: "low", mapped: true },
];

test.for(EFFORT_CELLS)("the native route's reasoning-effort list: $why ($model, effort $effort)", async ({ model, effort, sent, mapped }) => {
  const { body, warnings } = await chatTurn(OPENAI, model, { capability: EFFORTS_STATED, params: { effort } });
  expect(body["reasoning_effort"]).toBe(sent);
  // The SDK's own words for the mapping, which reach the turn as its warning.
  const named = warnings.filter((warning) => warning.message.includes(`mapped to effort "${sent}"`));
  expect(named).toHaveLength(mapped ? 1 : 0);
});

// The OpenAI row declares `max_completion_tokens` for every model it serves, and this package renames the SDK's
// `max_tokens` to it on that declaration alone. Stating `max_tokens` on the row takes that rename away, so what is left
// on the body is the SDK's own: a reasoning model's cap written as `max_completion_tokens`, any other model's as
// `max_tokens`.
const OUTPUT_CAP = 1024;
const SDK_SPELLING = { outputCapField: "max_tokens" } as const;

interface CapCell {
  readonly why: string;
  readonly model: string;
  readonly field: "max_tokens" | "max_completion_tokens";
}

const CAP_CELLS: readonly CapCell[] = [
  { why: "a reasoning model's cap is renamed", model: "gpt-5.4", field: OUTPUT_CAP_FIELD.maxCompletionTokens },
  { why: "o3 is a reasoning model too", model: "o3", field: OUTPUT_CAP_FIELD.maxCompletionTokens },
  { why: "gpt-4o keeps max_tokens", model: "gpt-4o", field: OUTPUT_CAP_FIELD.maxTokens },
  { why: "a chat-tuned gpt-5 keeps max_tokens", model: "gpt-5-chat-latest", field: OUTPUT_CAP_FIELD.maxTokens },
];

test.for(CAP_CELLS)("the native route's output cap: $why ($model)", async ({ model, field }) => {
  const { body } = await chatTurn(OPENAI, model, { declaredFeatures: SDK_SPELLING, params: { maxOutputTokens: OUTPUT_CAP } });
  const other = field === OUTPUT_CAP_FIELD.maxTokens ? "max_completion_tokens" : "max_tokens";
  expect(body[field]).toBe(OUTPUT_CAP);
  expect(body[other]).toBeUndefined();
});

test("the row's own declaration renames the cap on a model the SDK would leave alone, and the compatible route sends max_tokens to a reasoning model", async () => {
  const declared = await chatTurn(OPENAI, "gpt-4o", { params: { maxOutputTokens: OUTPUT_CAP } });
  expect(declared.body["max_completion_tokens"]).toBe(OUTPUT_CAP);
  expect(declared.body["max_tokens"]).toBeUndefined();
  const compatible = await chatTurn(CUSTOM_OPENAI, "gpt-5.4", { params: { maxOutputTokens: OUTPUT_CAP } });
  expect(compatible.body["max_tokens"]).toBe(OUTPUT_CAP);
  expect(compatible.body["max_completion_tokens"]).toBeUndefined();
});
