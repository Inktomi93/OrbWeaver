// The Gemini native route's SDK drops both penalties for the models its own table marks Vertex-only, so a turn that
// states one carries it on the compat chat route instead, and a turn pinned to the native route names the drop. A model
// whose SDK sends them keeps the native route. Each case runs the real executor over the shipped Google row, with the
// connection declaring the penalties its model takes, and reads the endpoint and body the turn reached.
// @subject packages/inference/src/plan/sampling.ts
// @subject packages/inference/src/capability/sources/curated/google.ts
// Model ids: the roster is every Gemini id the matrix lists (shut-down 2.5, preview, alias and current), because the carriage rule is read per listed id.
import type { ChatApi, ProviderId, ResolvedWarning } from "@orb/contracts/inference";
import { providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { recordRequest } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

const GOOGLE: ProviderId = providerIdSchema.parse("google");
type HistoryApi = Exclude<ChatApi, "agent-sdk">;
const NATIVE: HistoryApi = "google-generative-ai";
// A temperature beside the penalties: only the penalties are withheld, every other stated sampler still rides.
const STATED: UserIntent = { temperature: 0.7, frequencyPenalty: 0.5, presencePenalty: 0.2 };
const PENALTY_KNOBS = ["frequencyPenalty", "presencePenalty"];

/** Ids the SDK's model table marks Vertex-only for penalties, or classifies as Gemini 2.5 by name. */
const SDK_DROPS = [
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-2.5-flash-lite",
  "models/gemini-2.5-flash",
  "gemini-3-flash-preview",
  "gemini-3.1-pro-preview",
  "gemini-3.1-flash-lite-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
  "gemini-4-neon",
];

/** Ids the SDK sends penalties for: a listed row marking them `true`, or an unlisted id outside Gemini 2.5. */
const SDK_SENDS = [
  "gemini-3.1-pro-preview-customtools",
  "gemini-flash-latest",
  "gemini-flash-lite-latest",
  "gemini-pro-latest",
  "gemini-3.1-flash-lite",
  "gemma-4-31b-it",
];

interface Sent {
  readonly path: string;
  readonly body: RecordedRequest["body"];
  readonly warnings: readonly ResolvedWarning[];
}

const NATIVE_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Hi." }] }, finishReason: "STOP" }] };

function chatCompletionsReply(model: string): Response {
  const frame = {
    id: "c",
    object: "chat.completion.chunk",
    created: 1,
    model,
    choices: [{ index: 0, delta: { role: "assistant", content: "Hi." }, ["finish_reason"]: "stop" }],
  };
  return new Response(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
}

/** A chat turn stating `STATED` on a Google `model` connection addressed by `api`, run by the real executor. The
 *  connection declares both penalties, as a connection does for a model it knows takes them. */
async function sentOn(model: string, api: HistoryApi | "auto"): Promise<Sent> {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ models: [] });
      }
      recorded.push(await recordRequest(request));
      if (new URL(request.url).pathname.endsWith("/chat/completions")) {
        return chatCompletionsReply(model);
      }
      return new Response(`data: ${JSON.stringify(NATIVE_FRAME)}\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });
  const capability = generationCapability({
    sampling: { temperature: { min: 0, max: 2 }, frequencyPenalty: { min: -2, max: 2 }, presencePenalty: { min: -2, max: 2 } },
  });
  const connection = await wireConnection(root, { task: "chat", providerId: GOOGLE, model, api, capability });
  const turn = await root.app.runtime.executor.runChatTurn({
    api: api === "auto" ? NATIVE : api,
    connection,
    signal: new AbortController().signal,
    params: STATED,
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Hi." }] }],
  });
  const [first, ...rest] = recorded;
  if (first === undefined || rest.length > 0) {
    throw new Error(`expected one request, the turn sent ${String(recorded.length)}`);
  }
  const warnings = turn.events.flatMap((event) => (event.kind === "warning" ? [event] : []));
  return { path: new URL(first.url).pathname, body: first.body, warnings };
}

function droppedKnobs(sent: Sent): string[] {
  return sent.warnings.flatMap((warning) => (warning.code === WARNING_CODE.samplingKnobDropped && warning.knob !== undefined ? [warning.knob] : [])).toSorted();
}

function sdkDrops(sent: Sent): ResolvedWarning[] {
  return sent.warnings.filter((warning) => warning.code === WARNING_CODE.sdkUnsupportedSetting);
}

test("a turn stating penalties on a model whose SDK drops them is carried by the compat chat route", async () => {
  const sent = await sentOn("gemini-3.6-flash", "auto");
  expect(sent.path).toMatch(/\/chat\/completions$/);
  expect(sent.body).toMatchObject({ temperature: 0.7, ["frequency_penalty"]: 0.5, ["presence_penalty"]: 0.2 });
  expect(droppedKnobs(sent)).toEqual([]);
  // Control: a model whose SDK sends them keeps the native route and sends both.
  const native = await sentOn("gemini-3.1-pro-preview-customtools", "auto");
  expect(native.path).toBe("/v1beta/models/gemini-3.1-pro-preview-customtools:streamGenerateContent");
  expect(native.body["generationConfig"]).toMatchObject({ temperature: 0.7, frequencyPenalty: 0.5, presencePenalty: 0.2 });
});

test("a turn pinned to the native route names both penalties as dropped, never the SDK's own warning", async () => {
  const sent = await sentOn("gemini-3.6-flash", NATIVE);
  expect(sent.path).toBe("/v1beta/models/gemini-3.6-flash:streamGenerateContent");
  expect(sent.body["generationConfig"]).toMatchObject({ temperature: 0.7 });
  expect(sent.body["generationConfig"]).not.toHaveProperty("frequencyPenalty");
  expect(sent.body["generationConfig"]).not.toHaveProperty("presencePenalty");
  expect(droppedKnobs(sent)).toEqual(PENALTY_KNOBS);
  expect(sdkDrops(sent)).toEqual([]);
});

// The curated ids track the SDK's table: a drift shows as the SDK warning off a penalty the plan claimed, or as a
// penalty the plan withheld that the SDK sends.
test.each(SDK_DROPS)("the SDK sends no penalty for %s, and the plan says so", async (model) => {
  const sent = await sentOn(model, NATIVE);
  expect(sent.body["generationConfig"]).toMatchObject({ temperature: 0.7 });
  expect(sent.body["generationConfig"]).not.toHaveProperty("frequencyPenalty");
  expect(droppedKnobs(sent)).toEqual(PENALTY_KNOBS);
  expect(sdkDrops(sent)).toEqual([]);
});

test.each(SDK_SENDS)("the SDK sends both penalties for %s, and the plan claims them", async (model) => {
  const sent = await sentOn(model, NATIVE);
  expect(sent.body["generationConfig"]).toMatchObject({ temperature: 0.7, frequencyPenalty: 0.5, presencePenalty: 0.2 });
  expect(droppedKnobs(sent)).toEqual([]);
  expect(sdkDrops(sent)).toEqual([]);
});
