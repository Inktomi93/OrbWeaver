// The one home of a raw stream reader: every read of a platform `ReadableStream` that is not a plain `for await` goes
// through this module, which cancels the source on every exit that leaves it unread. A reader released on a failing exit
// leaves the body uncancelled, so the request it reads stays open where Stop cannot reach it.
// `orb/no-unbounded-reply-read` refuses a raw reader, and a re-declared reader shape in kit, anywhere else.
//
// kit declares no DOM or node types, so the slice of the WHATWG stream API used here is declared once, here; a platform
// `ReadableStream<T>` is an `ItemSource<T>`, and a `ReadingSource<T>` is an underlying source the caller hands to its own
// world's `new ReadableStream`. Iteration is a reader loop rather than `for await`, because Safari does not iterate a
// `ReadableStream`.
//
// The bounded drain stops the moment the caller's running size reaches the limit and cancels the source rather than
// reading it out, so a hostile or broken server cannot make the process hold more than one chunk past the bound. What a
// chunk counts as (bytes, or decoded UTF-16 code units) is the caller's, through `take`. Every reader that takes a fetch
// reply's body whole goes through it: the HTTP door's capped text reader
// (`packages/inference/src/backends/http/capped-body.ts`) and the local-light worker's head-file download, whose import
// graph may reach no inference door (policy `local-light-worker-no-door`).

type ReadResult<T> = { readonly done: false; readonly value: T } | { readonly done: true; readonly value?: T | undefined };

/** A platform stream reader, as far as kit reads one. */
export interface ItemReader<T> {
  readonly read: () => Promise<ReadResult<T>>;
  readonly cancel: (reason?: unknown) => Promise<void>;
  readonly releaseLock: () => void;
}

/** A stream kit can read: a platform `ReadableStream<T>`. The platform's `getReader` is overloaded with a byte reader, so
 *  inference from a platform stream reads `T` as every typed array; a caller over one names `T` itself. */
export interface ItemSource<T> {
  readonly getReader: () => ItemReader<T>;
}

/** The controller a platform `ReadableStream` hands its underlying source. */
export interface ItemController<T> {
  readonly enqueue: (item: T) => void;
  readonly close: () => void;
}

/** An underlying source for a platform `ReadableStream`: `new ReadableStream(readingSource(...))`. */
export interface ReadingSource<T> {
  readonly pull: (controller: ItemController<T>) => Promise<void>;
  readonly cancel: (reason?: unknown) => Promise<void>;
}

// One reader's items, with the reader left to the caller: `failed` turns true when the source's own read fails, since an
// errored source needs no cancel and its cancel would only reject with that same failure.
function readerItems<T>(reader: ItemReader<T>): { readonly items: AsyncGenerator<T>; readonly failed: () => boolean } {
  let failed = false;
  const sourceFailure = (error: unknown): never => {
    failed = true;
    throw error;
  };
  async function* items(): AsyncGenerator<T> {
    for (;;) {
      const next = await reader.read().catch(sourceFailure);
      if (next.done) {
        return;
      }
      yield next.value;
    }
  }
  return { items: items(), failed: () => failed };
}

/**
 * `source`'s items, read lazily. The source is cancelled on every exit that leaves it unread: the consumer's `break`,
 * `return` or throw. A pull-driven consumer only: a consumer that must cancel while a read is pending uses
 * {@link readingSource}, since a generator's `return()` waits behind its pending `next()`.
 */
export async function* itemsOf<T>(source: ItemSource<T>): AsyncGenerator<T> {
  const reader = source.getReader();
  const { items, failed } = readerItems(reader);
  let ended = false;
  try {
    for await (const item of items) {
      yield item;
    }
    ended = true;
  } finally {
    // The lock goes back only once the reader is settled, so a caller may still cancel the stream or read its state.
    try {
      if (!(ended || failed())) {
        await reader.cancel();
      }
    } finally {
      reader.releaseLock();
    }
  }
}

/**
 * The underlying source of a stream `transform` yields over `source`'s items, read lazily. It holds the source's reader
 * so a consumer's cancel settles a pending read at once. The source is cancelled when the transform finishes (an early
 * return leaves no unread body open), when a pull throws while the source is healthy, and when the consumer cancels.
 */
export function readingSource<I, O>(source: ItemSource<I>, transform: (items: AsyncIterable<I>) => AsyncIterable<O>): ReadingSource<O> {
  const reader = source.getReader();
  const { items, failed } = readerItems(reader);
  const output = transform(items)[Symbol.asyncIterator]();
  let cancelled = false;
  return {
    async pull(controller): Promise<void> {
      let next: IteratorResult<O>;
      try {
        next = await output.next();
      } catch (error) {
        // A source that failed its own read is already errored, so its cancel would only reject with that failure and
        // replace the transform's reading of it; a healthy source is cancelled, and a cancel that fails is a real fault.
        if (!failed()) {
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
      // The transform's own cleanup (its `finally`) runs too. Between pulls it closes at once; behind a pending pull it
      // closes once that pull settles, which the cancel above has just made happen.
      await output.return?.(undefined);
    },
  };
}

/** How a bounded drain ended. `whole` is a stream that reached its own end. A read that is not whole was cut at the limit
 *  when `tearDown` is null, or ended by the error in `tearDown` (an abort, a socket reset, a stream error, a `take` that
 *  threw), carried rather than thrown because callers want opposite things from it. */
export interface BoundedRead {
  readonly whole: boolean;
  readonly tearDown: { readonly error: unknown } | null;
}

/**
 * Drain `source` into `take` until it ends or `take` reports a running size of `limit` or more; past that the source is
 * cancelled, never read on. A caller that refuses an over-limit body rather than cutting it passes one past its bound and
 * refuses a read that is not whole and not torn.
 */
export async function readBounded(source: ItemSource<Uint8Array>, limit: number, take: (chunk: Uint8Array) => number): Promise<BoundedRead> {
  try {
    for await (const chunk of itemsOf(source)) {
      if (take(chunk) >= limit) {
        return { whole: false, tearDown: null };
      }
    }
    return { whole: true, tearDown: null };
  } catch (error) {
    return { whole: false, tearDown: { error } };
  }
}
