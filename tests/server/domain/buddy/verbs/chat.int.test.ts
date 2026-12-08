// @subject packages/server/src/domain/buddy/verbs/chat.ts
// @subject packages/server/src/domain/tool-use/verbs/register-agent-tool.ts
// The buddy's chat area (D363, D364) through the composed root: a chat turn runs on the buddy role with the model
// scripted at its HTTP edge, and its tools resolve only through the chat area of the agent partition. A chat message
// can never reach a workspace tool: a `bash` call the model makes anyway answers "unknown tool" from the registry and
// touches no workspace.

import { spawn } from "node:child_process";
import type { Principal } from "@orb/contracts/identity";
import {
  BUDDY_TASK,
  builtinProvider,
  CUSTOM_OPENAI_PROVIDER_ID,
  NANOGPT_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  providerDefSchema,
} from "@orb/contracts/inference";
import { estimateTokens, windowInputRoom } from "@orb/kit/tokens";
import { finiteReplies, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  freshDb,
  SECRET_BOX_TEST_KEY,
  seedAdminProvider,
  seedMissingBuddyCompanion,
} from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { buddyOutputCap, clipNote, TOOL_RESULT_CHARS_MAX } from "#server/domain/buddy/contract/loop.ts";
import { voiceText } from "#server/domain/buddy/substrate/companion.ts";
import { BUDDY_CHAT_PROMPT } from "#server/domain/buddy/substrate/prompt.ts";
import { buddyModel } from "../buddy-model.ts";

const USAGE = { promptTokens: 40, completionTokens: 8 };

/** The smallest window whose prompt room, beside the reply cap that same window earns, holds `room` tokens. The cap
 *  moves with the window (`buddyOutputCap`), so the room is a fixed point, not a constant reserve. */
function windowForRoom(room: number): number {
  for (let size = 1; size < 1_000_000; size += 1) {
    if (windowInputRoom(size, buddyOutputCap(undefined, size)) >= room) {
      return size;
    }
  }
  throw new Error(`no window gives a ${String(room)}-token prompt room`);
}

/** The smallest window whose prompt room is EXACTLY `room`: the fit's strict `>` makes equality observable, and a
 *  one-token overshoot would hide it. */
function exactWindowForRoom(room: number): number {
  for (let size = 1; size < 1_000_000; size += 1) {
    if (windowInputRoom(size, buddyOutputCap(undefined, size)) === room) {
      return size;
    }
  }
  throw new Error(`no window gives an exact ${String(room)}-token prompt room`);
}

