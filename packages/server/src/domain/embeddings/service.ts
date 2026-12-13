// domain/embeddings — COMPOSITION ROOT: wires the verbs over the DI bundle (zero logic). The
// `EmbeddingsContext` is assembled at the entry root (db + the bound `roleClients` + the injected clock/id
// determinism seam + the enumeration/canon re-read ops + the declared space dims) and passed in; the
// indexer is a separate subsystem wired via `createEmbeddingsIndexer`. The bulk passes receive the
// bound `store` verb + the indexer's caption generator as EXPLICIT deps here (domain-no-cross-verb /
// domain-substrate-mediates-subsystems — the composition point is this file, never a verb-to-verb import).

import { databaseForOwner } from "@orb/db/wiring-owner";
import type { AvatarAnalysis } from "./contract/results.ts";
import type { EmbeddingLatches, EmbeddingsAssemblyContext, EmbeddingsContext, EmbeddingsService } from "./contract/service.ts";
import { createEmbeddingGenerationOps } from "./generation/target.ts";
import { analyzeAvatarImage, avatarAnalysisCallsModel } from "./indexer/caption.ts";
import { createImageAnalysisCounter, createImageIndexer } from "./indexer/image.ts";
import { countOwnedVectors } from "./persistence/owned-vector-counts.ts";
import { readTargetSnapshot } from "./persistence/space-state.ts";
import { createAvatarAnalysisAvailability } from "./substrate/avatar-analysis-availability.ts";
import { createImageSpaceDegradeReport } from "./substrate/image-space-degrade.ts";
import { createCountDocumentChunks } from "./verbs/count-document-chunks.ts";
import { createCountDocumentChunksByOwner } from "./verbs/count-document-chunks-by-owner.ts";
import { createEmbedAssets } from "./verbs/embed-assets.ts";
import { createEmbedCorpus } from "./verbs/embed-corpus.ts";
import { createPruneDocumentChunks } from "./verbs/prune-document-chunks.ts";
import { createPruneMemoryBlocks } from "./verbs/prune-memory-blocks.ts";
import { createPurgeDisallowedImages } from "./verbs/purge-disallowed-images.ts";
import { createPurgeDocumentVectors } from "./verbs/purge-document-vectors.ts";
import { createPurgeMemoryVectors } from "./verbs/purge-memory-vectors.ts";
import { createStaleGenerationOwners } from "./verbs/stale-generation-owners.ts";
import { createStore } from "./verbs/store.ts";
import { createStoreSegments } from "./verbs/store-segments.ts";
import { createPreviewTargetMove, createSyncTargetGenerations } from "./verbs/sync-target-generations.ts";
import { createWriteHubScores } from "./verbs/write-hub-scores.ts";

/** A root's empty embeddings latches; its composition root builds them once and passes them in the context. */
export function createEmbeddingLatches(): EmbeddingLatches {
  return { avatarAnalysis: createAvatarAnalysisAvailability(), reportImageSpaceDegrade: createImageSpaceDegradeReport() };
}

export function createEmbeddingsService(input: EmbeddingsAssemblyContext): EmbeddingsService {
  const base = { ...input, db: databaseForOwner(input.db) };
  const ctx: EmbeddingsContext = { ...base, generations: createEmbeddingGenerationOps(base) };
  const store = createStore(ctx);
  const indexAsset = createImageIndexer(ctx, {
    store,
    analyze: async (ownerId, bytes, signal): Promise<AvatarAnalysis> =>
      analyzeAvatarImage(await ctx.roleClientsFor(ownerId), bytes, await ctx.resolveUtilityPresetParams(ownerId), {
        logger: input.logger,
        availability: ctx.latches.avatarAnalysis,
        signal,
        wordedIntent: ctx.wordedIntent,
      }),
  });
  return {
    purgeDisallowedImages: createPurgeDisallowedImages(ctx),
    indexAsset,
    resolveGeneration: (ownerId, task, via) => ctx.generations.resolveTarget(ownerId, task, via),
    syncTargetGenerations: createSyncTargetGenerations(ctx),
    previewTargetMove: createPreviewTargetMove(ctx),
    targetSnapshot: (ownerId) => readTargetSnapshot(ctx.db, ownerId),
    staleGenerationOwners: createStaleGenerationOwners(ctx),
    countOwnedVectors: (ownerId) => countOwnedVectors(ctx.db, ownerId),
    store,
    storeSegments: createStoreSegments(ctx),
    writeHubScores: createWriteHubScores(ctx),
    embedCorpus: createEmbedCorpus(ctx, { store }),
    embedAssets: createEmbedAssets(ctx, { indexAsset }),
    countAssetAnalysisCalls: createImageAnalysisCounter(ctx, {
      analysisCallsModel: async (ownerId, signal): Promise<boolean> =>
        avatarAnalysisCallsModel(await ctx.roleClientsFor(ownerId), await ctx.resolveUtilityPresetParams(ownerId), ctx.latches.avatarAnalysis, {
          signal,
          wordedIntent: ctx.wordedIntent,
        }),
    }),
    purgeMemoryVectors: createPurgeMemoryVectors(ctx),
    pruneDocumentChunks: createPruneDocumentChunks(ctx),
    pruneMemoryBlocks: createPruneMemoryBlocks(ctx),
    purgeDocumentVectors: createPurgeDocumentVectors(ctx),
    countDocumentChunks: createCountDocumentChunks(ctx),
    countDocumentChunksByOwner: createCountDocumentChunksByOwner(ctx),
  };
}
