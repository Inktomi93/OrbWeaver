// The CT invalidation probe's contract (4453): the key its readings sit under on `window`, and the shape of one reading.
// The browser side installs the probe (`@orb/testkit/browser`); a spec reads the array back from the page. It lives in
// the iso door because both worlds name the same key, and a second literal would drift.

export const INVALIDATION_PROBE_KEY = "__orbCtInvalidations";

/** One central-seam invalidation: one filter the seam handed the query client. */
export interface InvalidationReading {
  /** The filter's tRPC path, dotted (`buddy.transcript`), or `?` for a key that carries none. */
  readonly path: string;
}