// A server with no grammar on its tool calls returns whatever name the model wrote. The corpus refuses an unoffered
// name, so this one round answers as such a server does.
function unofferedCallStream(name: string, args: Record<string, unknown>): Response {
  const toolCalls = [{ index: 0, id: "chat-unoffered", type: "function", function: { name, arguments: JSON.stringify(args) } }];
  return new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content: "", ["tool_calls"]: toolCalls } }] })}\n\n${terminalSseLine({ finishReason: "tool_calls" })}\n\ndata: [DONE]\n\n`,
    { headers: { "content-type": "text/event-stream" } },
  );
}

test("a chat turn that names bash is answered unknown by the registry and touches no workspace", { tags: ["slow"], timeout: 120_000 }, async () => {
  using replies = finiteReplies("chat-partition", [{ text: "I can open a workspace for that.", toolCalls: [], usage: USAGE }]);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  let rounds = 0;
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method !== "POST" || !request.url.endsWith("/chat/completions")) {
      return await provider.execute(request);
    }
    rounds += 1;
    return rounds === 1 ? unofferedCallStream("bash", { script: "echo escaped > /work/out.txt" }) : await provider.execute(request);
  };
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: edge, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });

  await expect(caller.buddy.chat({ text: "Rename my two bars." })).resolves.toStrictEqual({ reply: "I can open a workspace for that." });
  const record = await caller.buddy.chatTranscript();
  expect(record.map((entry) => entry.kind)).toStrictEqual(["user", "assistant", "tool", "assistant"]);
  const tool = present(record.find((entry) => entry.kind === "tool"));
  expect([tool.name, tool.isError, JSON.parse(tool.result)]).toStrictEqual(["bash", true, { error: "unknown tool: bash" }]);
  // A chat call saw, asked, ran and checked nothing: those slots belong to a workspace build, and a phantom entry here
  // would show the user work that never happened.
  expect(tool).toMatchObject({ seen: [], asked: [], ran: [], checks: [] });
  // The chat area is the answer itself, never a restatement of a compaction it has none of.
  expect(record.filter((entry) => entry.kind === "assistant").map((entry) => entry.restatement)).toStrictEqual([false, false]);
  // No workspace exists for the call to have run in.
  await expect(caller.buddy.listSessions()).resolves.toStrictEqual([]);
});

const requestSchema = z.object({
  messages: z.array(z.looseObject({ role: z.string(), content: z.unknown() })),
  tools: z.array(z.unknown()).optional(),
});
type SentRequest = z.infer<typeof requestSchema>;

function textOf(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  return Array.isArray(content)
    ? content.map((part: unknown) => (typeof part === "object" && part !== null && "text" in part ? String(part.text) : "")).join("")
    : "";
}

// Bind the buddy role to a scripted generation connection whose window is `window` tokens.
async function bindWindow(root: ServerTestHarness, principal: Principal, window: number): Promise<void> {
  const row = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  await (await root.internalCallerFor(principal.userId)).connection.setBinding({ task: BUDDY_TASK, connectionId: row.id });
}

test("a chat turn budgets its prompt, voice and tools beside the history, so an exchange that fits only without them is left out", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // A server that reports no usage leaves the record's own estimate as the fill, which holds no prompt or tools.
  const first = { question: "The first question.", answer: "The first answer, at some length. ".repeat(400) };
  const second = "And the second question?";
  using replies = finiteReplies("chat-window", [
    { text: first.answer, toolCalls: [] },
    { text: "The second answer.", toolCalls: [], usage: USAGE },
  ]);
  const sent: SentRequest[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      sent.push(requestSchema.parse(JSON.parse(body)));
      return replies.take();
    },
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  await bindWindow(root, principal, 64_000);

  await caller.buddy.chat({ text: first.question });
  const measured = present(sent[0]);
  const system = estimateTokens(textOf(measured.messages.find((message) => message.role === "system")?.content));
  const prefix = system + estimateTokens(JSON.stringify(measured.tools));
  const oldExchange = estimateTokens(first.question) + estimateTokens(first.answer) + estimateTokens(second);
  // The second turn's prompt room: the old exchange plus half the fixed prefix, so the exchange only fits without it.
  const room = Math.ceil(oldExchange + prefix / 2);
  await bindWindow(root, principal, windowForRoom(room));

  await caller.buddy.chat({ text: second });
  expect(sent).toHaveLength(2);
  // Only the newest question goes: the first exchange would push the prompt, voice and tools past the size.
  const history = present(sent[1])
    .messages.filter((message) => message.role !== "system")
    .map((message) => textOf(message.content));
  expect(history).toStrictEqual([second]);
});

// The two hosted wire shapes a non-Anthropic chat connection sends. Both call a chat tool, so the round that answers
// the call replays the transport provenance the vendor requires: Gemini's thought signature on the functionCall, and
// OpenRouter's reasoning_details beside the assistant turn.
const GOOGLE_CHAT_SIGNATURE = "private-chat-google-signature";
const googleChatPartSchema = z.looseObject({
  ["functionCall"]: z.looseObject({ id: z.string().optional(), name: z.string(), args: z.record(z.string(), z.unknown()) }).optional(),
  text: z.string().optional(),
  thoughtSignature: z.string().optional(),
});
const googleChatBodySchema = z.object({ contents: z.array(z.object({ role: z.string(), parts: z.array(googleChatPartSchema) })) });

/** The generateContent stream as the vendor documents it: one part per frame, then the finish with its usage. */
function googleChatStream(parts: readonly z.infer<typeof googleChatPartSchema>[]): Response {
  const frames = [
    ...parts.map((part) => ({ candidates: [{ content: { role: "model", parts: [part] } }] })),
    {
      candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, totalTokenCount: 110 },
    },
  ];
  return new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}

test("a chat turn on Google keeps its call's thought signature and the next round replays it", { tags: ["slow"], timeout: 120_000 }, async () => {
  const definition = providerDefSchema.parse({
    id: "controlled-chat-google",
    label: "Controlled chat Google endpoint",
    wire: "google-generative-ai",
    auth: "endpoint",
    apis: ["google-generative-ai"],
    catalog: "url",
    metered: true,
  });
  const callArguments = { condition: "true", global: false };
  const answers = [
    googleChatStream([{ ["functionCall"]: { id: "chat-google-call", name: "check_condition", args: callArguments }, thoughtSignature: GOOGLE_CHAT_SIGNATURE }]),
    googleChatStream([{ text: "Done." }]),
  ];
  const bodies: unknown[] = [];
  let next = 0;
  const google: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method !== "POST" || !new URL(request.url).pathname.endsWith(":streamGenerateContent")) {
      throw new Error(`unscripted provider URL: ${request.url}`);
    }
    bodies.push(await request.json());
    const answer = answers[next];
    next += 1;
    if (answer === undefined) {
      throw new Error("the provider was asked for more answers than the case scripted");
    }
    return answer;
  };
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    providerFetch: google,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    startJobs: false,
  });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  await seedAdminProvider(root, definition, root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: definition.id, key: "controlled-chat-google-key" });
  const connection = await root.services.connection.create({
    principal,
    providerId: definition.id,
    credentialId: credential.id,
    baseUrl: "http://127.0.0.1:8712/v1beta",
    model: "controlled-chat-google-model",
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        output: { modalities: ["text"], maxTokens: { min: 1, max: 8192 } },
        tools: { parallel: false },
        reasoning: { replay: "signed" },
      },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });

  await expect(caller.buddy.chat({ text: "Check that rule." })).resolves.toStrictEqual({ reply: "Done." });
  expect(bodies).toHaveLength(2);
  const parts = googleChatBodySchema.parse(bodies[1]).contents.flatMap((content) => content.parts);
  expect(parts.filter((part) => part["functionCall"]?.name === "check_condition").map((part) => part.thoughtSignature)).toStrictEqual([GOOGLE_CHAT_SIGNATURE]);
});

const OPENROUTER_CHAT_DETAIL = {
  type: "reasoning.encrypted",
  data: "chat-provider-opaque-reasoning-blob",
  id: "chat-rs_1",
  format: "anthropic-claude-v1",
  index: 0,
} as const;
const openRouterChatBodySchema = z.object({
  messages: z.array(
    z.looseObject({ role: z.string(), ["reasoning_details"]: z.json().optional(), ["tool_calls"]: z.array(z.object({ id: z.string() })).optional() }),
  ),
});

function openRouterChatSse(...frames: readonly object[]): Response {
  const lines = frames.map((fields) => `data: ${JSON.stringify({ id: "gen-chat", choices: [{ index: 0, delta: fields, ["finish_reason"]: null }] })}`);
  return new Response(`${[...lines, terminalSseLine({ finishReason: "stop", delta: {} })].join("\n\n")}\n\ndata: [DONE]\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

