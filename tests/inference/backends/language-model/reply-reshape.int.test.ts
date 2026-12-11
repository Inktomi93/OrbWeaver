// @subject packages/inference/src/backends/openai-compat/response-map.ts
// What the connection's own reading rules do to a reply before the SDK parses it: a response map's dot paths pick the
// text, the finish word and the token counts out of a vendor's own chunk shape, a row's reasoning keys rename the
// reasoning field a server spells its own way.
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const EVENT_STREAM = { "content-type": "text/event-stream" };

const sse = (...chunks: readonly unknown[]): string => `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`;

interface Reply {
  readonly headers: Record<string, string>;
  readonly body: string;
}

/** One chat turn on a row against one scripted reply, with the connection's transport and row stated by the case. */
async function turnOn(
  row: { readonly responseMap?: Record<string, string>; readonly reasoningKeys?: string[] },
  ...replyPlan: readonly [Reply, ...Reply[]]
): Promise<Awaited<ReturnType<Awaited<ReturnType<typeof createRuntimeRoot>>["app"]["runtime"]["executor"]["runChatTurn"]>>> {
  using replies = finiteReplies("reshaped reply", replyPlan);
  await using root = await createRuntimeRoot({
    providerFetch: () => {
      const reply = replies.take();
      return Promise.resolve(new Response(reply.body, { status: 200, headers: reply.headers }));
    },
  });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "local-model",
    baseUrl: "http://box.local:8000/v1",
    capability: generationCapability(),
    ...(row.responseMap === undefined ? {} : { transport: { responseMap: row.responseMap } }),
    ...(row.reasoningKeys === undefined ? {} : { declaredFeatures: { reasoningKeys: row.reasoningKeys } }),
  });
  return await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
  });
}

test("a response map's dot paths read the text, the finish word and the token counts out of a vendor's own chunk shape", async () => {
  const turn = await turnOn(
    {
      responseMap: { contentPath: "result.text", finishReasonPath: "meta.stop", promptTokensPath: "tok.in", completionTokensPath: "tok.out" },
    },
    {
      headers: EVENT_STREAM,
      body: sse({ result: { text: "Hel" }, meta: {} }, { result: { text: "lo" }, meta: { stop: "stop" }, tok: { in: 7, out: 3 } }),
    },
  );

  expect(turn.reply).toBe("Hello");
  expect(turn.finishReason).toBe("stop");
  expect(turn.usage).toMatchObject({ tokensIn: 7, tokensOut: 3 });
});

test("a server that spells its reasoning field its own way has it read as the turn's reasoning when the row names that key, and not otherwise", async () => {
  const chunks = [
    { choices: [{ index: 0, delta: { thought: "Because." }, ["finish_reason"]: null }] },
    { choices: [{ index: 0, delta: { content: "Done." }, ["finish_reason"]: "stop" }] },
  ];
  const reasoned = await turnOn({ reasoningKeys: ["thought"] }, { headers: EVENT_STREAM, body: sse(...chunks) });
  expect(reasoned.reasoning).toBe("Because.");
  expect(reasoned.reply).toBe("Done.");

  // The same reply under a key the row does not list is not reasoning.
  const unlisted = await turnOn({}, { headers: EVENT_STREAM, body: sse(...chunks) });
  expect(unlisted.reasoning).toBe("");
  expect(unlisted.reply).toBe("Done.");
});
