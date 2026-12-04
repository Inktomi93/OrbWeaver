// @subject packages/inference/src/backends/google/frames.ts
// The Google GenerateContent stream's part vocabulary is an allowlist checked at the raw seam. The installed
// SDK's part cascade (`@ai-sdk/google@4.0.102`, `doStream`) ends without an `else`: a candidate part carrying
// none of the keys it models is stripped by the chunk schema and skipped by the transform, so a vendor that
// starts streaming a new content kind would lose it in silence — a turn whose reply simply omits that part.
// The seam refuses by name instead, and the route's label says which wire refused.
import type { ChatHistoryMessage } from "@orb/inference";
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };

/** A scripted Google service: the catalog read is empty, the streaming call replays `frames` as SSE. */
function service(frames: readonly unknown[]): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Promise.resolve(Response.json({ models: [] }));
    }
    const body = frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("");
    return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
  };
}

/** The turn a Google connection produces against a scripted stream. */
async function send(frames: readonly unknown[]): Promise<{ readonly reply: string; readonly rejection: ProviderError | undefined }> {
  await using root = await createRuntimeRoot({ providerFetch: service(frames) });
  const connection = await wireConnection(root, { task: "chat", providerId: "google", model: "gemini-3-flash", capability: generationCapability() });
  try {
    const turn = await root.app.runtime.executor.runChatTurn({
      signal: new AbortController().signal,
      api: "google-generative-ai",
      connection,
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [USER_LINE],
    });
    return { reply: turn.reply, rejection: undefined };
  } catch (error) {
    if (error instanceof ProviderError) {
      return { reply: "", rejection: error };
    }
    throw new Error(`the turn rejected with a non-provider failure: ${String(error)}`, { cause: error });
  }
}

function rejected(rejection: ProviderError | undefined, label: string): ProviderError {
  if (rejection === undefined) {
    throw new Error(`${label}: expected the turn to be refused, but it resolved`);
  }
  return rejection;
}

const TEXT_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Half." }] } }] };
const FINISH_FRAME = {
  candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3, totalTokenCount: 12 },
};

test("a candidate part carrying none of the modelled keys is a named refusal naming the route", async () => {
  const { rejection } = await send([
    TEXT_FRAME,
    { candidates: [{ content: { role: "model", parts: [{ futureContentKind: { payload: "x" } }] } }] },
    FINISH_FRAME,
  ]);
  const failure = rejected(rejection, "unmodelled part");
  expect(failure.kind).toBe("invalid");
  expect(failure.retryable).toBe(false);
  expect(failure.message).toMatch(/google chat \(gemini-3-flash\): the Google stream sent a content part carrying none of the modelled keys/u);
  expect(failure.message).toContain("futureContentKind");
});

// Positive control: the same scripted service and the same harness on a tape of modelled parts folds the
// turn, so the refusal above is the unknown part kind and not the harness failing on every stream.
test("the same service with modelled parts folds the turn", async () => {
  const { reply, rejection } = await send([TEXT_FRAME, FINISH_FRAME]);
  expect(rejection).toBeUndefined();
  expect(reply).toBe("Half.");
});
