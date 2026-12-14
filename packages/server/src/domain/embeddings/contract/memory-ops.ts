import type { EmbeddingsPruneBlocksOp, MemoryEmbedSpace, ResolveMemoryEmbedSpaceOp } from "@orb/contracts/embeddings";
import type { ChatId, ConsentingHostId } from "@orb/kit/ids";
import type { MemoryDigestInput, StoreSegmentParams } from "#src/ports/chat.needs.ts";
import type { EmbeddingsService } from "./service.ts";

export interface MemoryEmbeddingDeps {
  readonly embeddings: Pick<EmbeddingsService, "resolveGeneration" | "store" | "storeSegments" | "pruneMemoryBlocks">;
  /** The room's host when it still consents. The stores compare it with the planned owner per write, so a host who left
   *  or was disabled mid-sweep stops the write before it spends their encoder. */
  readonly resolveConsentingHostUserId: (chatId: ChatId) => Promise<ConsentingHostId | null>;
}
export interface MemoryEmbeddingOps {
  readonly resolveMemoryEmbedSpace: ResolveMemoryEmbedSpaceOp;
  readonly embeddingsStore: (params: MemoryDigestInput & { readonly signal: AbortSignal }) => Promise<MemoryEmbedSpace>;
  readonly embeddingsStoreSegments: (params: readonly StoreSegmentParams[], signal: AbortSignal) => Promise<readonly MemoryEmbedSpace[]>;
  readonly embeddingsPruneBlocks: EmbeddingsPruneBlocksOp;
}
