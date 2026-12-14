// Card write data crosses the admin→embeddings consumer boundary; cancellation stays in the server owner.

import type { EmbedGenerationId } from "@orb/kit/ids";

/** Immutable encoder generation satisfying either write or noop; unresolved paths carry no receipt. */
export type StoreGenerationReceipt =
  | { readonly generationId: EmbedGenerationId; readonly generationEpoch: number }
  | { readonly generationId?: never; readonly generationEpoch?: never };
