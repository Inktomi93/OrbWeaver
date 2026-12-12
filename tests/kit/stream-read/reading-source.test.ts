// The shared reader's stream and iteration: a source whose own read fails keeps the transform's reading of that failure,
// and an iteration the consumer leaves early cancels the source it left unread.
import { itemsOf, readingSource } from "@orb/kit/stream-read";
import { expect, test } from "@orb/testkit/node";

class TornReply extends Error {}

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
