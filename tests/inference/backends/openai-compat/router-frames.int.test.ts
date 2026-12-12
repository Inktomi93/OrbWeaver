// @subject packages/inference/src/backends/openai-compat/router-frames.ts
// @subject packages/inference/src/backends/openai-compat/model.ts
// The router route runs on the compatible package. What the router's own client used to do is the parity bar: its
// attribution headers and routing fields on the request, its `reasoning_details` folded and replayed, its
// `url_citation` annotations as sources, its upstream vendor and its usage accounting read. A frame member the router
// frames cannot read (an annotation that is no `url_citation`, an image item that does not parse, an untyped detail) is
// witnessed by kind and type on a stream and on a generated body, and its readable siblings still land. Each case streams the
// router's real frame shapes through the production executor with only the provider's bytes scripted, beside a
// compatible server on the same wire that states none of the router's features.
import type { ProviderId } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, GENERATION_FLOOR, OPENROUTER_PROVIDER_ID, providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatHistoryMessage, ChatResult } from "@orb/inference";
import { reasoningPart, textPart } from "@orb/inference";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const ROUTER: ProviderId = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
const COMPATIBLE: ProviderId = providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID);
const MODEL = "anthropic/claude-sonnet-5.5";
const EVENT_STREAM = { "content-type": "text/event-stream" };
const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };
const CONTINUE_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Continue." }] };
const APP_URL_HEADER = "http-referer";
const APP_TITLE_HEADER = "x-openrouter-title";

/** A chat-completions stream of `deltas`, closed by a `stop` chunk carrying `usage`, with the router's `provider` on
 *  every chunk when `upstream` is set. */
function chatSse(deltas: readonly Record<string, unknown>[], usage: Record<string, unknown>, upstream?: string): string {
  const chunk = (delta: Record<string, unknown>, finish: string | null, totals?: Record<string, unknown>): string =>
    `data: ${JSON.stringify({
      id: "gen-scripted",
      object: "chat.completion.chunk",
      created: 1,
      model: MODEL,
      ...(upstream === undefined ? {} : { provider: upstream }),
      choices: [{ index: 0, delta, ["finish_reason"]: finish }],
      ...(totals === undefined ? {} : { usage: totals }),
    })}\n\n`;
  return `${deltas.map((delta) => chunk(delta, null)).join("")}${chunk({}, "stop", usage)}data: [DONE]\n\n`;
}

const PLAIN_USAGE = { ["prompt_tokens"]: 10, ["completion_tokens"]: 5, ["total_tokens"]: 15 };

/** One chat turn on `providerId` against one scripted body: the turn and the request it sent. */
async function turnOn(
  providerId: ProviderId,
  sse: string,
  history: readonly ChatHistoryMessage[] = [USER_LINE],
): Promise<{ readonly turn: ChatResult; readonly sent: RecordedRequest }> {
  using replies = finiteReplies("router sse", [sse]);
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      recorded.push(await recordRequest(input, init));
      return new Response(replies.take(), { status: 200, headers: EVENT_STREAM });
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId,
    model: MODEL,
    api: "chat-completions",
    capability: generationCapability({ reasoning: { mode: "adaptive", enabled: true, effortLevels: ["high"] } }),
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history,
  });
  const [sent] = recorded;
  if (sent === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return { turn, sent };
}

