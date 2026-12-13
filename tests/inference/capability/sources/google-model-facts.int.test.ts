// Native Gemini model facts the curated rows state from the vendor's docs and the operator-key probe that
// `docs/law/google-gemini-api-surface.md` records: which ids continue a conversation that ends on a model turn, and
// which sampler knobs a model honours, on a held connection and on one whose model list was read.
// @subject packages/inference/src/capability/sources/curated/google.ts
// @subject packages/inference/src/capability/sources/advertised/google.ts
// Model ids: each case names the matrix row it reads, so earlier-generation and shut-down ids stay beside the current ones; moving a case to the newest id would read a different row.
import type { Capability, GenerationCapability, ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { ChatRequest, ChatResult, ChatTool, SentIntent } from "@orb/inference";
import { mediaPart, textPart } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import type { RecordedGoogleModel } from "../../catalog/google-models-list.fixtures.ts";
import { recordedGoogleModelsPage } from "../../catalog/google-models-list.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;
type ChatHistory = Extract<ChatRequest, { readonly history: unknown }>["history"];

const FINISHED_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "F G H" }] }, finishReason: "STOP" }] };
// Where the native body carries a sampler.
const GENERATION_CONFIG = "generationConfig";
const PENALTIES = ["frequencyPenalty", "presencePenalty"] as const;
const WAV_TYPE = "audio/wav";
const WAV_BYTES = "d2l0bmVzcy1hdWRpbw==";
const PDF_TYPE = "application/pdf";
const PDF_BYTES = "d2l0bmVzcy1wZGY=";
// The probe's smallest count past the old ceiling of 128 that the vendor served.
const PROBED_TOOL_COUNT = 129;

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

