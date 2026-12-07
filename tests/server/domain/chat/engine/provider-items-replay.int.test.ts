// A web search the provider ran inside a reply is stored with that reply and sent back verbatim on later requests of an
// Anthropic Messages conversation: the variant keeps the call and its result, the next leg of a tool loop gets the
// depth's own search back, and the assembly puts each stored search in the frame of the depth that ran it.
// @subject packages/server/src/domain/chat/substrate/wire-history.ts
// @subject packages/server/src/domain/chat/engine/pipeline.ts
// @subject packages/server/src/domain/chat/persistence/queries.ts
import { spawn } from "node:child_process";
import { builtinProvider, modelIdSchema } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema, pluginToolWireName } from "@orb/contracts/plugin";
import { isPlainObject } from "@orb/kit/guards";
import type { FiniteReplies } from "@orb/testkit/iso";
import { finiteReplies, makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createChatRoot, makePluginBundle, SECRET_BOX_TEST_KEY, seedInstalledPlugin, seedPluginGrant } from "@orb/testkit/node/composed";
import type { AnthropicStreamEvent, RecordedRequest } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, messageEnd, messageStart, recordRequest, textBlock, toolUseBlock, webSearchBlocks } from "@orb/testkit/node/helpers";

const PROVIDER = "anthropic";
const MODEL = modelIdSchema.parse("claude-opus-5-5");
const PLUGIN = "provider-items-loop";
const TOOL = pluginToolWireName(PLUGIN, "look");

type Reply = (model: string) => AnthropicStreamEvent[];
type ChatRoot = Awaited<ReturnType<typeof createChatRoot>>;

function page(query: string): {
  readonly type: "web_search_result";
  readonly url: string;
  readonly title: string;
  readonly ["encrypted_content"]: string;
  readonly ["page_age"]: null;
} {
  return { type: "web_search_result", url: `https://weather.example/${query}`, title: query, ["encrypted_content"]: `SEALED-${query}`, ["page_age"]: null };
}

function search(index: number, id: string, query: string): AnthropicStreamEvent[] {
  return webSearchBlocks(index, { id, inputJson: JSON.stringify({ query }), results: [page(query)] });
}

function assistantRows(request: RecordedRequest | undefined): readonly unknown[] {
  const messages = request?.body["messages"];
  return Array.isArray(messages)
    ? messages.filter((message) => isPlainObject(message) && message["role"] === "assistant").map((row) => isPlainObject(row) && row["content"])
    : [];
}

function searchOf(id: string, query: string): readonly unknown[] {
  return [
    expect.objectContaining({ type: "server_tool_use", id, name: "web_search", input: { query } }),
    expect.objectContaining({ type: "web_search_tool_result", ["tool_use_id"]: id, content: [page(query)] }),
  ];
}

/** The Anthropic built-in row's edge: `/v1/models` lists the model, and each `/v1/messages` request is recorded and
 *  answered by the plan's next reply. */
function anthropicEdge(recorded: RecordedRequest[], plan: FiniteReplies<Reply>): typeof fetch {
  const origin = new URL(builtinProvider(PROVIDER)?.baseUrl ?? "").origin;
  return async (input, init) => {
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
  };
}

async function bindAnthropic(h: ChatRoot): Promise<void> {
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
}

/** A plugin tool the model can call between two searches. */
async function enableLookTool(h: ChatRoot): Promise<string> {
  const manifest = pluginManifestSchema.parse({
    id: PLUGIN,
    name: "Loop witness",
    description: "A tool the model calls between two searches.",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    capabilities: ["tools.register"],
  });
  const source = `const host = orb.host(1);
host.tools.register({name:"look",description:"Look.",replayHistory:true,
  parameters:{type:"object",properties:{},additionalProperties:false},handler:async()=>"Seen"});`;
  const installed = await seedInstalledPlugin(h.root, { caller: h.owner, bundle: makePluginBundle(manifest, source, h.root.clock.now()), grant: [] });
  const enabled = await seedPluginGrant(h.root, {
    caller: h.owner,
    pluginId: installed.outcome.id,
    grant: manifest.capabilities,
    acknowledgedNetHosts: [],
    enable: true,
  });
  return enabled.outcome.status;
}

function searchedAnswer(model: string): AnthropicStreamEvent[] {
  return [messageStart(model), ...search(0, "srvtoolu_1", "paris"), ...textBlock(2, "18C and clear."), ...messageEnd({ stopReason: "end_turn" })];
}

function searchedCall(model: string): AnthropicStreamEvent[] {
  return [
    messageStart(model),
    ...search(0, "srvtoolu_1", "paris"),
    ...toolUseBlock(2, { id: "toolu_1", name: TOOL, inputJson: "{}" }),
    ...messageEnd({ stopReason: "tool_use" }),
  ];
}

function searchedAnswerAfterCall(model: string): AnthropicStreamEvent[] {
  return [messageStart(model), ...search(0, "srvtoolu_2", "lyon"), ...textBlock(2, "Answered."), ...messageEnd({ stopReason: "end_turn" })];
}

