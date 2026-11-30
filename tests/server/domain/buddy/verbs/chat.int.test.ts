// @subject packages/server/src/domain/buddy/verbs/chat.ts
// @subject packages/server/src/domain/tool-use/verbs/register-agent-tool.ts
// The buddy's chat area (D363, D364) through the composed root: a chat turn runs on the buddy role with the model
// scripted at its HTTP edge, and its tools resolve only through the chat area of the agent partition. A chat message
// can never reach a workspace tool: a `bash` call the model makes anyway answers "unknown tool" from the registry and
// touches no workspace.

import { spawn } from "node:child_process";
import { BUDDY_TASK } from "@orb/contracts/inference";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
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
import { buddyModel } from "../buddy-model.ts";

const USAGE = { promptTokens: 40, completionTokens: 8 };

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
  await caller.buddy.hatch({ connectionId: await buddyModel(caller) });
  await caller.buddy.setGrants({ actions: ["workspace-write", "build", "test-run"] });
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
