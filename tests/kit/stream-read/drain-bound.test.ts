// The one bounded drain stops at the caller's limit and cancels the source rather than reading it out, reports a stream
// that reached its own end as whole, and carries a tear-down instead of throwing it, cancelling a source it left unread.
import { readBounded } from "@orb/kit/stream-read";
import { expect, test } from "@orb/testkit/node";

const CHUNK = new Uint8Array(4);

// A source of `chunks` chunks that counts what it was asked for and whether it was cancelled.
function countedSource(
  chunks: number,
  tear?: Error,
): { readonly stream: ReadableStream<Uint8Array>; readonly pulled: () => number; readonly cancelled: () => boolean } {
  let pulled = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller): void {
        pulled += 1;
        if (pulled > chunks) {
          if (tear === undefined) {
            controller.close();
          } else {
            controller.error(tear);
          }
          return;
        }
        controller.enqueue(CHUNK);
      },
      cancel(): void {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, pulled: () => pulled, cancelled: () => cancelled };
}

const byteCounter = (): ((chunk: Uint8Array) => number) => {
  let size = 0;
  return (chunk) => {
    size += chunk.byteLength;
    return size;
  };
};

test("a stream under the limit is read to its end and is whole", async () => {
  const source = countedSource(3);
  expect(await readBounded(source.stream, 100, byteCounter())).toStrictEqual({ whole: true, tearDown: null });
  expect(source.cancelled()).toBe(false);
});

test("a stream that reaches the limit is cancelled at that chunk, never read on", async () => {
  const source = countedSource(1000);
  expect(await readBounded(source.stream, 3 * CHUNK.byteLength, byteCounter())).toStrictEqual({ whole: false, tearDown: null });
  expect(source.cancelled()).toBe(true);
  expect(source.pulled()).toBe(3);
});

test("a take that throws cancels the stream it was draining and is carried as the tear-down", async () => {
  const source = countedSource(1000);
  const refused = new Error("chunk refused");
  const take = (): number => {
    throw refused;
  };
  expect(await readBounded(source.stream, 100, take)).toStrictEqual({ whole: false, tearDown: { error: refused } });
  expect(source.cancelled()).toBe(true);
  expect(source.pulled()).toBe(1);
});

test("a stream torn mid-read is carried as its tear-down, not thrown", async () => {
  const tear = new Error("socket reset");
  const source = countedSource(2, tear);
  expect(await readBounded(source.stream, 100, byteCounter())).toStrictEqual({ whole: false, tearDown: { error: tear } });
});
