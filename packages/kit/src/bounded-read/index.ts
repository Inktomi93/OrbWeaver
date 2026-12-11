// The one bounded drain of a byte stream. Every reader that takes a fetch reply's body whole goes through it: the HTTP
// door's capped text reader (`packages/inference/src/backends/http/capped-body.ts`) and the local-light worker's head-file
// download, whose import graph may reach no inference door (policy `local-light-worker-no-door`). `orb/no-unbounded-reply-read`
// refuses every other drain of a reply body in inference, so a bound cannot be forgotten at a new read site.
//
// The drain stops the moment the caller's running size reaches the limit and cancels the source rather than reading it
// out, so a hostile or broken server cannot make the process hold more than one chunk past the bound. What a chunk counts
// as (bytes, or decoded UTF-16 code units) is the caller's, through `take`.

// kit declares no DOM or node types, so the slice of the WHATWG stream API used here is declared as its own shape; a
// platform `ReadableStream<Uint8Array>` is one.
type ByteChunk = { readonly done: false; readonly value: Uint8Array } | { readonly done: true; readonly value?: Uint8Array | undefined };

interface ByteChunkReader {
  readonly read: () => Promise<ByteChunk>;
  readonly cancel: () => Promise<void>;
  readonly releaseLock: () => void;
}

/** A byte stream the drain can read: a platform `ReadableStream<Uint8Array>`. */
export interface ByteSource {
  readonly getReader: () => ByteChunkReader;
}

/** How a bounded drain ended. `whole` is a stream that reached its own end. A read that is not whole was cut at the limit
 *  when `tearDown` is null, or ended by the error in `tearDown` (an abort, a socket reset, a stream error), carried
 *  rather than thrown because callers want opposite things from it. */
export interface BoundedRead {
  readonly whole: boolean;
  readonly tearDown: { readonly error: unknown } | null;
}

/**
 * Drain `source` into `take` until it ends or `take` reports a running size of `limit` or more; past that the source is
 * cancelled, never read on. A caller that refuses an over-limit body rather than cutting it passes one past its bound and
 * refuses a read that is not whole and not torn.
 */
export async function readBounded(source: ByteSource, limit: number, take: (chunk: Uint8Array) => number): Promise<BoundedRead> {
  const reader = source.getReader();
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      if (take(chunk.value) >= limit) {
        await reader.cancel();
        return { whole: false, tearDown: null };
      }
    }
    return { whole: true, tearDown: null };
  } catch (error) {
    return { whole: false, tearDown: { error } };
  } finally {
    reader.releaseLock();
  }
}
