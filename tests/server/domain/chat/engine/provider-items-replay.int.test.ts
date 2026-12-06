// A web search the provider ran inside a reply is stored with that reply and sent back verbatim on the next turn of an
// Anthropic Messages conversation: the variant keeps the call and its result, and the assembly puts them back on the
// reply's assistant row ahead of its prose.
// @subject packages/server/src/domain/chat/substrate/wire-history.ts
// @subject packages/server/src/domain/chat/persistence/queries.ts
import { builtinProvider, modelIdSchema } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { finiteReplies, makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createChatRoot, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import type { AnthropicStreamEvent, RecordedRequest } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, messageEnd, messageStart, recordRequest, textBlock, webSearchBlocks } from "@orb/testkit/node/helpers";

const PROVIDER = "anthropic";
const MODEL = modelIdSchema.parse("claude-opus-5");
const PAGE = {
  type: "web_search_result",
  url: "https://weather.example/paris",
  title: "Paris weather",
  ["encrypted_content"]: "SEALED-PAGE",
  ["page_age"]: null,
} as const;

function searchedReply(model: string): AnthropicStreamEvent[] {
  return [
    messageStart(model),
    ...webSearchBlocks(0, { id: "srvtoolu_1", inputJson: '{"query":"Paris weather"}', results: [PAGE] }),
    ...textBlock(2, "18C and clear."),
    ...messageEnd({ stopReason: "end_turn" }),
  ];
}

function rainReply(model: string): AnthropicStreamEvent[] {
  return anthropicTextReply(model, "Rain tomorrow.");
}

function assistantRows(body: RecordedRequest["body"]): readonly unknown[] {
  const messages = body["messages"];
  return Array.isArray(messages)
    ? messages.filter((message) => isPlainObject(message) && message["role"] === "assistant").map((row) => isPlainObject(row) && row["content"])
    : [];
}

test("the next turn on a Messages route sends the provider's earlier web search back verbatim, ahead of the reply's prose", { tags: ["slow"] }, async () => {
  const endpoint = builtinProvider(PROVIDER)?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("the Anthropic provider row names no endpoint");
  }
  const origin = new URL(endpoint).origin;
  const recorded: RecordedRequest[] = [];
  using plan = finiteReplies<(model: string) => AnthropicStreamEvent[]>("messages replay", [searchedReply, rainReply]);
  await using h = await createChatRoot({
    promptConfig: makePromptConfig({}),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.origin === origin && request.method === "GET" && url.pathname === "/v1/models") {
        return Response.json({
          data: [{ id: MODEL, type: "model", ["display_name"]: "Claude Opus 5", ["created_at"]: "2026-01-01T00:00:00Z" }],
          ["has_more"]: false,
        });
      }
      if (url.origin === origin && request.method === "POST" && url.pathname === "/v1/messages") {
        recorded.push(await recordRequest(request));
        return anthropicSse(plan.take()(MODEL));
      }
      throw new Error(`unscripted provider request: ${request.method} ${request.url}`);
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: PROVIDER, key: "controlled-anthropic-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: PROVIDER,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    api: "anthropic-messages",
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });

  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Weather in Paris?" })).aborted).toBe(false);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "And tomorrow?" })).aborted).toBe(false);

  const [first, second] = recorded;
  if (first === undefined || second === undefined || recorded.length !== 2) {
    throw new Error(`expected two /messages requests, got ${String(recorded.length)}`);
  }
  // The first turn has no earlier reply; the second sends the first reply's search ahead of its prose.
  expect(assistantRows(first.body)).toEqual([]);
  expect(assistantRows(second.body)).toEqual([
    [
      expect.objectContaining({ type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "Paris weather" } }),
      expect.objectContaining({ type: "web_search_tool_result", ["tool_use_id"]: "srvtoolu_1", content: [PAGE] }),
      expect.objectContaining({ type: "text", text: "18C and clear." }),
    ],
  ]);
});
