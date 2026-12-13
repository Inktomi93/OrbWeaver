// A catalog read's dial: the fetch it reaches a server with, bound to the one cancel the read runs under. Readers take a
// dial, never a bare `fetch` or `AbortSignal`, so the cancel a warm hands its read is the only one that read can dial
// under (`Mirror.warm` mints the dial on the warm's own signal). The private signal makes the class nominal: a copy such
// as `{ fetch: dial.fetch, signal: other }` is not a dial. The constructor takes a key only this module holds, so the
// mints below are the only way to make one, and policy `mint-importers-catalog-dial` names the modules that may call
// them: never `roles/catalog-warms.ts`, whose warm reads dial only through the dial they are handed. The shared reads'
// dial lives in `roles/shared-catalog-reads.ts` alone, which hands out no dial.

// The constructor's key. It never leaves this module, so a call through `dial.constructor` throws.
const CATALOG_DIAL_KEY = Symbol("catalog-dial");

/** The fetch a catalog read dials with, bound to the cancel it was minted on. Made only by {@link mintCatalogDial} and
 *  {@link sharedCatalogDial}. */
export class CatalogDial {
  readonly #signal: AbortSignal;
  /** Every request carries the dial's cancel, joined with any narrower one the request states. */
  readonly fetch: typeof fetch;

  constructor(key: typeof CATALOG_DIAL_KEY, base: typeof fetch, signal: AbortSignal) {
    if (key !== CATALOG_DIAL_KEY) {
      throw new TypeError("a CatalogDial is minted only by its own module");
    }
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
    return new CatalogDial(CATALOG_DIAL_KEY, this.fetch, narrower);
  }

  /** The same cancel, with `gate` layered on its fetch (a proxy that must report the model loaded before each request). */
  through(gate: (fetch: typeof globalThis.fetch) => typeof globalThis.fetch): CatalogDial {
    return new CatalogDial(CATALOG_DIAL_KEY, gate(this.fetch), this.#signal);
  }
}

/** A dial on `signal`: a warm's own cancel (the mirror), or the request's (a draft listing, a backend's list door). */
export function mintCatalogDial(base: typeof fetch, signal: AbortSignal): CatalogDial {
  return new CatalogDial(CATALOG_DIAL_KEY, base, signal);
}

/** A dial for a read shared by every caller coalesced onto it, on a cancel no caller holds: each caller races its own
 *  signal against the shared answer (`contract/abort-wait.ts`), and each read keeps its own deadline. */
export function sharedCatalogDial(base: typeof fetch): CatalogDial {
  return mintCatalogDial(base, new AbortController().signal);
}