test("a router turn sends the attribution headers and the router's routing fields; a compatible server sends neither", async () => {
  const router = await turnOn(ROUTER, chatSse([{ content: "Hi." }], PLAIN_USAGE));
  expect(router.sent.headers[APP_URL_HEADER]).toMatch(/^https?:\/\//u);
  expect(router.sent.headers[APP_TITLE_HEADER]).toMatch(/\S/u);
  // The router keeps a session on one upstream by its sticky routing, so no upstream is pinned.
  expect(router.sent.body["provider"]).toBeUndefined();
  expect(router.sent.body["plugins"]).toEqual([expect.objectContaining({ enabled: false })]);

  const compatible = await turnOn(COMPATIBLE, chatSse([{ content: "Hi." }], PLAIN_USAGE));
  expect(compatible.sent.headers[APP_URL_HEADER]).toBeUndefined();
  expect(compatible.sent.headers[APP_TITLE_HEADER]).toBeUndefined();
  expect(compatible.sent.body["provider"]).toBeUndefined();
  expect(compatible.sent.body["plugins"]).toBeUndefined();
});

const SIGNED_TEXT = { type: "reasoning.text", text: "Weigh", format: "anthropic-claude-v1" } as const;

test("streamed reasoning_details merge into one entry on the reasoning part, as the router's own client folded them", async () => {
  const { turn } = await turnOn(
    ROUTER,
    chatSse(
      [
        { reasoning: "Weigh", ["reasoning_details"]: [SIGNED_TEXT] },
        { reasoning: "ing.", ["reasoning_details"]: [{ type: "reasoning.text", text: "ing.", signature: "sig-1" }] },
        { content: "Done." },
      ],
      PLAIN_USAGE,
    ),
  );
  expect(turn.reasoning).toBe("Weighing.");
  expect(turn.reasoningParts?.map((part) => part.meta?.openrouter?.reasoningDetails)).toEqual([
    [{ type: "reasoning.text", text: "Weighing.", format: "anthropic-claude-v1", signature: "sig-1" }],
  ]);
  // The details live on the reasoning part, so the sidecar's raw bag does not keep a second copy.
  expect(turn.providerMetadata).toEqual({ wire: "openai-compat", raw: { usage: PLAIN_USAGE } });
});

test("details with no reasoning text (an encrypted block) still land on a reasoning part, so they replay", async () => {
  const encrypted = { type: "reasoning.encrypted", data: "opaque", format: "openai-responses-v1" } as const;
  const { turn } = await turnOn(ROUTER, chatSse([{ ["reasoning_details"]: [encrypted] }, { content: "Done." }], PLAIN_USAGE));
  expect(turn.reasoningParts?.map((part) => part.meta?.openrouter?.reasoningDetails)).toEqual([[encrypted]]);
});

test("a url_citation annotation surfaces as a source with its span and passage", async () => {
  const citation = {
    type: "url_citation",
    ["url_citation"]: { url: "https://example.test/cited", title: "Cited", content: "the passage", ["start_index"]: 0, ["end_index"]: 5 },
  };
  const { turn } = await turnOn(ROUTER, chatSse([{ content: "Done." }, { annotations: [citation] }], PLAIN_USAGE));
  expect(turn.sources).toEqual([{ url: "https://example.test/cited", title: "Cited", atChars: 0, endChars: 5, citedText: "the passage" }]);
});

test("the router's usage accounting is the measured cost, and its upstream vendor and charge reach the metadata", async () => {
  const usage = { ...PLAIN_USAGE, cost: 0.001, ["is_byok"]: false, ["cost_details"]: { ["upstream_inference_cost"]: 0.0009 } };
  const { turn } = await turnOn(ROUTER, chatSse([{ content: "Done." }], usage, "Anthropic"));
  expect(turn.usage.costUsd).toBe(0.001);
  expect(turn.usage.costProvenance).toBe("measured");
  expect(turn.providerMetadata).toEqual({
    wire: "openai-compat",
    upstreamProvider: "Anthropic",
    upstreamCost: 0.0009,
    raw: { metadata: { provider: "Anthropic" }, usage },
  });
});

test("a replay drops an unsigned text detail of a signing format and keeps the signed one", async () => {
  const signed = { ...SIGNED_TEXT, signature: "sig-1" };
  const assistant: ChatHistoryMessage = {
    role: "assistant",
    content: [textPart("Done."), reasoningPart({ type: "reasoning", text: "Weigh", meta: { openrouter: { reasoningDetails: [SIGNED_TEXT, signed] } } })],
  };
  const { sent } = await turnOn(ROUTER, chatSse([{ content: "Next." }], PLAIN_USAGE), [USER_LINE, assistant, CONTINUE_LINE]);
  const messages = z.array(z.record(z.string(), z.unknown())).parse(sent.body["messages"]);
  expect(messages.find((message) => message["role"] === "assistant")?.["reasoning_details"]).toEqual([signed]);
});

// A format the router names that the frames do not know may be a signing one, so its unsigned text detail stays home
// and the stream witnesses it; a format the router says never signs replays unsigned.
const UNLISTED_FORMAT_TEXT = { type: "reasoning.text", text: "Weigh", format: "future-vendor-v9" } as const;
const NEVER_SIGNED_TEXT = { type: "reasoning.text", text: "Weigh", format: "openai-responses-v1" } as const;

test("a replay keeps an unsigned text detail of a format that never signs and drops one of a format the frames do not know", async () => {
  const assistant: ChatHistoryMessage = {
    role: "assistant",
    content: [
      textPart("Done."),
      reasoningPart({ type: "reasoning", text: "Weigh", meta: { openrouter: { reasoningDetails: [UNLISTED_FORMAT_TEXT, NEVER_SIGNED_TEXT] } } }),
    ],
  };
  const { sent } = await turnOn(ROUTER, chatSse([{ content: "Next." }], PLAIN_USAGE), [USER_LINE, assistant, CONTINUE_LINE]);
  const messages = z.array(z.record(z.string(), z.unknown())).parse(sent.body["messages"]);
  expect(messages.find((message) => message["role"] === "assistant")?.["reasoning_details"]).toEqual([NEVER_SIGNED_TEXT]);
});

test("a streamed text detail of a format the frames do not know is witnessed, and still rides the reasoning part", async () => {
  const { turn } = await turnOn(ROUTER, chatSse([{ reasoning: "Weigh", ["reasoning_details"]: [UNLISTED_FORMAT_TEXT] }, { content: "Done." }], PLAIN_USAGE));
  const witnessed = turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField ? [event.key] : []));
  expect(witnessed).toEqual([UNLISTED_FORMAT_TEXT.type]);
  expect(turn.reasoningParts?.map((part) => part.meta?.openrouter?.reasoningDetails)).toEqual([[UNLISTED_FORMAT_TEXT]]);
});

