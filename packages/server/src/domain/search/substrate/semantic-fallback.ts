// Owner ruling (deja:bf25abe9-2547-406e-bdac-86038ecedfb0): "show indexing and do dumb search as fallback". Every case
// where semantic search cannot serve the person's search falls back to keyword matches, and the answer names the cause.
// This is the one map from a refusal to its cause. A refusal or failure it does not name keeps its identity: a fault of
// this server is never shown as a missing model.

import type { SearchFallbackCause } from "@orb/contracts/search";
import {
  SEARCH_MODEL_DOWNLOADING,
  SEARCH_MODEL_UNAVAILABLE,
  SEARCH_NO_SPACE,
  SEARCH_SPACE_INDEXING,
  SEARCH_SPACE_REINDEXING,
  SearchError,
} from "../contract/errors.ts";

const CAUSE_BY_CODE: ReadonlyMap<string, SearchFallbackCause> = new Map([
  [SEARCH_SPACE_INDEXING, "indexing"],
  [SEARCH_SPACE_REINDEXING, "reindexing"],
  [SEARCH_MODEL_DOWNLOADING, "downloading"],
  [SEARCH_MODEL_UNAVAILABLE, "unavailable"],
  // No bound embedding model is a model the search cannot reach.
  [SEARCH_NO_SPACE, "unavailable"],
]);

/** Why semantic search could not serve, or `null` when the error is not a fallback case. */
export function fallbackCauseOf(error: unknown): SearchFallbackCause | null {
  return error instanceof SearchError ? (CAUSE_BY_CODE.get(error.code) ?? null) : null;
}
