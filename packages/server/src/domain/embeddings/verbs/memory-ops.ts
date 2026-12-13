// Chat memory's vector seam onto the embeddings service: the host's embed space, the digest and segment stores
// with their owner-coherence guard, and the shrink reclaim. Kept apart from the chat seam so the memory suites run
// these exact ops instead of copies.

import type { MemoryEmbedSpace } from "@orb/contracts/embeddings";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { ConsentingHostId } from "@orb/kit/ids";
import type { MemoryEmbeddingDeps, MemoryEmbeddingOps } from "../contract/memory-ops.ts";
import type { EmbeddingsService } from "../contract/service.ts";

type EmbeddingSegmentRow = Parameters<EmbeddingsService["storeSegments"]>[0][number];

function memorySegmentReceipts(rows: readonly EmbeddingSegmentRow[], results: Awaited<ReturnType<EmbeddingsService["storeSegments"]>>): MemoryEmbedSpace[] {
  const receipts: MemoryEmbedSpace[] = [];
  for (const [index, result] of results.entries()) {
    const row = rows[index];
    if (row === undefined) {
      throw new DomainInternalFaultError("embeddings.storeSegments returned more results than inputs");
    }
    if (result.generationId === undefined) {
      throw new DomainInternalFaultError("embeddings store omitted its generation receipt");
    }
    receipts.push({ ownerId: row.ownerId, model: result.model, generationId: result.generationId, generationEpoch: result.generationEpoch });
  }
  if (receipts.length !== rows.length) {
    throw new DomainInternalFaultError("embeddings.storeSegments returned fewer results than inputs");
  }
  return receipts;
}

/**
 * A chat's digest/segment SPACE is its HOST's: vector tasks are owner-scoped (§7.5), and D18 chats have no owner
 * column, so the host is re-read per write. A store whose planned owner is no longer the room's consenting host
 * THROWS: the room changed hands, or its host left or was disabled mid-sweep, and writing on would put the old host's
 * vectors in the new host's room or spend an account that no longer consents.
 */
export function createMemoryEmbeddingOps(deps: MemoryEmbeddingDeps): MemoryEmbeddingOps {
  const { embeddings, resolveConsentingHostUserId } = deps;
  return {
    // No binding is the resolver's `NoConnectionError`, never a default: that would silently write into a space nobody reads.
    resolveMemoryEmbedSpace: async (hostUserId): Promise<MemoryEmbedSpace<ConsentingHostId>> => {
      const generation = await embeddings.resolveGeneration(hostUserId, "embed");
      return { ownerId: hostUserId, model: generation.space, generationId: generation.id, generationEpoch: generation.epoch };
    },
    embeddingsStore: async (params): Promise<MemoryEmbedSpace> => {
      const hostUserId = await resolveConsentingHostUserId(params.key.chatId);
      if (hostUserId !== params.ownerId) {
        throw new DomainInternalFaultError(`memory digest owner changed during sweep for chat ${params.key.chatId}`);
      }
      const result = await embeddings.store({
        lens: "digest",
        ownerId: params.ownerId,
        chatId: params.key.chatId,
        scopedCharacterId: params.key.scopedCharacterId,
        isGroup: params.isGroup,
        tier: params.key.tier,
        blockIdx: params.key.blockIdx,
        text: params.text,
        topicAnchor: params.topicAnchor,
        keywords: params.keywords,
        speakerCharacterIds: params.speakerCharacterIds,
        contentHash: params.contentHash,
        model: params.model,
        signal: params.signal,
      });
      if (result.generationId === undefined) {
        throw new DomainInternalFaultError("embeddings store omitted its generation receipt");
      }
      return { ownerId: params.ownerId, model: result.model, generationId: result.generationId, generationEpoch: result.generationEpoch };
    },
    // A BATCH op: memory hands over every pending chunk (one chat's on the live path, the whole corpus's on the
    // sweep) and embeddings submits them to the engine as one flood.
    embeddingsStoreSegments: async (params, signal): Promise<MemoryEmbedSpace[]> => {
      const rows: EmbeddingSegmentRow[] = [];
      for (const p of params) {
        const hostUserId = await resolveConsentingHostUserId(p.chatId);
        if (hostUserId !== p.ownerId) {
          throw new DomainInternalFaultError(`memory segment owner changed during sweep for chat ${p.chatId}`);
        }
        rows.push({
          lens: "segment" as const,
          ownerId: p.ownerId,
          chatId: p.chatId,
          blockIdx: p.blockIdx,
          chunkIdx: p.chunkIdx,
          seqStart: p.seqStart,
          seqEnd: p.seqEnd,
          text: p.text,
          contentHash: p.contentHash,
          model: p.model,
        });
      }
      const results = rows.length === 0 ? [] : await embeddings.storeSegments(rows, signal);
      return memorySegmentReceipts(rows, results);
    },
    // The SHRINK half: memory stores every block that exists, then reclaims the ones that stopped existing. The
    // DELETE lives in embeddings (the one vector write path, D20) and is scoped to the host's target generation.
    embeddingsPruneBlocks: async (params): Promise<void> => {
      if (params.lens === "digest") {
        await embeddings.pruneMemoryBlocks({
          lens: "digest",
          chatId: params.chatId,
          scopedCharacterId: params.scopedCharacterId,
          keepPerTier: params.keepPerTier,
        });
        return;
      }
      // The KNOWN-stale invalidation arm: a proven-stale row whose replacement came back empty.
      if (params.lens === "digest-stale") {
        await embeddings.pruneMemoryBlocks({
          lens: "digest-stale",
          chatId: params.chatId,
          scopedCharacterId: params.scopedCharacterId,
          keys: params.keys,
        });
        return;
      }
      await embeddings.pruneMemoryBlocks({
        lens: "segment",
        chatId: params.chatId,
        keepBlockCount: params.keepBlockCount,
        chunkCounts: params.chunkCounts,
      });
    },
  };
}