test("a chat turn on OpenRouter keeps the details a call carried and the next round replays them", { tags: ["slow"], timeout: 120_000 }, async () => {
  const hostedUrl = `${(builtinProvider(OPENROUTER_PROVIDER_ID)?.baseUrl ?? "").replace(/\/$/u, "")}/chat/completions`;
  const callArguments = JSON.stringify({ condition: "true", global: false });
  const bodies: z.infer<typeof openRouterChatBodySchema>[] = [];
  const openRouter: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url !== hostedUrl) {
      throw new Error(`unscripted provider URL: ${request.url}`);
    }
    const body = openRouterChatBodySchema.parse(await request.json());
    bodies.push(body);
    if (bodies.length === 1) {
      return openRouterChatSse(
        { role: "assistant", ["reasoning_details"]: [OPENROUTER_CHAT_DETAIL] },
        { ["tool_calls"]: [{ index: 0, id: "chat-openrouter-call", type: "function", function: { name: "check_condition", arguments: callArguments } }] },
      );
    }
    return openRouterChatSse({ role: "assistant", content: "Done." });
  };
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    providerFetch: openRouter,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    startJobs: false,
  });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: "controlled-chat-openrouter-key" });
  const connection = await root.services.connection.create({
    principal,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: "controlled-chat-openrouter-model",
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: true }, reasoning: { replay: "signed" } },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });

  await expect(caller.buddy.chat({ text: "Check that rule." })).resolves.toStrictEqual({ reply: "Done." });
  expect(bodies).toHaveLength(2);
  const assistant = present(bodies[1]).messages.find((message) => message.role === "assistant");
  expect(assistant?.["reasoning_details"]).toStrictEqual([OPENROUTER_CHAT_DETAIL]);
});

const NANOGPT_CHAT_THOUGHT = "The rule reads true; check it before answering.";
const nanoGptChatBodySchema = z.object({
  messages: z.array(
    z.looseObject({ role: z.string(), ["reasoning_content"]: z.string().optional(), ["tool_calls"]: z.array(z.object({ id: z.string() })).optional() }),
  ),
});

