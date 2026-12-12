// A catalog read's dial: the fetch it reaches a server with, bound to the one cancel the read runs under. Readers take a
// dial, never a bare `fetch` or `AbortSignal`, so the cancel a warm hands its read is the only one that read can dial
// under (`Mirror.warm` mints the dial on the warm's own signal). The private signal makes the class nominal: a spread
// such as `{ ...dial, signal: other }` is not a dial.

/** The fetch a catalog read dials with, bound to the cancel it was minted on. */
export class CatalogDial {
  readonly #signal: AbortSignal;
  /** Every request carries the dial's cancel, joined with any narrower one the request states. */
  readonly fetch: typeof fetch;

  constructor(base: typeof fetch, signal: AbortSignal) {
    this.#signal = signal;
    this.fetch = (input, init): Promise<Response> => {
      const stated = init?.signal ?? undefined;
      return base(input, { ...init, signal: stated === undefined ? signal : AbortSignal.any([signal, stated]) });
    };
  }

  /** The cancel the dial was minted on. */
  get signal(): AbortSignal {
    return this.#signal;
  }

  /** The same dial under `narrower` as well, a deadline derived from {@link CatalogDial.signal}; the minted cancel still
   *  binds every request. */
  under(narrower: AbortSignal): CatalogDial {
    return new CatalogDial(this.fetch, narrower);
  }

  /** The same cancel, with `gate` layered on its fetch (a proxy that must report the model loaded before each request). */
  through(gate: (fetch: typeof globalThis.fetch) => typeof globalThis.fetch): CatalogDial {
    return new CatalogDial(gate(this.fetch), this.#signal);
  }
}
