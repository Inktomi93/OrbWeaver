// Gemini and Gemma facts the model matrix measured (`docs/law/model-matrix-google-gemini.md`), resolved through the
// curated rows on the native Google route and on Google's OpenAI-compatible layer behind a `custom-openai` row: the
// aliases resolve as the model serving them, Gemma 4 states what it serves, and the compatibility layer is sent nothing
// it answers 400 to. Each turn case records the body the route sent.
// @subject packages/inference/src/capability/sources/curated/google.ts
// @subject packages/inference/src/plan/compose.ts
// @subject packages/inference/src/backends/openai-compat/chat.ts
// Model ids: each case names the matrix row it reads, so earlier-generation and shut-down ids stay beside the current ones; moving a case to the newest id would read a different row.
import type { Capability, EstimableTurn, GenerationCapability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, generationLeavesOf, turnSuggestionOf, WARNING_CODE } from "@orb/contracts/inference";
import { THINK_PREFIX_DEFAULT, THINK_SUFFIX_DEFAULT } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatRequest, ChatResult, ChatTool, SentIntent } from "@orb/inference";
import { textPart } from "@orb/inference";
import { projectJsonSchema, toolInputOf } from "@orb/kit/json-schema";
import { appendedBy, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;
type HistoryTurn = Extract<ChatRequest, { readonly history: unknown }>;
type ChatHistory = HistoryTurn["history"];
type Route = "google" | typeof CUSTOM_OPENAI_PROVIDER_ID;

const NATIVE_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Hi!" }] }, finishReason: "STOP" }] };
const ASKED: ChatHistory = [{ role: "user", content: [textPart("Say hi.")] }];
const LOOKUP: ChatTool = {
  type: "function",
  name: "lookup",
  description: "Look up a fact.",
  inputSchema: present(toolInputOf({ type: "object", properties: {} })),
};
const ANSWER: ResponseFormat = {
  name: "answer",
  schema: projectJsonSchema(z.object({ answer: z.string() })),
};
const SAMPLER_ASK = { seed: 7, frequencyPenalty: 0.5, presencePenalty: 0.5, topK: 20 } satisfies SentIntent;
const REFUSED_COMPAT_FIELDS = ["seed", "frequency_penalty", "presence_penalty", "top_k"] as const;

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

function sse(frames: readonly object[]): Response {
  return new Response(`${[...frames.map((frame) => `data: ${JSON.stringify(frame)}`), "data: [DONE]"].join("\n\n")}\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

/** A Google host on both surfaces: every send answers one finished reply, `compatReply` on the compatibility layer. */
function googleHost(compatReply: readonly string[] = ["Hi!"]): { readonly fetch: typeof fetch; readonly sent: RecordedRequest[] } {
  const sent: RecordedRequest[] = [];
  return {
    sent,
    fetch: async (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ data: [] });
      }
      sent.push(await recordRequest(request));
      if (new URL(request.url).pathname.endsWith("/chat/completions")) {
        return sse([
          ...compatReply.map((content) => ({ choices: [{ index: 0, delta: { content } }] })),
          { choices: [{ index: 0, delta: {}, ["finish_reason"]: "stop" }] },
        ]);
      }
      return sse([NATIVE_FRAME]);
    },
  };
}

async function factsOn(root: Root, providerId: Route, model: string): Promise<GenerationCapability> {
  return generation((await wireConnection(root, { task: "chat", providerId, model })).capability);
}

/** What a shipped row states for a turn cell on this route, which a user's own server only takes as a suggestion. */
async function shippedTurn(root: Root, providerId: Route, model: string, cell: EstimableTurn): Promise<unknown> {
  const { facts } = await wireConnection(root, { task: "chat", providerId, model });
  return turnSuggestionOf(generationLeavesOf(facts), cell)?.value;
}

async function turnOn(
  root: Root,
  providerId: Route,
  model: string,
  ask: Partial<Pick<HistoryTurn, "tools" | "toolChoice" | "responseFormat" | "reasoningTags">> & { readonly params?: SentIntent } = {},
): Promise<ChatResult> {
  const { params = {}, ...rest } = ask;
  return await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(await wireConnection(root, { task: "chat", providerId, model })),
    params,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: ASKED,
    ...rest,
  });
}

const warningCodes = (turn: ChatResult): string[] => turn.events.flatMap((event) => (event.kind === "warning" ? [event.code] : []));

test("Google's OpenAI-compatible layer is offered no seed, penalty or top-k on any Gemini, and a preset's never reach it", async () => {
  const host = googleHost();
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  for (const model of ["gemini-3.1-flash-lite", "gemini-3.1-pro-preview-customtools", "gemini-2.5-flash"]) {
    expect(Object.keys((await factsOn(root, CUSTOM_OPENAI_PROVIDER_ID, model)).sampling).toSorted(), model).toEqual(["stop", "temperature", "topP"]);
  }
  // The models that ignore temperature, top-p and top-k keep only the stop list there.
  for (const model of ["gemini-4-hydrogen", "gemini-3.6-flash", "gemini-flash-latest"]) {
    expect((await factsOn(root, CUSTOM_OPENAI_PROVIDER_ID, model)).sampling, model).toEqual({ stop: true });
  }
  const { body } = (
    await appendedBy(host.sent, () => turnOn(root, CUSTOM_OPENAI_PROVIDER_ID, "gemini-3.1-flash-lite", { params: { ...SAMPLER_ASK, temperature: 0.4 } }))
  ).newest;
  for (const field of REFUSED_COMPAT_FIELDS) {
    expect(body, field).not.toHaveProperty(field);
  }
  // Control: the knob the layer takes rides.
  expect(body).toMatchObject({ temperature: 0.4 });
});

test("a forced tool beside a JSON schema on the compatibility layer rides under auto with a named warning, not as a 400", async () => {
  const host = googleHost();
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  const formatted = await appendedBy(host.sent, () =>
    turnOn(root, CUSTOM_OPENAI_PROVIDER_ID, "gemini-3.1-flash-lite", { tools: [LOOKUP], toolChoice: { type: "required" }, responseFormat: ANSWER }),
  );
  expect(warningCodes(formatted.outcome)).toContain(WARNING_CODE.toolChoiceDowngraded);
  expect(formatted.newest.body).toMatchObject({ ["tool_choice"]: "auto", ["response_format"]: { type: "json_schema" } });
  // Control: with no format the forced choice rides as asked.
  const plain = await appendedBy(host.sent, () =>
    turnOn(root, CUSTOM_OPENAI_PROVIDER_ID, "gemini-3.1-flash-lite", { tools: [LOOKUP], toolChoice: { type: "required" } }),
  );
  expect(warningCodes(plain.outcome)).not.toContain(WARNING_CODE.toolChoiceDowngraded);
  expect(plain.newest.body).toMatchObject({ ["tool_choice"]: "required" });
});

// The rates a served model's price row states; a cache rate or a dated step may ride beside them.
const rates = (inputPerMTok: number, outputPerMTok: number): unknown => expect.objectContaining({ inputPerMTok, outputPerMTok });

interface AliasFacts {
  readonly model: string;
  readonly levels: readonly string[];
  readonly defaultEffort: string | undefined;
  readonly window: number;
  readonly output: number;
  /** The served model's rates; `undefined` where the vendor states none. */
  readonly price: unknown;
}

// Each alias's served model, from the matrix's Models in scope: its levels, default level, limits and rates.
const ALIASES: readonly AliasFacts[] = [
  {
    model: "gemini-flash-latest",
    levels: ["low", "medium", "high"],
    defaultEffort: "medium",
    window: 1_048_576,
    output: 65_536,
    price: rates(0.75, 3.75),
  },
  {
    model: "gemini-flash-lite-latest",
    levels: ["minimal", "low", "medium", "high"],
    defaultEffort: "minimal",
    window: 1_048_576,
    output: 65_536,
    price: rates(0.3, 2.5),
  },
  {
    model: "gemini-pro-latest",
    levels: ["low", "medium", "high"],
    defaultEffort: "high",
    window: 1_048_576,
    output: 65_536,
    price: rates(2, 12),
  },
  {
    model: "gemini-3.1-flash-lite-preview",
    levels: ["minimal", "low", "medium", "high"],
    defaultEffort: "minimal",
    window: 1_048_576,
    output: 65_536,
    price: rates(0.25, 1.5),
  },
  {
    model: "gemini-3.5-flash",
    levels: ["minimal", "low", "medium", "high"],
    defaultEffort: "medium",
    window: 1_048_576,
    output: 65_536,
    price: rates(0.75, 3.75),
  },
  {
    model: "gemini-3.7-flash",
    levels: ["low", "medium", "high"],
    defaultEffort: "medium",
    window: 1_048_576,
    output: 65_536,
    price: rates(0.75, 3.75),
  },
  {
    model: "gemini-3.1-pro-preview-customtools",
    levels: ["low", "medium", "high"],
    defaultEffort: "high",
    window: 1_048_576,
    output: 65_536,
    price: rates(2, 12),
  },
  {
    model: "gemini-robotics-er-2-preview",
    levels: ["minimal", "low", "medium", "high"],
    defaultEffort: undefined,
    window: 131_072,
    output: 65_536,
    price: undefined,
  },
];

test.for(ALIASES)("$model resolves as the model serving it on both routes: its levels, default, window and price", async (alias) => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  for (const providerId of ["google", CUSTOM_OPENAI_PROVIDER_ID] as const) {
    const facts = await factsOn(root, providerId, alias.model);
    expect
      .soft(
        {
          mode: facts.reasoning.mode,
          levels: facts.reasoning.effortLevels?.toSorted(),
          defaultEffort: facts.reasoning.defaultEffort,
          window: facts.context.window,
          output: facts.output.maxTokens.max,
        },
        providerId,
      )
      .toEqual({ mode: "effort", levels: alias.levels.toSorted(), defaultEffort: alias.defaultEffort, window: alias.window, output: alias.output });
  }
  const native = await wireConnection(root, { task: "chat", providerId: "google", model: alias.model });
  expect(native.features.pricing).toEqual(alias.price);
});

test("a native Gemma 4 turn sends its tools, its schema and its thinking level, which no Gemini row described before", async () => {
  const host = googleHost();
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  const facts = await factsOn(root, "google", "gemma-4-31b-it");
  expect(facts.input).toEqual(["text", "image"]);
  expect(facts.output.structured).toEqual(["schema"]);
  expect(facts.reasoning).toMatchObject({ mode: "effort", mandatory: true, defaultEffort: "high" });
  expect(facts.reasoning.effortLevels?.toSorted()).toEqual(["high", "minimal"]);
  expect(facts.turns?.providerImplicitPromptCache).toBe(true);

  await turnOn(root, "google", "gemma-4-31b-it", { tools: [LOOKUP], toolChoice: { type: "required" }, params: { effort: "minimal" } });
  await turnOn(root, "google", "gemma-4-31b-it", { responseFormat: ANSWER });
  const [tooled, schema] = host.sent.map((sent) => sent.body);
  expect(tooled).toMatchObject({
    tools: [{ functionDeclarations: [expect.objectContaining({ name: "lookup" })] }],
    toolConfig: { functionCallingConfig: { mode: "ANY" } },
    generationConfig: { thinkingConfig: { thinkingLevel: "minimal" } },
  });
  expect(schema).toMatchObject({ generationConfig: { responseMimeType: "application/json" } });
});

test("the built-in row's compatible route reads a bare Gemma 4 id as Google's, where a user's own server keeps its bare id", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  // The built-in row's catalog stores bare ids, so its compatible route matches Gemma without the `models/` prefix.
  const builtin = await wireConnection(root, { task: "chat", providerId: "google", api: "chat-completions", model: "gemma-4-31b-it" });
  expect(generation(builtin.capability).turns?.providerImplicitPromptCache).toBe(true);
  // Control: the same bare id on a `custom-openai` row names that server's own model, so Google's caching is not stated.
  expect(present((await factsOn(root, CUSTOM_OPENAI_PROVIDER_ID, "gemma-4-31b-it")).turns).providerImplicitPromptCache).toBeUndefined();
});

test("a Gemini 4 id no table names offers no sampler it ignores, refuses a trailing model turn and takes the implicit cache", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  // A later Gemini 4 model the table does not list, read beside a listed one.
  const unlisted = await factsOn(root, "google", "gemini-4-pro");
  const listed = await factsOn(root, "google", "gemini-4-hydrogen");
  const facts = ({ sampling, turns }: Awaited<ReturnType<typeof factsOn>>): unknown => ({
    sampling: Object.keys(sampling).toSorted(),
    prefill: turns?.assistantPrefill,
    implicitCache: turns?.providerImplicitPromptCache,
  });
  expect(facts(unlisted)).toEqual({ sampling: ["seed", "stop"], prefill: false, implicitCache: true });
  // The control: the listed model states the same, so the family row restates the table rather than inventing.
  expect(facts(listed)).toEqual(facts(unlisted));
});

test("Gemma 4 sends the samplers each route honours and none it answers 400 to", async () => {
  const host = googleHost();
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  const asked = { ...SAMPLER_ASK, temperature: 0.4, topP: 0.9, stop: ["END"] } satisfies SentIntent;
  expect(Object.keys((await factsOn(root, "google", "gemma-4-31b-it")).sampling).toSorted()).toEqual(["seed", "stop", "temperature", "topK", "topP"]);
  const native = (await appendedBy(host.sent, () => turnOn(root, "google", "gemma-4-31b-it", { params: asked }))).newest.body;
  expect(native).toMatchObject({ generationConfig: { temperature: 0.4, topP: 0.9, topK: 20, seed: 7, stopSequences: ["END"] } });
  expect(native["generationConfig"]).not.toHaveProperty("frequencyPenalty");
  expect(native["generationConfig"]).not.toHaveProperty("presencePenalty");

  expect(Object.keys((await factsOn(root, CUSTOM_OPENAI_PROVIDER_ID, "models/gemma-4-31b-it")).sampling).toSorted()).toEqual(["stop", "temperature", "topP"]);
  const compat = (await appendedBy(host.sent, () => turnOn(root, CUSTOM_OPENAI_PROVIDER_ID, "models/gemma-4-31b-it", { params: asked }))).newest.body;
  expect(compat).toMatchObject({ temperature: 0.4, ["top_p"]: 0.9, stop: ["END"] });
  for (const field of REFUSED_COMPAT_FIELDS) {
    expect(compat, field).not.toHaveProperty(field);
  }
});

test("a Gemma 4 reply on the compatibility layer shows its thought as reasoning, never as reply text", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost(["<thought>The user wants a greeting.", "</thought>Hi!"]).fetch });
  const turn = await turnOn(root, CUSTOM_OPENAI_PROVIDER_ID, "models/gemma-4-31b-it");
  expect({ reply: turn.reply, reasoning: turn.reasoning }).toEqual({ reply: "Hi!", reasoning: "The user wants a greeting." });
  // Control: a bare Gemma id names a user's own server, which states no tag pair, so its text stays as written.
  await using local = await createRuntimeRoot({ providerFetch: googleHost(["<thought>mine</thought>Hi!"]).fetch });
  expect((await turnOn(local, CUSTOM_OPENAI_PROVIDER_ID, "gemma-4-31b-it")).reply).toBe("<thought>mine</thought>Hi!");
});

test("the model's own thought pair wins over a preset's tag pair on the compatibility layer", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost(["<thought>The user wants a greeting.", "</thought>Hi!"]).fetch });
  const presetPair = { prefix: THINK_PREFIX_DEFAULT, suffix: THINK_SUFFIX_DEFAULT };
  const turn = await turnOn(root, CUSTOM_OPENAI_PROVIDER_ID, "models/gemma-4-31b-it", { reasoningTags: presetPair });
  expect({ reply: turn.reply, reasoning: turn.reasoning }).toEqual({ reply: "Hi!", reasoning: "The user wants a greeting." });
});

test("the compatibility layer states audio input, a later system row, json-object, implicit caching and the parallel switch it ignores", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  const compat = await factsOn(root, CUSTOM_OPENAI_PROVIDER_ID, "gemini-3.1-flash-lite");
  expect({
    input: compat.input,
    midConversationSystem: await shippedTurn(root, CUSTOM_OPENAI_PROVIDER_ID, "gemini-3.1-flash-lite", "midConversationSystem"),
    historySystemRows: await shippedTurn(root, CUSTOM_OPENAI_PROVIDER_ID, "gemini-3.1-flash-lite", "historySystemRows"),
    structured: compat.output.structured,
    implicit: compat.turns?.providerImplicitPromptCache,
    parallelControl: compat.tools?.parallelControl,
  }).toEqual({
    input: ["text", "image", "video", "audio"],
    midConversationSystem: true,
    historySystemRows: true,
    structured: ["schema", "json-object"],
    implicit: true,
    parallelControl: false,
  });
  // Control: the native route keeps its own facts, file input and the leading-only system row.
  const native = await factsOn(root, "google", "gemini-3.1-flash-lite");
  expect({ input: native.input, midConversationSystem: native.turns?.midConversationSystem }).toEqual({
    input: ["text", "image", "video", "audio", "file"],
    midConversationSystem: false,
  });
});

test("Gemini limits and defaults the matrix measured: Gemini 4 limits on compat, the input limit, default levels and 2.5 Flash-Lite off", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  for (const model of ["gemini-4-hydrogen", "gemini-4-argon"]) {
    const facts = await factsOn(root, CUSTOM_OPENAI_PROVIDER_ID, model);
    expect.soft({ window: facts.context.window, output: facts.output.maxTokens.max }, model).toEqual({ window: 1_048_576, output: 65_536 });
  }
  // Gemini 3 and 2.5 state an input limit the reply does not share.
  expect((await factsOn(root, "google", "gemini-3.1-flash-lite")).context.maxInputTokens).toBe(1_048_576);
  expect((await factsOn(root, "google", "gemini-4-hydrogen")).context.maxInputTokens).toBeUndefined();
  for (const [model, level] of [
    ["gemini-3.8-flash", "medium"],
    ["gemini-3.5-flash-lite", "minimal"],
    ["gemini-3-flash-preview", "high"],
  ] as const) {
    expect.soft((await factsOn(root, "google", model)).reasoning.defaultEffort, model).toBe(level);
  }
  expect((await factsOn(root, "google", "gemini-2.5-flash-lite")).reasoning.defaultEnabled).toBe(false);
});

test("Gemma 4 on the compatibility layer offers a JSON schema, and a forced tool beside one rides under auto", async () => {
  const host = googleHost();
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  expect((await factsOn(root, CUSTOM_OPENAI_PROVIDER_ID, "models/gemma-4-31b-it")).output.structured).toEqual(["schema"]);
  const formatted = await appendedBy(host.sent, () => turnOn(root, CUSTOM_OPENAI_PROVIDER_ID, "models/gemma-4-31b-it", { responseFormat: ANSWER }));
  expect(formatted.newest.body).toMatchObject({ ["response_format"]: { type: "json_schema" } });
  const both = await appendedBy(host.sent, () =>
    turnOn(root, CUSTOM_OPENAI_PROVIDER_ID, "models/gemma-4-31b-it", { tools: [LOOKUP], toolChoice: { type: "required" }, responseFormat: ANSWER }),
  );
  expect(warningCodes(both.outcome)).toContain(WARNING_CODE.toolChoiceDowngraded);
  expect(both.newest.body).toMatchObject({ ["tool_choice"]: "auto", ["response_format"]: { type: "json_schema" } });
});

test("Gemini 3.1 Pro Preview continues a trailing model turn natively, where 3.8 Flash refuses one", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  for (const model of ["gemini-3.1-pro-preview", "gemini-3.1-pro-preview-customtools"]) {
    expect((await factsOn(root, "google", model)).turns?.assistantPrefill, model).toBe(true);
  }
  expect((await factsOn(root, "google", "gemini-3.8-flash")).turns?.assistantPrefill).toBe(false);
});

test("Gemini states its message-handling floor: native folds every system row, the compatibility layer takes rows as sent", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  for (const model of ["gemini-3.1-flash-lite", "gemini-4-hydrogen"]) {
    expect((await factsOn(root, "google", model)).turns?.roleHandlingFloor, model).toBe("semi-strict");
    // Behind a user's own server the compat row is a suggestion, so the cell holds the floor's guess until it is declared.
    expect(await shippedTurn(root, CUSTOM_OPENAI_PROVIDER_ID, model, "roleHandlingFloor"), model).toBe("none");
    expect((await factsOn(root, CUSTOM_OPENAI_PROVIDER_ID, model)).turns?.roleHandlingFloor, model).toBe("strict");
  }
});

test("each Gemini image model states the aspect ratios and sizes it renders, and its own window and output cap", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  const models = [
    "gemini-2.5-flash-image",
    "gemini-3-pro-image-preview",
    "gemini-3.1-flash-image-preview",
    "gemini-3.1-flash-lite-image-preview",
    "gemini-nano-banana-2.1",
  ] as const;
  const cells: Record<string, unknown> = {};
  for (const model of models) {
    const facts = await factsOn(root, "google", model);
    cells[model] = { ratios: facts.image?.aspectRatios?.length, sizes: facts.image?.sizes, window: facts.context.window, output: facts.output.maxTokens.max };
  }
  expect(cells).toEqual({
    ["gemini-2.5-flash-image"]: { ratios: 10, sizes: undefined, window: 65_536, output: 32_768 },
    ["gemini-3-pro-image-preview"]: { ratios: 10, sizes: ["1K", "2K", "4K"], window: 65_536, output: 32_768 },
    ["gemini-3.1-flash-image-preview"]: { ratios: 14, sizes: ["512", "1K", "2K", "4K"], window: 131_072, output: 32_768 },
    ["gemini-3.1-flash-lite-image-preview"]: { ratios: 14, sizes: ["1K"], window: 65_536, output: 4096 },
    ["gemini-nano-banana-2.1"]: { ratios: 14, sizes: ["1K", "2K", "4K"], window: 131_072, output: 32_768 },
  });
  // The ten-ratio set is the 2.5 and 3 Pro set; the newer models add the extreme ratios.
  expect((await factsOn(root, "google", "gemini-2.5-flash-image")).image?.aspectRatios).toEqual([
    "1:1",
    "2:3",
    "3:2",
    "3:4",
    "4:3",
    "4:5",
    "5:4",
    "9:16",
    "16:9",
    "21:9",
  ]);
  expect((await factsOn(root, "google", "gemini-nano-banana-2.1")).image?.aspectRatios).toEqual([
    "1:1",
    "1:4",
    "1:8",
    "2:3",
    "3:2",
    "3:4",
    "4:1",
    "4:3",
    "4:5",
    "5:4",
    "8:1",
    "9:16",
    "16:9",
    "21:9",
  ]);
});

test("each Gemini model states its own thinking: levels on 3 Pro and the image models, a budget range on 2.5", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  const levels: Record<string, unknown> = {};
  for (const model of ["gemini-3-pro-preview", "gemini-3.1-flash-image-preview", "gemini-nano-banana-2.1"]) {
    const { reasoning } = await factsOn(root, "google", model);
    levels[model] = { mode: reasoning.mode, mandatory: reasoning.mandatory, levels: reasoning.effortLevels };
  }
  expect(levels).toEqual({
    ["gemini-3-pro-preview"]: { mode: "effort", mandatory: true, levels: ["low", "high"] },
    ["gemini-3.1-flash-image-preview"]: { mode: "effort", mandatory: true, levels: ["minimal", "high"] },
    ["gemini-nano-banana-2.1"]: { mode: "effort", mandatory: true, levels: ["minimal", "medium", "high"] },
  });
  const budgets: Record<string, unknown> = {};
  for (const model of ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"]) {
    budgets[model] = (await factsOn(root, "google", model)).reasoning.budgetRange;
  }
  expect(budgets).toEqual({
    ["gemini-2.5-flash"]: { min: 1, max: 24_576 },
    ["gemini-2.5-flash-lite"]: { min: 512, max: 24_576 },
    ["gemini-2.5-pro"]: { min: 128, max: 32_768 },
  });
});

test("the speech and music models take text and return audio, and Lyria returns text beside it", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  const speech = await factsOn(root, "google", "gemini-2.5-flash-preview-tts");
  const lyria = await factsOn(root, "google", "lyria-3");
  expect([speech.input, speech.output.modalities, lyria.input, lyria.output.modalities]).toEqual([["text"], ["audio"], ["text"], ["audio", "text"]]);
});

test("the Gemini embedders state their width, input cap and task handling", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  const embedder = async (model: string): Promise<Extract<Capability, { readonly kind: "embedding" }>["embedding"]> => {
    const { capability } = await wireConnection(root, { task: "embed", providerId: "google", model });
    if (capability.kind !== "embedding") {
      throw new Error(`${model} resolved as ${capability.kind}`);
    }
    return capability.embedding;
  };
  const first = await embedder("gemini-embedding-001");
  const second = await embedder("gemini-embedding-2-preview");
  expect({ dims: first.dims, mrl: first.mrl, maxInput: first.maxInputTokens, input: first.input, taskType: first.retrievalTaskType }).toEqual({
    dims: 3072,
    mrl: true,
    maxInput: 2048,
    input: ["text"],
    taskType: true,
  });
  expect({
    dims: second.dims,
    maxInput: second.maxInputTokens,
    input: second.input,
    scaffold: second.promptScaffold,
    taskType: second.retrievalTaskType,
  }).toEqual({
    dims: 3072,
    maxInput: 8192,
    input: ["text", "image", "video", "audio", "file"],
    scaffold: "gemini-retrieval",
    taskType: undefined,
  });
});
