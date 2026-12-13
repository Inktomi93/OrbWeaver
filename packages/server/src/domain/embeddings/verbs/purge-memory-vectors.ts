// Memory-sweep terminal. It records the generation pinned while planning the backfill; the shared promotion
// transaction retires older vectors only after cards, memory, and documents all return the same receipt.

import type { EmbeddingsContext, EmbeddingsService } from "../contract/service.ts";

export function createPurgeMemoryVectors(ctx: EmbeddingsContext): EmbeddingsService["purgeMemoryVectors"] {
  return async ({ ownerId, generation, emptyScope }): Promise<void> => {
    await ctx.generations.completeScope({ ownerId, scope: "memory", generation, onlyIf: emptyScope });
  };
}
