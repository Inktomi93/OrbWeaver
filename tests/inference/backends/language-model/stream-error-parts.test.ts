// @subject packages/inference/src/backends/language-model/stream.ts
// What the fold does with the parts that are not prose. A plain JSON `error` part is the provider's own words after the
// stream began: its numeric status picks the kind the HTTP table would, a payload with none is a server fault, and a 401
// or 403 frame is a relayed upstream's refusal of a key that is not ours, so it fails the turn as `invalid` and judges no
// key. The payload itself is never the failure's cause. An SDK `Error` part is rethrown as it is, except the one sentinel
// that names a stream that ended with no finish.
// A provider-executed call and its final result are kept verbatim for the next turn while a progress result is skipped
// and a result that errored says so, and a drain the vendor refused keeps its raw finish word under the normalised one.
import { InvalidResponseDataError } from "@ai-sdk/provider";
import { ownText, ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { drainStream, filteredFinish } from "#inference/backends/language-model/stream.ts";
import { witnessBook } from "#inference/backends/wire/unmodelled-witness.ts";
import { NO_PROVIDER_SECRETS, scrubbedText } from "#inference/contract/sanitize.ts";
import type { ScrubbedText } from "#inference/contract/scrubbed.ts";

type StreamPart = Parameters<typeof drainStream>[0] extends ReadableStream<infer T> ? T : never;
type Callbacks = Parameters<typeof drainStream>[1];

const USAGE = {
  inputTokens: { total: 11, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 4, text: 4, reasoning: undefined },
} as const;
const FINISH = { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: USAGE } as const;

function drain(parts: readonly StreamPart[], callbacks: Partial<Callbacks> = {}): ReturnType<typeof drainStream> {
  const stream = new ReadableStream<StreamPart>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(part);
      }
      controller.close();
    },
  });
  return drainStream(stream, { label: ownText`fixture`, secrets: NO_PROVIDER_SECRETS, ...callbacks }, witnessBook());
}

async function failureOf(parts: readonly StreamPart[], callbacks: Partial<Callbacks> = {}): Promise<unknown> {
  try {
    await drain(parts, callbacks);
  } catch (error) {
    return error;
  }
  throw new Error("expected the drain to reject");
}

/** A frame's status reads as the kind the HTTP table gives it, except a key refusal, which is only invalid. */
const FRAME_STATUS_TABLE = [
  { status: 401, kind: "invalid", retryable: false },
  { status: 403, kind: "invalid", retryable: false },
  { status: 402, kind: "billing", retryable: false },
  { status: 429, kind: "rate_limit", retryable: true },
  { status: 400, kind: "invalid", retryable: false },
  { status: 503, kind: "server", retryable: true },
] as const;

test.for(FRAME_STATUS_TABLE)(
  "an error frame carrying status $status fails the turn as $kind, retry $retryable, with the status kept",
  async ({ status, kind, retryable }) => {
    const failure = await failureOf([{ type: "error", error: { status, message: "upstream words" } }]);
    expect(failure).toBeInstanceOf(ProviderError);
    expect(failure).toMatchObject({ kind, retryable, apiErrorStatus: status });
  },
);

test("an error frame with no usable status is a retryable server fault, carries the words the wire reads from it, and a stream that ended cleanly is the control", async () => {
  const words = "upstream is overloaded";
  const callbacks = {
    errorWords: (error: unknown): ScrubbedText | undefined =>
      typeof error === "object" && error !== null && "message" in error ? scrubbedText(String(error.message), NO_PROVIDER_SECRETS) : undefined,
  };
  const bare = await failureOf([{ type: "error", error: { message: words } }], callbacks);
  expect(bare).toMatchObject({ kind: "server", retryable: true, message: expect.stringContaining(words) });
  expect(bare instanceof ProviderError ? bare.apiErrorStatus : "not a provider error").toBeUndefined();
  // A status below the error range is not an HTTP failure: it is read as no status.
  const outOfRange = await failureOf([{ type: "error", error: { status: 200, message: words } }], callbacks);
  expect(outOfRange).toMatchObject({ kind: "server", retryable: true });

  const control = await drain([{ type: "text-start", id: "0" }, { type: "text-delta", id: "0", delta: "ok" }, { type: "text-end", id: "0" }, FINISH]);
  expect(control.reply).toBe("ok");
});

