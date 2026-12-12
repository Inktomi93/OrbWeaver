// @subject packages/inference/src/backends/language-model/stream.ts
// The V4 fold drops a tool-input triple by contract — the terminal `tool-call` part is mandatory — so a stream
// that sends the deltas and no call must fail loudly instead of committing a prose-only turn. The KIND is the
// contract the caller acts on, not just the message: a stream cut inside a tool call (with no `length` finish to
// explain it) is `truncated`, so the loop
// retries it and records the cut, where `server` blamed the provider and ended the build `provider-failed`.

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

const FINISH = { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage: USAGE } as const;

// A real tool call arrives as a triple of argument deltas followed by the terminal `tool-call` part.
const TOOL_INPUT_TRIPLE = [
  { type: "tool-input-start", id: "call-1", toolName: "lookup" },
  { type: "tool-input-delta", id: "call-1", delta: '{"q":"x"}' },
  { type: "tool-input-end", id: "call-1" },
] as const;

const TERMINAL_CALL = { type: "tool-call", toolCallId: "call-1", toolName: "lookup", input: '{"q":"x"}' } as const;

/** The error a drain rejects with, narrowed to the typed kind the caller reads. A non-ProviderError is a premise failure. */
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

test("a tool-input triple with no terminal tool-call fails loudly", async () => {
  const failure = await drainFailure([...TOOL_INPUT_TRIPLE, FINISH]);
  expect(failure.kind).toBe("truncated");
  expect(failure.retryable).toBe(true);
  expect(failure.message).toMatch(/sent tool-input deltas for "lookup" \(tool-call id "call-1"\) but no terminal tool-call part/u);
});

// The output cap, not the stream, is why such a call has no end: the drain keeps what came before and names the cut.
test("a triple the output cap cut resolves with no call and hands the cut call to the caller", async () => {
  const drained = await drain([...TOOL_INPUT_TRIPLE.slice(0, 2), { ...FINISH, finishReason: { unified: "length", raw: "max_tokens" } }]);
  expect(drained.toolCalls).toEqual([]);
  expect(drained.cutToolCalls).toEqual([{ id: "call-1", name: "lookup" }]);
});

test("the same triple with its terminal tool-call resolves to the call", async () => {
  const drained = await drain([...TOOL_INPUT_TRIPLE, TERMINAL_CALL, FINISH]);
  expect(drained.toolCalls.map((call) => call.name)).toEqual(["lookup"]);
});

test("argument deltas for an id the stream never opened fail loudly too", async () => {
  const failure = await drainFailure([{ type: "tool-input-delta", id: "call-2", delta: "{}" }, FINISH]);
  expect(failure.kind).toBe("truncated");
  expect(failure.message).toMatch(/sent tool-input deltas for tool-call id "call-2" but no terminal tool-call part/u);
});

// Two calls to the SAME tool are two ids. A name-keyed check would accept the second triple's deltas on the
// strength of the first call, and the truncated call would vanish without a trace.
test("a second call to an already-completed tool name still needs its own terminal call", async () => {
  const failure = await drainFailure([
    ...TOOL_INPUT_TRIPLE,
    TERMINAL_CALL,
    { type: "tool-input-start", id: "call-2", toolName: "lookup" },
    { type: "tool-input-delta", id: "call-2", delta: '{"q":"y"}' },
    FINISH,
  ]);
  expect(failure.kind).toBe("truncated");
  expect(failure.message).toMatch(/sent tool-input deltas for "lookup" \(tool-call id "call-2"\) but no terminal tool-call part/u);
});
