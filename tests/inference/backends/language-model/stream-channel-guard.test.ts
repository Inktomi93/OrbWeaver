// @subject packages/inference/src/backends/language-model/stream.ts
// The V4 fold refuses a stream that opened a channel it recognises and never closed it. Every installed wire
// pairs `text-start` with `text-end` and `reasoning-start` with `reasoning-end` before its finish part (each
// SDK's flush arm closes whatever is still open — `@ai-sdk/openai-compatible@3.0.100`,
// `@ai-sdk/openai@4.0.130`, `@ai-sdk/anthropic@4.0.115`, `@ai-sdk/google@4.0.133`), so a start with no end is a
// provider contract violation: the same
// rule the tool-input triple guard applies to a call. The turn must fail as `truncated` — the kind that
// retries and records a cut — instead of committing the prose around a block that never finished.

import { ownText, ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { drainStream } from "#inference/backends/language-model/stream.ts";
import { witnessBook } from "#inference/backends/wire/unmodelled-witness.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";

type StreamPart = Parameters<typeof drainStream>[0] extends ReadableStream<infer T> ? T : never;

const USAGE = {
  inputTokens: { total: 11, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 4, text: 4, reasoning: undefined },
} as const;

const FINISH = { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: USAGE } as const;

/** The error a drain rejects with, narrowed to the typed kind the caller reads. */
async function drainFailure(parts: readonly StreamPart[]): Promise<ProviderError> {
  try {
    await drain(parts);
  } catch (error) {
    if (error instanceof ProviderError) {
      return error;
    }
    throw new Error(`expected a ProviderError, got ${String(error)}`, { cause: error });
  }
  throw new Error("expected the drain to reject");
}

function drain(parts: readonly StreamPart[]): ReturnType<typeof drainStream> {
  const stream = new ReadableStream<StreamPart>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(part);
      }
      controller.close();
    },
  });
  return drainStream(stream, { label: ownText`fixture`, secrets: NO_PROVIDER_SECRETS }, witnessBook());
}

test("a text block the stream opened and never closed fails the turn naming the block", async () => {
  const failure = await drainFailure([{ type: "text-start", id: "0" }, { type: "text-delta", id: "0", delta: "half a " }, FINISH]);
  expect(failure.kind).toBe("truncated");
  expect(failure.retryable).toBe(true);
  expect(failure.message).toMatch(/opened the text block "0" but never sent its text-end part/u);
});

test("a reasoning block the stream opened and never closed fails the turn the same way", async () => {
  const failure = await drainFailure([{ type: "reasoning-start", id: "rs-1" }, { type: "reasoning-delta", id: "rs-1", delta: "half a " }, FINISH]);
  expect(failure.kind).toBe("truncated");
  expect(failure.message).toMatch(/opened the reasoning block "rs-1" but never sent its reasoning-end part/u);
});

// A delta is itself a promise of a block — the same way a tool-input delta promises a call — so a wire that
// sends deltas with no `*-start` and no terminal is still a cut block, not an anonymous string.
test("deltas with no start still open the channel and need its terminal", async () => {
  const failure = await drainFailure([{ type: "text-delta", id: "unstarted", delta: "half a " }, FINISH]);
  expect(failure.kind).toBe("truncated");
  expect(failure.message).toMatch(/opened the text block "unstarted" but never sent its text-end part/u);
});

// Positive control: the paired terminals are what let a complete turn through, prose and reasoning both.
test("the same blocks with their paired terminals resolve the turn", async () => {
  const drained = await drain([
    { type: "reasoning-start", id: "rs-1" },
    { type: "reasoning-delta", id: "rs-1", delta: "Thinking." },
    { type: "reasoning-end", id: "rs-1" },
    { type: "text-start", id: "0" },
    { type: "text-delta", id: "0", delta: "Answer." },
    { type: "text-end", id: "0" },
    FINISH,
  ]);
  expect(drained.reply).toBe("Answer.");
  expect(drained.reasoning).toBe("Thinking.");
});