test("an error frame's payload is not kept as the failure's cause, so only the words the wire scrubbed leave the drain", async () => {
  const payload = { status: 503, message: "upstream echoed sk-live-secret" };
  const failure = await failureOf([{ type: "error", error: payload }], { errorWords: () => ownText`upstream echoed █` });

  expect(failure).toMatchObject({ kind: "server", message: "fixture: the stream failed: upstream echoed █" });
  expect(failure instanceof ProviderError ? failure.cause : "not a provider error").toBeUndefined();
});

test("an SDK Error part is rethrown as it is, and the SDK's missing-finish sentinel is a retryable truncation caused by its scrubbed rebuild", async () => {
  const sdk = new Error("socket closed");
  expect(await failureOf([{ type: "error", error: sdk }])).toBe(sdk);

  const sentinel = new InvalidResponseDataError({ data: undefined, message: "Response stream ended without a finish reason." });
  const truncated = await failureOf([{ type: "error", error: sentinel }]);
  expect(truncated).toMatchObject({ kind: "truncated", retryable: true, cause: expect.objectContaining({ message: sentinel.message }) });
  expect(truncated instanceof ProviderError ? truncated.cause : "not a provider error").not.toBe(sentinel);
  // The same sentence on another class is not the sentinel, even when it carries the class's name.
  const lookalike = new Error("Response stream ended without a finish reason.");
  expect(await failureOf([{ type: "error", error: lookalike }])).toBe(lookalike);
  const renamed = Object.assign(new Error("Response stream ended without a finish reason."), { name: sentinel.name });
  expect(await failureOf([{ type: "error", error: renamed }])).toBe(renamed);
});

test("a provider-executed call and its final result are kept in order, a progress result is skipped, an errored result says so, and a call we run stays a call", async () => {
  const drained = await drain([
    { type: "tool-call", toolCallId: "srv_1", toolName: "web_search", input: '{"query":"orbs"}', providerExecuted: true },
    { type: "tool-result", toolCallId: "srv_1", toolName: "web_search", result: { partial: true }, preliminary: true },
    { type: "tool-result", toolCallId: "srv_1", toolName: "web_search", result: [{ url: "https://orbs.example" }] },
    { type: "tool-call", toolCallId: "srv_2", toolName: "code_execution", input: "{}", providerExecuted: true },
    { type: "tool-result", toolCallId: "srv_2", toolName: "code_execution", result: { error: "timeout" }, isError: true },
    { type: "tool-call", toolCallId: "call_3", toolName: "get_weather", input: '{"city":"Paris"}' },
    FINISH,
  ]);
  expect(drained.providerItems).toMatchObject([
    { type: "tool-call", toolCallId: "srv_1", toolName: "web_search", input: '{"query":"orbs"}' },
    { type: "tool-result", toolCallId: "srv_1", result: [{ url: "https://orbs.example" }], isError: false },
    { type: "tool-call", toolCallId: "srv_2", toolName: "code_execution" },
    { type: "tool-result", toolCallId: "srv_2", result: { error: "timeout" }, isError: true },
  ]);
  expect(drained.toolCalls.map((call) => call.toolCallId)).toEqual(["call_3"]);
});

test("a drain the vendor refused reads as a content-filter finish and keeps the vendor's own finish word and the reply it had", async () => {
  const refused = await drain([
    { type: "text-start", id: "0" },
    { type: "text-delta", id: "0", delta: "Part of an answer" },
    { type: "text-end", id: "0" },
    { type: "finish", finishReason: { unified: "stop", raw: "refusal" }, usage: USAGE },
  ]);
  expect(refused.finish).toEqual({ unified: "stop", raw: "refusal" });
  const filtered = filteredFinish(refused);
  expect(filtered.finish).toEqual({ unified: "content-filter", raw: "refusal" });
  expect(filtered.reply).toBe("Part of an answer");
});

// A fold that throws leaves the source open unless the drain cancels it, and the turn's abort is the only other guard.
test("a fold that throws cancels the parts stream it was draining", async () => {
  let cancelled = false;
  const stream = new ReadableStream<StreamPart>({
    start(controller) {
      controller.enqueue({ type: "error", error: { message: "upstream overloaded" } });
    },
    cancel() {
      cancelled = true;
    },
  });
  await expect(drainStream(stream, { label: ownText`fixture`, secrets: NO_PROVIDER_SECRETS }, witnessBook())).rejects.toBeInstanceOf(ProviderError);
  expect(cancelled).toBe(true);
});
