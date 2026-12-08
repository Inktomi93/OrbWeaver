// A replayed tool result names its tool from its own record, so a result whose call is outside the history still
// reaches Gemini under the tool's real name: Gemini's `functionResponse` refuses an empty one.
// @subject packages/inference/src/backends/language-model/prompt.ts
import { toolCallIdSchema } from "@orb/contracts/chat";
import type { ChatHistoryMessage } from "@orb/inference";
import { textPart, toolResultRow } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const TOOL_NAME = "check_condition";
const REPLY_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Done." }] }, finishReason: "STOP" }] };
const bodySchema = z.object({ contents: z.array(z.object({ parts: z.array(z.unknown()) })) });

test("a tool result whose call is outside the history reaches Gemini under its own tool name", async () => {
  const bodies: z.infer<typeof bodySchema>[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ models: [] });
      }
      bodies.push(bodySchema.parse(await request.json()));
      return new Response(`data: ${JSON.stringify(REPLY_FRAME)}\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "google", model: "gemini-3.8-flash", capability: generationCapability() });
  const history: ChatHistoryMessage[] = [
    { role: "user", content: [textPart("Is it raining?")] },
    toolResultRow({ toolCallId: toolCallIdSchema.parse("call-outside"), name: TOOL_NAME, result: "dry", isError: false }),
    { role: "user", content: [textPart("And now?")] },
  ];
  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history,
  });
  const responses = (bodies[0]?.contents ?? []).flatMap((content) =>
    content.parts.flatMap((part) => (isPlainObject(part) && isPlainObject(part["functionResponse"]) ? [part["functionResponse"]["name"]] : [])),
  );
  expect(responses).toEqual([TOOL_NAME]);
});
