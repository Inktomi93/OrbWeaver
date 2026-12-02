// @subject packages/server/src/domain/buddy/verbs/chat.ts
// @subject packages/server/src/domain/tool-use/verbs/register-agent-tool.ts
// The buddy's chat area (D363, D364) through the composed root: a chat turn runs on the buddy role with the model
// scripted at its HTTP edge, and its tools resolve only through the chat area of the agent partition. A chat message
// can never reach a workspace tool: a `bash` call the model makes anyway answers "unknown tool" from the registry and
// touches no workspace.

import { spawn } from "node:child_process";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK } from "@orb/contracts/inference";
import { estimateTokens, windowInputRoom } from "@orb/kit/tokens";
import { finiteReplies, present } from "@orb/testkit/iso";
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
} from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { buddyOutputCap } from "#server/domain/buddy/contract/loop.ts";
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
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      features: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });

  await expect(caller.buddy.chat({ text: "Rename my two bars." })).resolves.toStrictEqual({ reply: "I can open a workspace for that." });
  const record = await caller.buddy.chatTranscript();
  expect(record.map((entry) => entry.kind)).toStrictEqual(["user", "assistant", "tool", "assistant"]);
  const tool = present(record.find((entry) => entry.kind === "tool"));
  expect([tool.name, tool.isError, JSON.parse(tool.result)]).toStrictEqual(["bash", true, { error: "unknown tool: bash" }]);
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
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window }, tools: { parallel: false } },
      features: { detectServer: false },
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
