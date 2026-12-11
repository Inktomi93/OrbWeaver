// domain/search/contract/errors — typed domain errors. SearchError is a coded operational failure,
// extending kit's DomainOperationError. Deliberately NOT a SearchError: the rerank role's not-supported
// throw — search does not catch-and-rewrap it and does not silently fall back to CSLS order.

import {
  SEARCH_MODEL_DOWNLOADING as MODEL_DOWNLOADING,
  SEARCH_MODEL_UNAVAILABLE as MODEL_UNAVAILABLE,
  SEARCH_SPACE_INDEXING as SPACE_INDEXING,
  SEARCH_SPACE_REINDEXING as SPACE_REINDEXING,
} from "@orb/contracts/search";
import { DomainOperationError } from "@orb/kit/errors";

export const SEARCH_EMPTY_QUERY = "empty_query";
/** The owner has no `embed`/`imageEmbed` connection bound — nothing defines their vector space. */
export const SEARCH_NO_SPACE = "search_no_space";

// The owner's corpus has not finished moving into the space their binding now resolves to (§10-5). Not an empty
// result: scanning the last-complete space with the live model would return meaningless rankings, so the refusal is
// the only honest answer. Spelled in contracts, because the client branches on it.
export const SEARCH_SPACE_REINDEXING: typeof SPACE_REINDEXING = SPACE_REINDEXING;

// The owner's first generation is still building, so no complete space exists yet. Spelled in contracts for the client.
export const SEARCH_SPACE_INDEXING: typeof SPACE_INDEXING = SPACE_INDEXING;

// The person's search could not embed its query: the encoder call failed. Spelled in contracts for the client.
export const SEARCH_MODEL_UNAVAILABLE: typeof MODEL_UNAVAILABLE = MODEL_UNAVAILABLE;

// A built-in model the search needs is downloading on its first use. The search answers at once instead of holding the
// request for the whole download; the client shows the download and asks again. Spelled in contracts for the client.
export const SEARCH_MODEL_DOWNLOADING: typeof MODEL_DOWNLOADING = MODEL_DOWNLOADING;

/** The unified search() dispatch was handed a scope the chosen target can't honor (e.g. a `chat` scope on
 *  the owner-wide card surface). Flag-don't-fake — we never silently widen or narrow the requested scope. */
export const SEARCH_SCOPE_UNSUPPORTED = "scope_unsupported";

/** The unified search() `images` target was dispatched without the required `lens` (the addressable
 *  embedding space). Transport validates it too; the domain re-guards rather than default a lens. */
export const SEARCH_LENS_REQUIRED = "lens_required";

/** A ranked verb was asked for a non-positive / non-integer `topN`. It never becomes a `LIMIT` — SQLite reads
 *  a negative limit as NO limit, which turns a nonsense ask into a full corpus scan (`substrate/top-n.ts`). */
export const SEARCH_INVALID_TOP_N = "invalid_top_n";

export class SearchError extends DomainOperationError {
  constructor(code: string, message: string, options?: ErrorOptions) {
    super(code, message);
    this.name = this.constructor.name;
    if (options !== undefined) {
      this.cause = options.cause;
    }
  }
}
