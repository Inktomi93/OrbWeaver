// Document-sweep terminal. It records the generation pinned before reindex began; the shared promotion
// transaction retires older vectors only after cards, memory, and documents all return the same receipt.

import type { EmbeddingsContext, EmbeddingsService } from "../contract/service.ts";

export function createPurgeDocumentVectors(ctx: EmbeddingsContext): EmbeddingsService["purgeDocumentVectors"] {
  return async ({ ownerId, generation }): Promise<void> => {
    await ctx.generations.completeScope({ ownerId, scope: "documents", generation });
  };
}
