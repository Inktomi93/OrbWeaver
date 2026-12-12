// @subject packages/kit/src/stream-read/index.ts
// The shared reader's stream and iteration. Every exit that leaves the source unread cancels it: a transform that throws
// on a healthy source, a consumer's cancel while a read is pending or between pulls, and an iteration left early. A
// source whose own read fails keeps the transform's reading of that failure. The wire's reply transforms (Ollama's
// NDJSON, a response map's reshape) run on this source; through the chat door the server egress also cancels a body on
// the turn's abort, so the reader's own cancel is pinned here, at its door.
import { itemsOf, readingSource } from "@orb/kit/stream-read";
import { expect, test } from "@orb/testkit/node";

class TornReply extends Error {}

class RefusedLine extends Error {}

/** A source that sends one item, then holds every later read open; it records the reason it was cancelled with. */
function heldSource(): { readonly stream: ReadableStream<string>; readonly pending: Promise<void>; readonly cancelledWith: () => unknown } {
  const pending = Promise.withResolvers<void>();
  let pulls = 0;
  let reason: unknown = null;
  const stream = new ReadableStream<string>(
    {
      pull(controller): Promise<void> | undefined {
        pulls += 1;
        if (pulls === 1) {
          controller.enqueue("line");
          return undefined;
        }
        pending.resolve();
        return new Promise<void>(() => undefined);
      },
      cancel(cancelReason: unknown): void {
        reason = cancelReason;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, pending: pending.promise, cancelledWith: () => reason };
}

test("a transform that throws on a healthy source cancels the source with its error, and the consumer sees that error", async () => {
  const held = heldSource();
  const refused = new RefusedLine("the line was refused");
  const out = new ReadableStream<string>(
    readingSource<string, string>(held.stream, async function* (items): AsyncGenerator<string> {
      for await (const item of items) {
        yield item;
        throw refused;
      }
    }),
    { highWaterMark: 0 },
  );
  const reader = out.getReader();
  expect(await reader.read()).toStrictEqual({ done: false, value: "line" });
  await expect(reader.read()).rejects.toBe(refused);
  expect(held.cancelledWith()).toBe(refused);
});

test("a consumer's cancel while a read is pending cancels the source and settles the pending read", async () => {
  const held = heldSource();
  const out = new ReadableStream<string>(
    readingSource<string, string>(held.stream, (items) => items),
    { highWaterMark: 0 },
  );
  const reader = out.getReader();
  expect(await reader.read()).toStrictEqual({ done: false, value: "line" });
  const next = reader.read();
  await held.pending;
  const left = new Error("the consumer left");
  await reader.cancel(left);
  expect(held.cancelledWith()).toBe(left);
  expect(await next).toStrictEqual({ done: true, value: undefined });
});

test("a source whose own read fails ends the stream with the transform's reading of that failure", async () => {
  const reset = new Error("socket reset");
  const source = new ReadableStream<string>({
    pull(controller): void {
      controller.error(reset);
    },
  });
  const out = new ReadableStream<string>(
    readingSource<string, string>(source, async function* (items): AsyncGenerator<string> {
      try {
        for await (const item of items) {
          yield item;
        }
      } catch (error) {
        throw new TornReply("the reply was cut", { cause: error });
      }
    }),
  );
  const failure = await out
    .getReader()
    .read()
    .then(
      () => null,
      (error: unknown) => error,
    );
  expect(failure).toBeInstanceOf(TornReply);
  expect(failure).toMatchObject({ cause: reset });
});

test("a consumer's cancel between pulls closes the transform as well as the source", async () => {
  let cancelled = false;
  let closed = false;
  const source = new ReadableStream<string>(
    {
      pull(controller): void {
        controller.enqueue("line");
      },
      cancel(): void {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  const out = new ReadableStream<string>(
    readingSource<string, string>(source, async function* (items): AsyncGenerator<string> {
      try {
        yield* items;
      } finally {
        closed = true;
      }
    }),
    { highWaterMark: 0 },
  );
  const reader = out.getReader();
  expect(await reader.read()).toStrictEqual({ done: false, value: "line" });
  await reader.cancel("the consumer left");
  expect(cancelled).toBe(true);
  expect(closed).toBe(true);
});

test("an iteration left after its first item cancels the source and hands its lock back", async () => {
  let cancelled = false;
  const source = new ReadableStream<string>(
    {
      pull(controller): void {
        controller.enqueue("line");
      },
      cancel(): void {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  for await (const item of itemsOf<string>(source)) {
    expect(item).toBe("line");
    break;
  }
  expect(cancelled).toBe(true);
  expect(source.locked).toBe(false);
});
