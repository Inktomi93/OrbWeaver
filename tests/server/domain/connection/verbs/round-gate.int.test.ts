// @subject packages/inference/src/backends/agent-sdk/runner.ts
// @subject packages/inference/src/contract/chat.ts
// The offer's round gate (`afterRound`): a backend that owns the tool loop asks it after every round and ends the turn
// on a reason, keeping the reply and usage; an array wire hands its calls back to the caller's loop and never asks.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { ChatHistoryMessage, ChatToolDefinition, ToolCallInput } from "@orb/inference";
import { textPart, toChatRequest } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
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
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { createSdkProcessSpawner, ownedTempDir } from "@orb/testkit/node/helpers";
import { z } from "zod";
import type { SdkRoundsScript } from "./sdk-rounds-child.ts";
import { SDK_ROUNDS_STOPPED } from "./sdk-rounds-child.ts";
import { MODEL, resolvedForChat, savedConnection } from "./sdk-wire.fixtures.ts";

const PROBE: ChatToolDefinition = {
  type: "function",
  name: "probe",
  description: "Record the probe.",
  inputSchema: present(toolInputOf({ type: "object", properties: { label: { type: "string" } }, required: ["label"], additionalProperties: false })),
  inputShape: { label: z.string() },
};
const HISTORY: readonly ChatHistoryMessage[] = [{ role: "user", content: [textPart("probe away")] }];

// The caller's side of the gate: each ask recorded, answered from the script in order.
function scriptedGate(answers: readonly (string | null)[]): { readonly asked: () => number; readonly afterRound: () => Promise<string | null> } {
  let asked = 0;
  return {
    asked: (): number => asked,
    afterRound: (): Promise<string | null> => {
      asked += 1;
      return Promise.resolve(answers[asked - 1] ?? null);
    },
  };
}

test("the SDK's own loop asks the gate after every round and ends the turn on its reason, with the reply and usage", { tags: ["slow"] }, async () => {
  await using construction = new AsyncDisposableStack();
  const stopReasonFile = join(await ownedTempDir(construction, "orb-round-gate-"), "stop-reason");
  const script: SdkRoundsScript = {
    rounds: [1, 2, 3].map((round) => [{ name: PROBE.name, args: { label: `round ${String(round)}` } }]),
    stopReasonFile,
    usage: { input: 120, output: 7 },
  };
  const root = construction.use(
    await createServerHarness({
      logLevel: "error",
      secretBoxKey: SECRET_BOX_TEST_KEY,
      sdkSpawn: createSdkProcessSpawner(new URL("./sdk-rounds-child.ts", import.meta.url), [JSON.stringify(script), MODEL]),
    }),
  );
  const connection = await savedConnection(root);
  const reason = "the caller ends the turn here";
  const gate = scriptedGate([null, reason]);
  const calls: ToolCallInput[] = [];
  const result = await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      signal: new AbortController().signal,
      connection,
      params: {},
      systemPrompt: { static: "", dynamic: "" },
      history: HISTORY,
      tools: {
        offer: {
          definitions: [PROBE],
          execute: (call) => {
            calls.push(call);
            return Promise.resolve({ text: "probed", isError: false });
          },
          turnLimit: script.rounds.length,
          afterRound: gate.afterRound,
        },
      },
    }),
  );

  expect(calls.map((call) => JSON.parse(call.arguments))).toStrictEqual([{ label: "round 1" }, { label: "round 2" }]);
  expect(gate.asked()).toBe(2);
  // The runtime shows a hook's reason to no output: the reply is the runtime's own, and the caller keeps its reason. The
  // reason still reached the runtime's hook answer, which is where the turn's end comes from.
  expect(result.reply).toBe(`${SDK_ROUNDS_STOPPED}2`);
  expect(await readFile(stopReasonFile, "utf8")).toBe(reason);
  expect([result.usage.tokensIn, result.usage.tokensOut]).toStrictEqual([script.usage.input, script.usage.output]);
});

// A custom-openai connection at the corpus endpoint, resolved for chat as a turn resolves it.
async function arrayConnection(root: ServerTestHarness): Promise<Awaited<ReturnType<typeof savedConnection>>> {
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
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
  return await resolvedForChat(root, principal, row.id);
}

test("an array wire hands its calls back to the caller's loop and never asks the gate", async () => {
  using replies = finiteReplies("array gate", [
    { text: "", toolCalls: [{ name: PROBE.name, argumentsJson: JSON.stringify({ label: "array" }) }], usage: { promptTokens: 40, completionTokens: 8 } },
  ]);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  await using root = await createServerHarness({ providerFetch: provider.execute });
  const connection = await arrayConnection(root);
  const gate = scriptedGate([]);
  let executed = 0;
  const result = await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      signal: new AbortController().signal,
      connection,
      params: {},
      systemPrompt: { static: "", dynamic: "" },
      history: HISTORY,
      tools: {
        offer: {
          definitions: [PROBE],
          execute: () => {
            executed += 1;
            return Promise.resolve({ text: "probed", isError: false });
          },
          turnLimit: 3,
          afterRound: gate.afterRound,
        },
      },
    }),
  );

  // Positive control: the call came back for the caller to run.
  expect(result.toolCalls?.map((call) => [call.name, JSON.parse(call.arguments)])).toStrictEqual([[PROBE.name, { label: "array" }]]);
  expect([executed, gate.asked()]).toStrictEqual([0, 0]);
});