/** The file-parser plugin's annotation: no `url_citation`, so the frames read no source from it. */
const FILE_ANNOTATION = { type: "file", file: { hash: "abc", name: "doc.pdf", content: [{ type: "text", text: "parsed" }] } };
const CITATION = { type: "url_citation", ["url_citation"]: { url: "https://example.test/cited" } };
const UNPARSABLE_IMAGE = { type: "image_url", ["image_url"]: { url: "not a url" } };

test("a stream's unread annotation, image item and untyped detail are each witnessed, and the read siblings still land", async () => {
  const { turn } = await turnOn(
    ROUTER,
    chatSse(
      [
        { reasoning: "Weigh", ["reasoning_details"]: [{ text: "no type" }, SIGNED_TEXT] },
        { content: "Done." },
        { annotations: [FILE_ANNOTATION, CITATION], images: [UNPARSABLE_IMAGE] },
      ],
      PLAIN_USAGE,
    ),
  );
  expect(turn.reply).toBe("Done.");
  const witnessed = turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField ? [event.key] : []));
  expect(witnessed).toEqual(["untyped", "file", "image_url"]);
  // The readable members beside them: the citation is a source, and the typed detail rides the reasoning part.
  expect(turn.sources?.map((source) => source.url)).toEqual(["https://example.test/cited"]);
  expect(turn.reasoningParts?.map((part) => part.meta?.openrouter?.reasoningDetails)).toEqual([[SIGNED_TEXT]]);
});

test("a generated image reply's unread annotation is witnessed on the image result, and its picture still lands", async () => {
  const picture = "aGk=";
  const reply = {
    id: "image-reply",
    object: "chat.completion",
    created: 0,
    model: MODEL,
    choices: [
      {
        index: 0,
        ["finish_reason"]: "stop",
        message: {
          role: "assistant",
          content: "",
          images: [{ type: "image_url", ["image_url"]: { url: `data:image/png;base64,${picture}` } }],
          annotations: [FILE_ANNOTATION],
        },
      },
    ],
    usage: PLAIN_USAGE,
  };
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json(reply)) });
  const connection = await wireConnection(root, {
    task: "generateImage",
    providerId: ROUTER,
    model: MODEL,
    key: "router-key",
    capability: generationCapability({ output: { ...GENERATION_FLOOR.output, modalities: ["image"] } }),
    declaredFeatures: { images: "chat-modalities" },
  });
  const result = await root.app.runtime.executor.generateImage({ signal: new AbortController().signal, connection, prompt: "a lake" });
  expect(result.images.map((image) => image.base64)).toEqual([picture]);
  expect(result.warnings.filter((warning) => warning.code === WARNING_CODE.unmodelledWireField)).toMatchObject([{ key: "file", route: { provider: ROUTER } }]);
});
