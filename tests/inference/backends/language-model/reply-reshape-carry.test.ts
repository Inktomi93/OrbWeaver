// @subject packages/inference/src/backends/language-model/fetch.ts
// A response map that renames one path leaves the rest of an OpenAI-shaped reply as it was: the cached-token count, the model
// id the server answered as and its system fingerprint still reach the SDK, in a JSON body and in a stream. A reply that
// carries none of them reshapes as before.

import { expect, test } from "@orb/testkit/node";
import { NO_PROVIDER_SECRETS } from "#inference/backends/http/sanitize.ts";
import { wrapFetch } from "#inference/backends/language-model/fetch.ts";

const REQUEST_URL = "http://models.example.test/v1/chat/completions";
const CARRIED = { model: "served-model", ["system_fingerprint"]: "fp_reshape_9c1" };
const USAGE = { ["prompt_tokens"]: 20, ["completion_tokens"]: 4, ["prompt_tokens_details"]: { ["cached_tokens"]: 12 } };

function send(body: string, contentType: string, responseMap: Record<string, string>): Promise<Response> {
  const provider = wrapFetch({
    fetch: () => Promise.resolve(new Response(body, { status: 200, headers: { "content-type": contentType } })),
    secrets: NO_PROVIDER_SECRETS,
    label: "carry",
    responseMap,
    upstreamEcho: null,
    reasoningKeys: undefined,
  });
  return provider(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }) });
}

/** The data objects of an SSE body, without its terminator. */
function eventsOf(text: string): unknown[] {
  return text
    .split("\n\n")
    .filter((frame) => frame.startsWith("data: ") && !frame.includes("[DONE]"))
    .map((frame): unknown => JSON.parse(frame.slice("data: ".length)));
}

const CARRIED_FIELDS = { ...CARRIED, usage: { ["prompt_tokens"]: 20, ["completion_tokens"]: 4, ["prompt_tokens_details"]: { ["cached_tokens"]: 12 } } };

test("a one-path response map keeps the cached tokens, the served model id and the system fingerprint of a JSON reply", async () => {
  const reply = { ...CARRIED, choices: [{ index: 0, message: { role: "assistant", content: "Hi" }, ["finish_reason"]: "stop" }], usage: USAGE };
  const response = await send(JSON.stringify(reply), "application/json", { reasoningPath: "choices.0.message.thought" });
  expect(await response.json()).toMatchObject({ ...CARRIED_FIELDS, choices: [{ message: { content: "Hi" }, ["finish_reason"]: "stop" }] });
});

test("a one-path response map keeps the cached tokens, the served model id and the system fingerprint of a streamed reply", async () => {
  const chunk = { ...CARRIED, choices: [{ index: 0, delta: {}, ["finish_reason"]: "stop" }], usage: USAGE };
  const response = await send(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, "text/event-stream", { reasoningPath: "choices.0.delta.thought" });
  expect(eventsOf(await response.text())).toMatchObject([{ ...CARRIED_FIELDS, choices: [{ ["finish_reason"]: "stop" }] }]);
});

test("a mapped reply that carries none of them reshapes without them", async () => {
  const reply = {
    choices: [{ index: 0, message: { role: "assistant", content: "Hi" }, ["finish_reason"]: "stop" }],
    usage: { ["prompt_tokens"]: 3, ["completion_tokens"]: 1 },
  };
  const body: unknown = await (await send(JSON.stringify(reply), "application/json", { reasoningPath: "choices.0.message.thought" })).json();
  expect(body).toEqual({
    choices: [{ message: { content: "Hi", role: "assistant" }, ["finish_reason"]: "stop" }],
    usage: { ["prompt_tokens"]: 3, ["completion_tokens"]: 1 },
  });
});
