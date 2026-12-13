// A Gemini turn whose reply headers put a rate-limit axis at or past the warning line raises the same `rate_limit`
// canary every hosted wire raises, beside the snapshot the result already carries. A Gemini embed refused by a rate limit
// resets when its `retry-after` says, read on the root's clock as a plain fetch's reset is.
// @subject packages/inference/src/backends/google/chat.ts
// @subject packages/inference/src/backends/http/turn-finish.ts
// @subject packages/inference/src/backends/http/error-classify.ts
import type { ChatResult } from "@orb/inference";
import { textPart } from "@orb/inference";
import { MS_PER_SECOND } from "@orb/kit/time";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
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
  expect(calm.events).not.toContainEqual(expect.objectContaining({ kind: "rate_limit" }));
});

const RETRY_AFTER_SECONDS = 30;

test("a Gemini embed refused by a rate limit resets when its retry-after says, on the root's clock", async () => {
  const clock = createFrozenClock();
  const providerFetch: typeof fetch = () =>
    Promise.resolve(
      Response.json(
        { error: { code: 429, message: "Resource exhausted", status: "RESOURCE_EXHAUSTED" } },
        { status: 429, headers: { "retry-after": String(RETRY_AFTER_SECONDS) } },
      ),
    );
  await using root = await createRuntimeRoot({ providerFetch, clock });
  const connection = await wireConnection(root, {
    task: "embed",
    providerId: "google",
    model: "gemini-embedding-001",
    capability: { kind: "embedding", embedding: { dims: 3, maxInputTokens: 2048, mrl: true, input: ["text"], output: ["vector"], instructionAware: false } },
  });
  const { error } = await settledProviderError(() => root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "a lake" }));
  expect(error).toMatchObject({ kind: "rate_limit", apiErrorStatus: 429, resetsAt: clock.now() + RETRY_AFTER_SECONDS * MS_PER_SECOND });
});