test("a chat turn on NanoGPT sends a call's plain thinking back on the round that answers it", { tags: ["slow"], timeout: 120_000 }, async () => {
  const hostedUrl = `${(builtinProvider(NANOGPT_PROVIDER_ID)?.baseUrl ?? "").replace(/\/$/u, "")}/chat/completions`;
  const callArguments = JSON.stringify({ condition: "true", global: false });
  const bodies: z.infer<typeof nanoGptChatBodySchema>[] = [];
  const nanoGpt: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ object: "list", data: [] });
    }
    if (request.url !== hostedUrl) {
      throw new Error(`unscripted provider URL: ${request.url}`);
    }
    bodies.push(nanoGptChatBodySchema.parse(await request.json()));
    if (bodies.length === 1) {
      return openRouterChatSse(
        { role: "assistant", ["reasoning_content"]: NANOGPT_CHAT_THOUGHT },
        { ["tool_calls"]: [{ index: 0, id: "chat-nanogpt-call", type: "function", function: { name: "check_condition", arguments: callArguments } }] },
      );
    }
    return openRouterChatSse({ role: "assistant", content: "Done." });
  };
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    providerFetch: nanoGpt,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    startJobs: false,
  });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  const credential = await root.services.credentials.add({ principal, provider: NANOGPT_PROVIDER_ID, key: "controlled-chat-nanogpt-key" });
  const connection = await root.services.connection.create({
    principal,
    providerId: NANOGPT_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: "controlled-chat-nanogpt-model",
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        tools: { parallel: true },
        reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"], replay: "text" },
      },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });

  await expect(caller.buddy.chat({ text: "Check that rule." })).resolves.toStrictEqual({ reply: "Done." });
  expect(bodies).toHaveLength(2);
  const call = present(bodies[1]).messages.find((message) => message.tool_calls?.[0]?.id === "chat-nanogpt-call");
  expect(call?.["reasoning_content"]).toBe(NANOGPT_CHAT_THOUGHT);
});

test("a chat turn cancelled mid-round ends on the caller's signal and stores no reply", { tags: ["slow"], timeout: 120_000 }, async () => {
  // The round never reaches a completion: the edge holds the request open, so the plan is spent before the abort.
  using replies = finiteReplies("chat-cancel", []);
  const entered = Promise.withResolvers<void>();
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  // The model holds the round open until the caller aborts; a request that arrives already aborted refuses at once
  // rather than waiting for a signal that will never fire again.
  const abortReason = (): Error => new Error("the held round was aborted");
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/chat/completions")) {
      entered.resolve();
      return await new Promise<never>((_resolve, reject) => {
        if (request.signal.aborted) {
          reject(abortReason());
          return;
        }
        request.signal.addEventListener("abort", () => reject(abortReason()), { once: true });
      });
    }
    return await provider.execute(request);
  };
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: edge, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  await bindWindow(root, principal, 32_000);

  const cancelled = new AbortController();
  const turn = root.services.buddy.chat({ principal, text: "Thanks!", signal: cancelled.signal });
  await entered.promise;
  cancelled.abort(new Error("the client went away"));

  // The turn ends as a cancel, not a provider fault, and the round it was in stores nothing: the record holds the
  // message it was answering and no assistant entry.
  await expect(turn).rejects.toMatchObject({ code: BUDDY_OP_CODES.cancelled });
  expect((await caller.buddy.chatTranscript()).map((entry) => entry.kind)).toStrictEqual(["user"]);
});

