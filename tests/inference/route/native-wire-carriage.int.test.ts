// A route carries a turn whole only when its runner sends every value the turn states. The Responses and Messages
// runners send fewer samplers than chat completions, so a turn that states one only chat sends stays on chat completions
// though the model's native api is another route. Every OpenRouter route sends the router's context-compression plugin,
// so that ask rides the native route. A pin on a route that cannot carry a value still sends there and names the drop.
// Each case runs the real executor over a shipped row and reads the endpoint and body the turn reached.
// @subject packages/inference/src/plan/sampling.ts
// @subject packages/inference/src/plan/request.ts
// Model ids: gpt-4.1 stays: the cases need a model that takes seed, stop and both penalties, which no GPT-6 id does.
import type { ProviderId, ResolvedWarning, TranscriptChatApi } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import type { SentIntent } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, openAiResponsesServer, recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const OPENAI: ProviderId = providerIdSchema.parse(OPENAI_PROVIDER_ID);
const OPENROUTER: ProviderId = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
const ANTHROPIC: ProviderId = providerIdSchema.parse("anthropic");

const PENALTIES_SEED_STOP: SentIntent = { frequencyPenalty: 0.5, presencePenalty: 0.2, seed: 3, stop: ["XYZ"] };
const COMPRESSION: SentIntent = { providerContextCompression: true };

interface Sent {
  readonly path: string;
  readonly body: RecordedRequest["body"];
  readonly warnings: readonly ResolvedWarning[];
}

/** One chat stream frame and its end, in the chat completions spelling. */
function chatReply(model: string): Response {
  const frame = {
    id: "c",
    object: "chat.completion.chunk",
    created: 1,
    model,
    choices: [{ index: 0, delta: { role: "assistant", content: "Hi." }, ["finish_reason"]: "stop" }],
  };
  return new Response(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
}

/** A chat turn stating `params` on a `model` connection of `providerId` addressed by `api`, run by the real executor:
 *  the path its one request reached, the body it sent and the warnings the turn raised. */
async function sentOn(providerId: ProviderId, model: string, api: TranscriptChatApi | "auto", params: SentIntent): Promise<Sent> {
  const recorded: RecordedRequest[] = [];
  using responses = openAiResponsesServer(recorded, () => ({ kind: "text", text: "Hi." }));
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (pathname.endsWith("/responses")) {
      return await responses.execute(request);
    }
    recorded.push(await recordRequest(request));
    return pathname.endsWith("/messages") ? anthropicSse(anthropicTextReply(model, "Hi.")) : chatReply(model);
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, { task: "chat", providerId, model, api });
  const turn = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params,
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

const DROP_CODES: readonly string[] = [WARNING_CODE.samplingKnobDropped, WARNING_CODE.sdkUnsupportedSetting];

test("a direct GPT turn stating penalties, a seed and stop stays on chat completions and sends all four", async () => {
  const sent = await sentOn(OPENAI, "gpt-4.1", "auto", PENALTIES_SEED_STOP);
  expect(sent.path).toBe("/v1/chat/completions");
  expect(sent.body).toMatchObject({ ["frequency_penalty"]: 0.5, ["presence_penalty"]: 0.2, seed: 3, stop: ["XYZ"] });
  for (const code of DROP_CODES) {
    expect(sent.warnings).not.toContainEqual(expect.objectContaining({ code }));
  }
  // Control: the same connection sends a turn stating none of them on its native Responses route.
  expect((await sentOn(OPENAI, "gpt-4.1", "auto", {})).path).toBe("/v1/responses");
});

test("a direct GPT turn pinned to Responses names each sampler the route cannot send as a stated drop", async () => {
  const sent = await sentOn(OPENAI, "gpt-4.1", "responses", PENALTIES_SEED_STOP);
  expect(sent.path).toBe("/v1/responses");
  for (const key of ["frequency_penalty", "presence_penalty", "seed", "stop"]) {
    expect(sent.body).not.toHaveProperty(key);
  }
  const dropped = sent.warnings.flatMap((warning) => (warning.code === WARNING_CODE.samplingKnobDropped && warning.knob !== undefined ? [warning.knob] : []));
  expect(dropped.toSorted()).toEqual(["frequencyPenalty", "presencePenalty", "seed", "stop"]);
});

test("an OpenRouter GPT turn stating a seed stays on chat completions and sends it", async () => {
  const sent = await sentOn(OPENROUTER, "openai/gpt-4.1", "auto", { seed: 3 });
  expect(sent.path).toBe("/api/v1/chat/completions");
  expect(sent.body).toMatchObject({ seed: 3 });
  // Control: OpenRouter's Responses route takes the penalties and stop in its body, so they ride the native route.
  const native = await sentOn(OPENROUTER, "openai/gpt-4.1", "auto", { frequencyPenalty: 0.5, stop: ["XYZ"] });
  expect(native.path).toBe("/api/v1/responses");
  expect(native.body).toMatchObject({ ["frequency_penalty"]: 0.5, stop: ["XYZ"] });
});

test("an OpenRouter turn asking for context compression sends the plugin on the model's native route", async () => {
  const claude = await sentOn(OPENROUTER, "anthropic/claude-sonnet-5.5", "auto", COMPRESSION);
  expect(claude.path).toBe("/api/v1/messages");
  expect(claude.body["plugins"]).toEqual([{ id: "context-compression", enabled: true, engine: "middle-out" }]);
  const gpt = await sentOn(OPENROUTER, "openai/gpt-4.1", "auto", COMPRESSION);
  expect(gpt.path).toBe("/api/v1/responses");
  expect(gpt.body["plugins"]).toEqual([{ id: "context-compression", enabled: true, engine: "middle-out" }]);
  // Control: a turn that asks for none turns the plugin off on the same route.
  expect((await sentOn(OPENROUTER, "anthropic/claude-sonnet-5.5", "auto", {})).body["plugins"]).toEqual([{ id: "context-compression", enabled: false }]);
});

test("a context compression ask on a route that sends no plugin is a named drop, never a silent one", async () => {
  const sent = await sentOn(ANTHROPIC, "claude-sonnet-5-5", "anthropic-messages", COMPRESSION);
  expect(sent.path).toBe("/v1/messages");
  expect(sent.body).not.toHaveProperty("plugins");
  expect(sent.warnings).toContainEqual(expect.objectContaining({ code: WARNING_CODE.samplingKnobDropped, knob: "providerContextCompression" }));
});
