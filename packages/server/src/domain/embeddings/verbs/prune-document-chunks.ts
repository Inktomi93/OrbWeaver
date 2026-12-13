// verb: pruneDocumentChunks, the reindex-shrink seam. The databank ingest upserts
// every current chunk of a document (hash-gated no-ops keep it cheap), THEN calls this to reclaim the tail rows
// (`chunkIdx >= keepCount`, a shrunk chunk set) of the active generation, scoped to the one document. Store-then-prune (never clear-then-store) preserves the no-op economy.
//
// The DELETE stays in embeddings/persistence (`pruneDocumentChunks`) — the ONE vector write path; databank
// never touches `document_chunks` directly (the single-write-path invariant, dep-cruiser-enforced). This
// mirrors `writeHubScores` as a narrow, named, non-`store` write seam.

import type { PruneDocumentChunksParams, PruneDocumentChunksResult } from "@orb/contracts/embeddings";
import { admitFunder } from "@orb/contracts/identity";
import type { EmbeddingsContext, EmbeddingsService } from "../contract/service.ts";
import { pruneDocumentChunks } from "../persistence/clear.ts";
import { resolveTargetGeneration } from "../persistence/generation.ts";
import { loadDocumentOwnerForPrune } from "../persistence/queries.ts";

export function createPruneDocumentChunks(ctx: EmbeddingsContext): EmbeddingsService["pruneDocumentChunks"] {
  return async (params: PruneDocumentChunksParams): Promise<PruneDocumentChunksResult> => {
    const storedOwnerId = await loadDocumentOwnerForPrune(ctx.db, params.documentId);
    // A disabled owner's space is not resolved: the resolve can probe their encoder.
    const ownerId = storedOwnerId === null ? null : await admitFunder(ctx.isAccountEnabled, storedOwnerId);
    if (ownerId === null) {
      return { rowsDeleted: 0 };
    }
    const generation = await resolveTargetGeneration(ctx, ownerId, "embed");
    return { rowsDeleted: await pruneDocumentChunks(ctx.db, params.documentId, params.keepCount, generation.id) };
  };
}
