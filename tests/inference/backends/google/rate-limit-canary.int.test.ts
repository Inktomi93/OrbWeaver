// A Gemini turn whose reply headers put a rate-limit axis at or past the warning line raises the same `rate_limit`
// canary every hosted wire raises, beside the snapshot the result already carries.
// @subject packages/inference/src/backends/google/chat.ts
// @subject packages/inference/src/backends/http/turn-finish.ts
import type { ChatResult } from "@orb/inference";
import { textPart } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const FRAME = {
  candidates: [{ content: { role: "model", parts: [{ text: "Hi." }] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 7 },
};

/** Google's stream host answering one finished reply with `remaining` of 100 requests left. */
function limitedHost(remaining: number): typeof fetch {
  return (input, init) =>
    Promise.resolve(
      new Request(input, init).method === "GET"
        ? Response.json({ models: [] })
        : new Response(`data: ${JSON.stringify(FRAME)}\n\n`, {
            headers: {
              "content-type": "text/event-stream",
              "x-ratelimit-limit-requests": "100",
              "x-ratelimit-remaining-requests": String(remaining),
              "x-ratelimit-reset-requests": "6s",
            },
          }),
    );
}

async function turnWithRemaining(remaining: number): Promise<ChatResult> {
  await using root = await createRuntimeRoot({ providerFetch: limitedHost(remaining) });
  const connection = await wireConnection(root, { task: "chat", providerId: "google", model: "gemini-3.5-flash-lite" });
  return await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "Say hi.", dynamic: "" },
    history: [{ role: "user", content: [textPart("Hello.")] }],
  });
}

test("a Gemini turn at 95% of a rate-limit axis raises the canary, and one at 10% raises none", async () => {
  const warned = await turnWithRemaining(5);
  // The snapshot is read either way; the canary is what a wire adds on top of it.
  expect(warned.rateLimit).toMatchObject({ status: "allowed_warning", rateLimitType: "requests" });
  expect(warned.events).toContainEqual(expect.objectContaining({ kind: "rate_limit", status: "allowed_warning", rateLimitType: "requests" }));
  const calm = await turnWithRemaining(90);
  expect(calm.rateLimit).toMatchObject({ status: "allowed" });
  expect(calm.events.filter((event) => event.kind === "rate_limit")).toEqual([]);
});
