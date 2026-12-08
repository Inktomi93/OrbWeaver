// @subject packages/inference/src/backends/openai-compat/responses.ts
// The Responses wire has no field that says a tool result failed, so a history result that errored goes out as its text and
// the turn says so; a history whose results all succeeded raises nothing.
import { toolCallIdSchema } from "@orb/contracts/chat";
import { providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import { toolCallPart } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest, ResponsesReply } from "@orb/testkit/node/helpers";
import { openAiResponsesServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const REPLY: ResponsesReply = { kind: "text", text: "Noted." };
const CALL = toolCallIdSchema.parse("call_1");

function history(output: { readonly type: "text" | "error-text"; readonly value: string }): readonly ChatHistoryMessage[] {
  return [
    { role: "user", content: [{ type: "text", text: "Look it up." }] },
    { role: "assistant", content: [toolCallPart({ toolCallId: CALL, name: "look", arguments: "{}" })] },
    { role: "tool", content: [{ type: "tool-result", toolCallId: CALL, toolName: "look", output }] },
  ];
}

async function turnWith(output: { readonly type: "text" | "error-text"; readonly value: string }): Promise<{
  readonly body: RecordedRequest["body"];
  readonly codes: readonly string[];
}> {
  const recorded: RecordedRequest[] = [];
  using server = openAiResponsesServer(recorded, () => REPLY);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: providerIdSchema.parse("deepseek"),
    model: "deepseek-v4-pro",
    api: "responses",
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: history(output),
  });
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the responses turn reached no endpoint");
  }
  return { body: first.body, codes: turn.events.flatMap((event) => (event.kind === "warning" ? [event.code] : [])) };
}

test("a history tool result that errored goes out as its text on the Responses wire with the turn's warning, and one that did not raises none", async () => {
  const errored = await turnWith({ type: "error-text", value: "The lookup failed." });
  expect(JSON.stringify(errored.body["input"])).toContain("The lookup failed.");
  expect(errored.codes).toContain(WARNING_CODE.toolResultErrorDropped);

  const fine = await turnWith({ type: "text", value: "Found." });
  expect(JSON.stringify(fine.body["input"])).toContain("Found.");
  expect(fine.codes).not.toContain(WARNING_CODE.toolResultErrorDropped);
});