function plainAnswer(model: string): AnthropicStreamEvent[] {
  return anthropicTextReply(model, "Done.");
}

test("the next turn on a Messages route sends the provider's earlier web search back verbatim, ahead of the reply's prose", { tags: ["slow"] }, async () => {
  const recorded: RecordedRequest[] = [];
  using plan = finiteReplies<Reply>("messages replay", [searchedAnswer, plainAnswer]);
  await using h = await createChatRoot({
    promptConfig: makePromptConfig({}),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: anthropicEdge(recorded, plan),
  });
  await bindAnthropic(h);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Weather in Paris?" })).aborted).toBe(false);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "And tomorrow?" })).aborted).toBe(false);

  expect(recorded).toHaveLength(2);
  // The first turn has no earlier reply; the second sends the first reply's search ahead of its prose.
  expect(assistantRows(recorded[0])).toEqual([]);
  expect(assistantRows(recorded[1])).toEqual([[...searchOf("srvtoolu_1", "paris"), expect.objectContaining({ type: "text", text: "18C and clear." })]]);
});

// The case starts a real plugin child, so it takes the slow budget.
test("a tool loop keeps each depth's web search and sends it back in that depth's frame, on the next leg and on a later turn", { tags: ["slow"] }, async () => {
  const recorded: RecordedRequest[] = [];
  using plan = finiteReplies<Reply>("messages loop replay", [searchedCall, searchedAnswerAfterCall, plainAnswer]);
  await using h = await createChatRoot({
    promptConfig: makePromptConfig({}),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, pluginSpawn: spawn, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: anthropicEdge(recorded, plan),
  });
  await bindAnthropic(h);
  expect(await enableLookTool(h)).toBe("enabled");
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Paris, then Lyon?" })).aborted).toBe(false);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "And now?" })).aborted).toBe(false);

  expect(recorded).toHaveLength(3);
  const callFrame = [...searchOf("srvtoolu_1", "paris"), expect.objectContaining({ type: "tool_use", id: "toolu_1", name: TOOL })];
  // The second leg gets the first depth's search back ahead of the call it answers.
  expect(assistantRows(recorded[1])).toEqual([callFrame]);
  // The later turn keeps both searches, each in the frame of the depth that ran it.
  expect(assistantRows(recorded[2])).toEqual([callFrame, [...searchOf("srvtoolu_2", "lyon"), expect.objectContaining({ type: "text", text: "Answered." })]]);
});

function lyonCall(model: string): AnthropicStreamEvent[] {
  return [
    messageStart(model),
    ...search(0, "srvtoolu_2", "lyon"),
    ...toolUseBlock(2, { id: "toolu_2", name: TOOL, inputJson: "{}" }),
    ...messageEnd({ stopReason: "tool_use" }),
  ];
}

function answeredWithoutSearch(model: string): AnthropicStreamEvent[] {
  return [messageStart(model), ...textBlock(0, "Answered."), ...messageEnd({ stopReason: "end_turn" })];
}

// The case starts a real plugin child, so it takes the slow budget.
test("a deleted tool card moves no other depth's web search: each stays with the batch it ran beside", { tags: ["slow"] }, async () => {
  const recorded: RecordedRequest[] = [];
  using plan = finiteReplies<Reply>("messages loop after a deleted card", [searchedCall, lyonCall, answeredWithoutSearch, plainAnswer]);
  await using h = await createChatRoot({
    promptConfig: makePromptConfig({}),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, pluginSpawn: spawn, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: anthropicEdge(recorded, plan),
  });
  await bindAnthropic(h);
  expect(await enableLookTool(h)).toBe("enabled");
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Paris, then Lyon?" })).aborted).toBe(false);
  const reply = (await h.root.services.chat.listMessages({ principal: h.owner, chatId: h.chatId })).messages.findLast((row) => row.role === "assistant");
  const first = reply?.toolCalls.find((record) => record.toolCallId === "toolu_1");
  if (reply === undefined || first === undefined) {
    throw new Error("the loop stored no first tool card");
  }
  await h.root.services.chat.editToolCall({
    principal: h.owner,
    chatId: h.chatId,
    messageId: reply.id,
    variantId: reply.selectedVariantId,
    toolCallId: first.toolCallId,
    turnId: first.turnId,
    callOrdinal: first.callOrdinal,
    action: "delete",
  });
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "And now?" })).aborted).toBe(false);

  expect(recorded).toHaveLength(4);
  // Lyon's search keeps the frame of the call it ran beside; Paris's batch is gone, so its search rides with the reply.
  expect(assistantRows(recorded[3])).toEqual([
    [...searchOf("srvtoolu_2", "lyon"), expect.objectContaining({ type: "tool_use", id: "toolu_2", name: TOOL })],
    [...searchOf("srvtoolu_1", "paris"), expect.objectContaining({ type: "text", text: "Answered." })],
  ]);
});
