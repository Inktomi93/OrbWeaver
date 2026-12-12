// The one shared reader of a stream a server-side transform re-spells: every exit of the stream it builds cancels the
// source. `orb/no-unbounded-reply-read` refuses a raw reader anywhere else in inference and server code but the egress door.
//
// It holds the source's reader rather than iterating with `for await` for one reason: a consumer's cancel must reach the
// source while a read is still pending. A generator's `return()` queues behind its pending `next()`, so a stream built
// over iteration alone could not stop a body that has gone quiet; `reader.cancel` settles the pending read at once.

/**
 * The stream `transform` yields over `source`'s items, read lazily. The source is cancelled when the transform finishes
 * (an early return leaves no unread body open), when a pull throws while the source is healthy, and when the consumer cancels, pending read or not.
 */
export function readableFrom<I, O>(source: ReadableStream<I>, transform: (items: AsyncIterable<I>) => AsyncIterable<O>): ReadableStream<O> {
  const reader = source.getReader();
  let cancelled = false;
  let sourceFailed = false;
  const sourceFailure = (error: unknown): never => {
    sourceFailed = true;
    throw error;
  };
  async function* items(): AsyncGenerator<I> {
    for (;;) {
      const next = await reader.read().catch(sourceFailure);
      if (next.done) {
        return;
      }
      yield next.value;
    }
  }
  const output = transform(items())[Symbol.asyncIterator]();
  return new ReadableStream<O>({
    async pull(controller): Promise<void> {
      let next: IteratorResult<O>;
      try {
        next = await output.next();
      } catch (error) {
        // A source that failed its own read is already errored, so its cancel would only reject with that failure and
        // replace the transform's reading of it; a healthy source is cancelled, and a cancel that fails is a real fault.
        if (!sourceFailed) {
          await reader.cancel(error);
        }
        throw error;
      }
      // A consumer that cancelled while this pull waited owns the stream's end; the controller refuses a late write.
      if (cancelled) {
        return;
      }
      if (next.done === true) {
        await reader.cancel();
        controller.close();
        return;
      }
      controller.enqueue(next.value);
    },
    async cancel(reason): Promise<void> {
      cancelled = true;
      await reader.cancel(reason);
    },
  });
}