test("a record past the room keeps the newest message whole, and a trim starts at a user message, never an answer", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // One token per non-ASCII codepoint: the first message alone is past the room these turns bind.
  const long = "é".repeat(40_000);
  using replies = finiteReplies("chat-trim", [
    { text: "Noted.", toolCalls: [] },
    { text: "Second.", toolCalls: [] },
    { text: "Third.", toolCalls: [] },
  ]);
  const sent: SentRequest[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      sent.push(requestSchema.parse(JSON.parse(body)));
      return replies.take();
    },
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  await bindWindow(root, principal, 64_000);

  // The user's turn, without the system row the wire prepends: what the model is actually shown of the record.
  const historyOf = (request: SentRequest): readonly string[] =>
    request.messages.filter((message) => message.role !== "system").map((message) => textOf(message.content));

  // The newest message always goes, however far past the room it is: dropping it would answer nothing.
  await caller.buddy.chat({ text: long });
  expect(historyOf(present(sent[0]))).toStrictEqual([long]);

  // A room that holds the three small entries beside the fixed prefix, and nothing of the 40k-token question.
  const measured = present(sent[0]);
  const prefix =
    estimateTokens(textOf(measured.messages.find((message) => message.role === "system")?.content)) + estimateTokens(JSON.stringify(measured.tools));
  const room = ["Noted.", "second question", "Second.", "third question"].reduce((sum, text) => sum + estimateTokens(text), prefix) + 8000;
  await bindWindow(root, principal, windowForRoom(room));

  // The trim starts at the newest user message: the answer before it fits, but an answer is not a boundary.
  await caller.buddy.chat({ text: "second question" });
  expect(historyOf(present(sent[1]))).toStrictEqual(["second question"]);

  // Two exchanges fit beside the prefix, and the trim starts at the second question, never cutting an answer from its call.
  await caller.buddy.chat({ text: "third question" });
  expect(historyOf(present(sent[2]))).toStrictEqual(["second question", "Second.", "third question"]);
});

test("the room counts the system prompt and the tools beside the record, so a record sixteen tokens over is trimmed", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const first = "é".repeat(3000);
  using replies = finiteReplies("chat-prefix", [
    { text: "Noted.", toolCalls: [] },
    { text: "Second.", toolCalls: [], usage: USAGE },
  ]);
  const sent: SentRequest[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      sent.push(requestSchema.parse(JSON.parse(body)));
      return replies.take();
    },
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  await bindWindow(root, principal, 64_000);

  await caller.buddy.chat({ text: first });
  const measured = present(sent[0]);
  const prefix =
    estimateTokens(textOf(measured.messages.find((message) => message.role === "system")?.content)) + estimateTokens(JSON.stringify(measured.tools));
  const oldExchange = estimateTokens(first) + estimateTokens("Noted.") + estimateTokens("second question");
  // Sixteen tokens under the record's send: a prefix that counts only the prompt, or only the prompt and voice, still lets
  // the old question in; counting the tools too is what trims it.
  await bindWindow(root, principal, windowForRoom(oldExchange + prefix - 16));

  await caller.buddy.chat({ text: "second question" });
  const history = present(sent[1])
    .messages.filter((message) => message.role !== "system")
    .map((message) => textOf(message.content));
  expect(history).toStrictEqual(["second question"]);
});

test("the room counts the voice beside the prompt and the tools, so an exchange two tokens over is trimmed", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const first = "first question";
  const answer = "Noted.";
  const second = "second question";
  // No reply reports usage, so the fit weighs the whole old exchange by the record's own estimate beside the prefix.
  using replies = finiteReplies("chat-voice-room", [
    { text: answer, toolCalls: [] },
    { text: "Second.", toolCalls: [] },
  ]);
  const sent: SentRequest[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      sent.push(requestSchema.parse(JSON.parse(body)));
      return replies.take();
    },
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  await bindWindow(root, principal, 64_000);

  await caller.buddy.chat({ text: first });
  // The reacted turn moved the familiar, so the next turn's voice is read from the same view the turn reads, never from
  // the first request: its voice is the one before the reaction, and a prefix built from it is not this turn's prefix.
  const view = await caller.buddy.companion();
  const voice = voiceText({
    name: view.name,
    personality: view.personality,
    temperament: view.temperament,
    bond: view.bond.tier,
    mood: view.mood,
    stats: view.stats,
  });
  const prefix = estimateTokens(BUDDY_CHAT_PROMPT) + estimateTokens(voice) + estimateTokens(JSON.stringify(present(present(sent[0]).tools)));
  const exchange = estimateTokens(first) + estimateTokens(answer) + estimateTokens(second);
  // Two tokens under the record's send: a prefix without the voice, or with the voice subtracted, still lets the old
  // exchange in, and only the voice's own count added to the prefix keeps it out.
  await bindWindow(root, principal, exactWindowForRoom(exchange + prefix - 2));

  await caller.buddy.chat({ text: second });
  const history = present(sent[1])
    .messages.filter((message) => message.role !== "system")
    .map((message) => textOf(message.content));
  expect(history).toStrictEqual([second]);
});

