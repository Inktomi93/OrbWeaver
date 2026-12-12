// @subject packages/inference/src/backends/openai-compat/response-map.ts
// A response map that renames one path leaves the rest of an OpenAI-shaped reply as it was: the cached-token count, the model
// id the server answered as and its system fingerprint still reach the SDK, in a JSON body and in a stream. A reply that
// carries none of them reshapes as before.

import { ownText } from "@orb/inference";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { wrapFetch } from "#inference/backends/language-model/fetch.ts";
import { responseMapTranslation } from "#inference/backends/openai-compat/response-map.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";

// The clock a cut rate limit's `retry-after` is read against.
const CLOCK = createFrozenClock();

const REQUEST_URL = "http://models.example.test/v1/chat/completions";
const CARRIED = { model: "served-model", ["system_fingerprint"]: "fp_reshape_9c1" };
const USAGE = { ["prompt_tokens"]: 20, ["completion_tokens"]: 4, ["prompt_tokens_details"]: { ["cached_tokens"]: 12 } };

function send(body: string, contentType: string, responseMap: Record<string, string>): Promise<Response> {
  const provider = wrapFetch({
    fetch: () => Promise.resolve(new Response(body, { status: 200, headers: { "content-type": contentType } })),
    secrets: NO_PROVIDER_SECRETS,
    label: ownText`carry`,
    now: CLOCK.now,
    upstreamEcho: null,
    translateResponse: responseMapTranslation({ responseMap, reasoningKeys: undefined, label: ownText`carry` }),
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

// Every usage field the usage reader and the reported-cost reader look for, in the spelling a router or a Claude-behind-a-
// router reply carries them: reasoning tokens in the completion details, the cache counts at the top of `usage`, and the
// router's own cost with its split.
const ROUTER_USAGE = {
  ["prompt_tokens"]: 20,
  ["completion_tokens"]: 9,
  ["completion_tokens_details"]: { ["reasoning_tokens"]: 5 },
  ["cache_read_input_tokens"]: 7,
  ["cache_creation_input_tokens"]: 3,
  cost: 0.0123,
  ["is_byok"]: false,
  ["cost_details"]: { ["upstream_inference_cost"]: 0.01 },
};

test("a one-path response map keeps the reasoning tokens, the top-level cache counts and the router's cost of a JSON reply", async () => {
  const reply = { choices: [{ index: 0, message: { role: "assistant", content: "Hi" }, ["finish_reason"]: "stop" }], usage: ROUTER_USAGE };
  const response = await send(JSON.stringify(reply), "application/json", { reasoningPath: "choices.0.message.thought" });
  expect(await response.json()).toMatchObject({ usage: ROUTER_USAGE });
});

test("a one-path response map keeps the reasoning tokens, the top-level cache counts and the router's cost of a streamed reply", async () => {
  const chunk = { choices: [{ index: 0, delta: {}, ["finish_reason"]: "stop" }], usage: ROUTER_USAGE };
  const response = await send(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, "text/event-stream", { reasoningPath: "choices.0.delta.thought" });
  expect(eventsOf(await response.text())).toMatchObject([{ usage: ROUTER_USAGE }]);
});

test("a mapped token path still wins over the reply's own token fields while the rest of usage rides through", async () => {
  const reply = {
    choices: [{ index: 0, message: { role: "assistant", content: "Hi" }, ["finish_reason"]: "stop" }],
    usage: { ["prompt_tokens"]: 1, ["completion_tokens"]: 1 },
    meta: { in: 40, out: 6 },
  };
  const body = await (
    await send(JSON.stringify({ ...reply, usage: { ...reply.usage, cost: 0.5 } }), "application/json", {
      promptTokensPath: "meta.in",
      completionTokensPath: "meta.out",
    })
  ).json();
  expect(body).toMatchObject({ usage: { ["prompt_tokens"]: 40, ["completion_tokens"]: 6, cost: 0.5 } });
});