/** A Google host whose model list answers `listed` and whose every send answers one finished reply, recording it. */
function googleHost(listed: readonly RecordedGoogleModel[] = []): { readonly fetch: typeof fetch; readonly sent: RecordedRequest[] } {
  const sent: RecordedRequest[] = [];
  return {
    sent,
    fetch: async (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json(recordedGoogleModelsPage(listed));
      }
      sent.push(await recordRequest(request));
      return new Response(`data: ${JSON.stringify(FINISHED_FRAME)}\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  };
}

/** `model`'s generation facts on a google connection whose list was read, so the advertised tier joins the fold. */
async function listedGeneration(root: Root, model: string): Promise<GenerationCapability> {
  const held = await wireConnection(root, { task: "chat", providerId: "google", model });
  const { resolved } = await root.app.runtime.resolve({
    reach: "list",
    signal: new AbortController().signal,
    principal: await root.principalFor(root.ownerId),
    task: "chat",
    connectionId: held.connectionId,
  });
  return generation(resolved.capability);
}

async function heldGeneration(root: Root, model: string): Promise<GenerationCapability> {
  return generation((await wireConnection(root, { task: "chat", providerId: "google", model })).capability);
}

/** One native Gemini turn on `model`'s curated facts. */
async function turnOn(root: Root, model: string, params: SentIntent, history: ChatHistory): Promise<ChatResult> {
  return await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(await wireConnection(root, { task: "chat", providerId: "google", model })),
    params,
    systemPrompt: { static: "Continue the sequence.", dynamic: "" },
    history,
  });
}

const ASKED: ChatHistory = [{ role: "user", content: [textPart("Write the alphabet.")] }];
const CONTINUED: ChatHistory = [...ASKED, { role: "assistant", content: [textPart("A B C D E")] }];

test("Gemini 4 and the 3.6 Flash that serves gemini-3.5-flash refuse a model-turn tail, and 3.1 Flash-Lite continues it", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  const prefillOf = async (model: string): Promise<boolean | undefined> => (await heldGeneration(root, model)).turns?.assistantPrefill;

  expect(await prefillOf("gemini-4-hydrogen")).toBe(false);
  expect(await prefillOf("gemini-4-carbon")).toBe(false);
  expect(await prefillOf("gemini-3.5-flash")).toBe(false);
  expect(await prefillOf("gemini-3.1-flash-lite")).toBe(true);
  expect(await prefillOf("gemini-3-flash-preview")).toBe(true);
});

test("a continue on gemini-3.5-flash and on Gemini 4 is refused before the send, and the same continue on 3.1 Flash-Lite is sent", async () => {
  const host = googleHost();
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  for (const model of ["gemini-3.5-flash", "gemini-4-hydrogen"]) {
    await expect(turnOn(root, model, {}, CONTINUED), model).rejects.toMatchObject({ kind: "uncomposable", retryable: false });
  }
  expect(host.sent).toEqual([]);
  await turnOn(root, "gemini-3.1-flash-lite", {}, CONTINUED);
  expect(host.sent).toHaveLength(1);
});

test("Gemini 4 and 3.6 Flash and later offer seed and stop only, held or listed, and native Gemini 3 offers no penalty", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost(["gemini-4-hydrogen", "gemini-3.6-flash", "gemini-3.1-flash-lite"]).fetch });
  for (const model of ["gemini-4-hydrogen", "gemini-4-carbon", "gemini-3.5-flash", "gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash"]) {
    expect((await heldGeneration(root, model)).sampling, model).toEqual({ seed: true, stop: true });
  }
  // The list names a temperature ceiling for these too; it bounds no knob the model ignores.
  for (const model of ["gemini-4-hydrogen", "gemini-3.6-flash"]) {
    expect((await listedGeneration(root, model)).sampling, `${model} listed`).toEqual({ seed: true, stop: true });
  }

  // Control: 3.1 Flash-Lite honours the samplers, held and listed, and the listed ceiling still bounds its temperature.
  const lite = await heldGeneration(root, "gemini-3.1-flash-lite");
  expect(lite.sampling).toMatchObject({ temperature: { min: 0, max: 2 }, topK: { min: 1, max: 64 }, seed: true, stop: true });
  expect(Object.keys(lite.sampling)).not.toEqual(expect.arrayContaining([...PENALTIES]));
  expect((await listedGeneration(root, "gemini-3.1-flash-lite")).sampling).toMatchObject({ temperature: { min: 0, max: 2 }, topP: { min: 0, max: 1 } });
});

test("a preset temperature on Gemini 4 is dropped by name and never sent, and the same temperature rides to 3.1 Flash-Lite", async () => {
  const host = googleHost();
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  const dropped = (turn: ChatResult): ResolvedWarning["knob"][] =>
    turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped ? [event.knob] : []));

  const hydrogen = await turnOn(root, "gemini-4-hydrogen", { temperature: 0.4 }, ASKED);
  expect(dropped(hydrogen)).toEqual(["temperature"]);
  const lite = await turnOn(root, "gemini-3.1-flash-lite", { temperature: 0.4 }, ASKED);
  expect(dropped(lite)).toEqual([]);

  const [hydrogenBody, liteBody] = host.sent.map((sent) => sent.body[GENERATION_CONFIG]);
  expect(hydrogenBody).not.toHaveProperty("temperature");
  expect(liteBody).toMatchObject({ temperature: 0.4 });
});

test("Gemini 4 states implicit prompt caching and its documented window, so a turn carries no cache note", async () => {
  const host = googleHost();
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  for (const model of ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen"]) {
    const facts = await heldGeneration(root, model);
    expect.soft({ window: facts.context.window, output: facts.output.maxTokens.max, implicit: facts.turns?.providerImplicitPromptCache }, model).toEqual({
      window: 1_048_576,
      output: 65_536,
      implicit: true,
    });
  }
  const cacheNotes = (turn: ChatResult): number =>
    turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.cacheControlAdjusted).length;
  expect(cacheNotes(await turnOn(root, "gemini-4-hydrogen", {}, ASKED))).toBe(0);
  // Control: the same turn on a model the row already covered says the same.
  expect(cacheNotes(await turnOn(root, "gemini-3.1-flash-lite", {}, ASKED))).toBe(0);
  expect(host.sent).toHaveLength(2);
});

test("Gemini 4 Carbon keeps its served 65,536-token output cap over the 32,768 its list row states, and Hydrogen keeps its own", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost(["gemini-4-carbon", "gemini-4-hydrogen"]).fetch });
  expect((await listedGeneration(root, "gemini-4-carbon")).output.maxTokens.max).toBe(65_536);
  // Control: the listed path reads the list, which states 1,048,576 input tokens for both.
  const hydrogen = await listedGeneration(root, "gemini-4-hydrogen");
  expect({ window: hydrogen.context.window, output: hydrogen.output.maxTokens.max }).toEqual({ window: 1_048_576, output: 65_536 });
});

test("a native Gemini turn sends an audio and a PDF attachment as inline parts, and drops neither", async () => {
  const host = googleHost();
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  for (const model of ["gemini-3.1-flash-lite", "gemini-4-hydrogen"]) {
    expect((await heldGeneration(root, model)).input, model).toEqual(expect.arrayContaining(["audio", "file"]));
  }
  const attached: ChatHistory = [
    {
      role: "user",
      content: [
        textPart("What do these say?"),
        mediaPart({ kind: "audio", url: `data:${WAV_TYPE};base64,${WAV_BYTES}` }),
        mediaPart({ kind: "file", url: `data:${PDF_TYPE};base64,${PDF_BYTES}`, mediaType: PDF_TYPE }),
      ],
    },
  ];
  const turn = await turnOn(root, "gemini-4-hydrogen", {}, attached);
  // A clean turn holds no warning at all; the inline parts the vendor received below are the control.
  for (const code of [WARNING_CODE.audioWithheld, WARNING_CODE.fileWithheld]) {
    expect(turn.events).not.toContainEqual(expect.objectContaining({ kind: "warning", code }));
  }
  expect(host.sent[0]?.body["contents"]).toMatchObject([
    {
      role: "user",
      parts: expect.arrayContaining([{ inlineData: { mimeType: WAV_TYPE, data: WAV_BYTES } }, { inlineData: { mimeType: PDF_TYPE, data: PDF_BYTES } }]),
    },
  ]);
});

test("Gemini states no tool ceiling, so a turn with 129 declarations reaches the vendor whole", async () => {
  const host = googleHost();
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  const connection = await wireConnection(root, { task: "chat", providerId: "google", model: "gemini-3.1-flash-lite" });
  expect(generation(connection.capability).maxToolDefinitions).toBeUndefined();

  const tools: ChatTool[] = Array.from({ length: PROBED_TOOL_COUNT }, (_, index) => ({
    type: "function",
    name: `t${String(index)}`,
    description: "A fixture tool.",
    inputSchema: present(toolInputOf({ type: "object", properties: {} })),
  }));
  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: ASKED,
    tools,
    toolChoice: { type: "auto" },
  });
  const [sent] = host.sent;
  expect(sent?.body["tools"]).toMatchObject([{ functionDeclarations: expect.arrayContaining([expect.objectContaining({ name: "t128" })]) }]);
});

test("a Gemini 3 id no route row names still thinks by level, at the low and high every Gemini 3 takes", async () => {
  await using root = await createRuntimeRoot({ providerFetch: googleHost().fetch });
  const image = generation((await wireConnection(root, { task: "chat", providerId: "google", model: "gemini-3-pro-image-preview" })).capability);
  expect(image.reasoning).toMatchObject({ mode: "effort", enabled: true, effortLevels: ["low", "high"] });
  // Control: a Gemini 3 id with its own levels keeps them.
  const flash = generation((await wireConnection(root, { task: "chat", providerId: "google", model: "gemini-3-flash-preview" })).capability);
  expect(flash.reasoning.effortLevels).toEqual(["minimal", "low", "medium", "high"]);
});