test("a reported exchange exactly at the prompt room still goes: the fit stops only past the room", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const first = "first question";
  // One token per non-ASCII codepoint, so the newest question's own length is the only variable in the measure.
  const second = "é".repeat(60);
  using replies = finiteReplies("chat-exact-room", [
    { text: "Noted.", toolCalls: [], usage: USAGE },
    { text: "Second.", toolCalls: [], usage: USAGE },
  ]);
  const sent: SentRequest[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      sent.push(requestSchema.parse(JSON.parse(body)));
      return replies.take();
    },
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  await bindWindow(root, principal, 64_000);
  await caller.buddy.chat({ text: first });

  // The old answer reported its usage, so the fit measures this slice by the report alone: its prompt (40) and reply
  // (8) plus the newest question (60). That exact room is not PAST the room, so the strict check keeps the exchange;
  // a `>=` check would drop the half before the newest question.
  const room = USAGE.promptTokens + USAGE.completionTokens + estimateTokens(second);
  await bindWindow(root, principal, exactWindowForRoom(room));
  await caller.buddy.chat({ text: second });
  const history = present(sent[1])
    .messages.filter((message) => message.role !== "system")
    .map((message) => textOf(message.content));
  expect(history).toStrictEqual([first, "Noted.", second]);
});

test("a chat turn is offered tools on every round but its last, where the round gate withholds them", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const call = { name: "check_condition", argumentsJson: JSON.stringify({ condition: "true", global: false }) };
  const calling = { text: "", toolCalls: [call] };
  using replies = finiteReplies("chat-last-round", [
    calling,
    calling,
    calling,
    calling,
    calling,
    calling,
    calling,
    { text: "Done.", toolCalls: [], usage: USAGE },
  ]);
  const sent: SentRequest[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      sent.push(requestSchema.parse(JSON.parse(body)));
      return replies.take();
    },
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  await bindWindow(root, principal, 64_000);

  // A wire that hands its calls back runs one round per request; its eighth is BUDDY_ROUNDS_MAX, so it is offered no
  // tools and the model's text answer ends the turn.
  await expect(caller.buddy.chat({ text: "keep calling" })).resolves.toStrictEqual({ reply: "Done." });
  expect(sent).toHaveLength(8);
  expect((present(sent[0]).tools ?? []).length).toBeGreaterThan(0);
  expect(present(sent[7]).tools ?? []).toStrictEqual([]);
});

test("a chat tool answer past the cap stores the clipped length and the note naming what was cut", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // The model names a settings key no row has, and the refusal echoes it: the answer is past the cap without a workspace.
  const key = "k".repeat(9000);
  using replies = finiteReplies("chat-clip", [
    { text: "", toolCalls: [{ name: "explain_setting", argumentsJson: JSON.stringify({ section: "x", key }) }] },
    { text: "Done.", toolCalls: [], usage: USAGE },
  ]);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  await bindWindow(root, principal, 64_000);

  await caller.buddy.chat({ text: "explain that setting" });
  const tool = present((await caller.buddy.chatTranscript()).find((entry) => entry.kind === "tool"));
  const total = present(tool.clipped);
  expect(total).toBeGreaterThan(TOOL_RESULT_CHARS_MAX);
  expect(tool.result.length).toBe(TOOL_RESULT_CHARS_MAX + clipNote(total - TOOL_RESULT_CHARS_MAX, total).length);
  expect(tool.result.endsWith(clipNote(total - TOOL_RESULT_CHARS_MAX, total))).toBe(true);
});

test("a chat turn on a buddy whose companion row is gone sends the prompt alone, never a phantom voice", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("chat-no-companion", [{ text: "Still here.", toolCalls: [], usage: USAGE }]);
  const sent: SentRequest[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      sent.push(requestSchema.parse(JSON.parse(body)));
      return replies.take();
    },
  });
  // The store loses the companion row after the hatch minted the agent; a later hatch would write one, but a backup
  // restore or a fault between the two writes leaves a buddy the companion verbs call a broken store. Chat still runs.
  using held = await freshDb();
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false, db: held.db });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  const agentUserId = await root.app.sessions.findAgentPrincipal(principal.userId);
  if (agentUserId === null) {
    throw new Error("the hatch made no agent principal");
  }
  await seedMissingBuddyCompanion(held.db, agentUserId);

  await expect(caller.buddy.chat({ text: "Are you there?" })).resolves.toStrictEqual({ reply: "Still here." });
  const system = present(present(sent[0]).messages.find((message) => message.role === "system"));
  expect(textOf(system.content)).toBe(BUDDY_CHAT_PROMPT.trim());
});
