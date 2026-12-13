// Shared owner data and injected operations; implementations and authority resolution stay in server domains.

import type { AdmittedFunder, AssetId, CharacterId, ChatId, ConsentingHostId, DocumentId, EmbedGenerationId, UserConnectionId, UserId } from "@orb/kit/ids";
import type { EmbedTargetRefusal, UserConnection } from "../inference/connection.ts";
import type { SpaceMove } from "../inference/embed-space-facts.ts";
import type { WorkloadRunScope } from "../workloads/execution.ts";
import type { EmbeddingTask } from "./accounting.ts";
import type { CountDocumentChunksParams, OwnerChunkCountsParams, PruneDocumentChunksParams } from "./document-vectors.ts";

/** The owner and concrete vector-space receipt shared by chat memory and embedding reindex.
 *  Both consume this immutable identity; neither imports the other domain's context. */

export interface MemoryEmbedSpace<Owner extends AdmittedFunder = AdmittedFunder> {
  readonly ownerId: Owner;
  readonly model: string;
  readonly generationId: EmbedGenerationId;
  readonly generationEpoch: number;
}

/** The epoch an owner's first target for a task starts at. Each move of the target adds one, so a target still at this
 *  epoch is the owner's first index for the task. */
export const INITIAL_TARGET_EPOCH = 1;

export interface GenerationReceipt {
  readonly id: EmbedGenerationId;
  readonly task: EmbeddingTask;
  readonly via: EmbeddingTask;
  readonly epoch: number;
  readonly space: string;
}
export interface DocumentVectorSweepReceipt {
  readonly ownerId: UserId;
  readonly generation: GenerationReceipt;
}

// `pruneMemoryBlocks` input — the chat-memory SHRINK seam (the document-chunk prune idiom for
//  the two memory tables). memory's build STORES every current block then calls this to reclaim the blocks
//  that no longer exist: hiding a trailing span, deleting rows, or any other shrink of the ingest set stops
//  producing the trailing block, and the content-hash self-heal cannot reach a block that VANISHED — it only
//  re-summarizes blocks that still exist. Without the prune, the digest summarized FROM the removed rows
//  stayed in the recall pool.
//
//  Two arms mirroring the `store` op's own digest/segment split (same lens vocabulary, same reason: digests
//  are scope-keyed and tiered, segments are chat-wide and flat). The delete lives in embeddings — the table
//  owner — because chat never touches the vector tables directly (the single-write-path invariant, D20).
interface PruneDigestBlocksParams {
  readonly lens: "digest";
  readonly chatId: ChatId;
  readonly scopedCharacterId: CharacterId;
  /** The surviving block COUNT per tier (index = tier): every stored row with `blockIdx >= keepPerTier[tier]`
   *  is beyond canon. The caller derives the whole array from ONE number (tier 0's block count) by the same
   *  `floor(children / fanOut)` rule the consolidation writer uses, which is what makes the cascade upward
   *  automatic: a parent that folded a pruned block is itself beyond its tier's ceiling. */
  readonly keepPerTier: readonly number[];
}

interface PruneSegmentBlocksParams {
  readonly lens: "segment";
  readonly chatId: ChatId;
  /** Segments are chat-wide and single-tier — one BLOCK ceiling, no scope bucket. Rows at
   *  `blockIdx >= keepBlockCount` index canon that is no longer ingested. */
  readonly keepBlockCount: number;
  /** The second ceiling, per block, since a block is a ROW SET now: the blocks whose chunk count is
   *  NOT 1, so `chunkIdx >= chunkCount` is deletable. Listing only the exceptions keeps the DELETE bounded —
   *  every block absent from this list holds exactly one chunk, so anything at `chunkIdx >= 1` is stale
   *  there. A block that could not be chunked at all (the pathological ceiling) rides here with
   *  `chunkCount: 0`, which reclaims its whole row set. */
  readonly chunkCounts: readonly { readonly blockIdx: number; readonly chunkCount: number }[];
}

// THE STALENESS-INVALIDATION arm — a third `lens` value on the prune seam rather than a third verb,
//  because it is the same question asked about a different reason for a row to be wrong: the shrink arm above
//  reclaims blocks that stopped EXISTING, this one reclaims blocks whose stored digest the build has already
//  PROVEN stale (hash mismatch) and then failed to replace (an empty/failed summarize). Without it the
//  known-stale row keeps serving recall until some later pass happens to succeed — see
//  `persistence/clear.ts::dropChatDigestKeys`. `keys` is exactly the set the caller attempted and abandoned.
interface PruneStaleDigestsParams {
  readonly lens: "digest-stale";
  readonly chatId: ChatId;
  readonly scopedCharacterId: CharacterId;
  /** Each key carries the content hash it PROVED stale — the delete is a compare-and-swap against it, so a
   *  sibling pass that healed the block in the meantime keeps its fresh row (`persistence/clear.ts`). */
  readonly keys: readonly { readonly tier: number; readonly blockIdx: number; readonly staleHash: string }[];
}

export type PruneMemoryBlocksParams = PruneDigestBlocksParams | PruneSegmentBlocksParams | PruneStaleDigestsParams;

/** Resolve the host's current concrete embed space for memory planning.
 *  @remarks The resolve can width-probe the host's encoder and move its target, so it takes the consent proof. */
export type ResolveMemoryEmbedSpaceOp = (hostUserId: ConsentingHostId) => Promise<MemoryEmbedSpace<ConsentingHostId>>;

/** Reclaim the memory vector rows whose blocks stopped existing or were proven stale. */
export type EmbeddingsPruneBlocksOp = (params: PruneMemoryBlocksParams) => Promise<void>;

/** Pin the target generation of every owner the enumeration scope covers, before a document pass re-embeds anything. */
export type BeginDocumentVectorSweepOp = (enumerationScope: WorkloadRunScope) => Promise<readonly DocumentVectorSweepReceipt[]>;

/** Complete each owner's document scope and reclaim its old embed space. */
export type PurgeDocumentVectorsOp = (receipts: readonly DocumentVectorSweepReceipt[]) => Promise<void>;

/** Complete the memory sweep's scope for every space it brought current and reclaim the old embed space. */
export type PurgeMemoryVectorsOp = (spaces: readonly MemoryEmbedSpace[], enumerationScope: WorkloadRunScope) => Promise<void>;

/** Enumerate non-synthetic character ids; `ownerId` scopes to one owner, omitted/null = all owners. */
export type ListCharacterIds = (ownerId?: UserId | null) => Promise<readonly CharacterId[]>;

/** Enumerate image asset ids; `ownerId` scopes to one owner, omitted/null = all owners. */
export type ListImageAssetIds = (ownerId?: UserId | null) => Promise<readonly AssetId[]>;

/** rows deleted by the reindex-shrink prune (shrunk tail + retired-space rows). */
export interface PruneDocumentChunksResult {
  readonly rowsDeleted: number;
}

/** When a previewed move's width is probed: `now`, through the stored row; `at-write`, by the write's own settlement,
 *  because the stored row cannot fund the probe yet (its background work is off and the proposed edit switches it on). */
const WIDTH_PROBES = ["now", "at-write"] as const;
export type WidthProbe = (typeof WIDTH_PROBES)[number];

/** The owned row that would serve this target, with any proposed edits validated before resolution. */
interface PreviewTargetMoveArgs {
  readonly ownerId: AdmittedFunder;
  readonly task: EmbeddingTask;
  readonly via: EmbeddingTask;
  readonly connection: UserConnection;
  /** @remarks An `at-write` move is reported unproven. The executor re-reads the stored row before it spends, so a
   *  paused row can never fund the probe; the write that switches it on probes inside the owner's write queue and
   *  undoes itself on a refusal. */
  readonly widthProbe: WidthProbe;
}

/** The reindex-shrink seam: deletes a document's stray chunks. */
export type PruneDocumentChunksOp = (params: PruneDocumentChunksParams) => Promise<PruneDocumentChunksResult>;

/** The DocumentView chunk-count read (per document, active model). */
export type CountDocumentChunksOp = (params: CountDocumentChunksParams) => Promise<ReadonlyMap<DocumentId, number>>;

/** Every chunk count in an owner's bank. */
export type CountDocumentChunksByOwnerOp = (params: OwnerChunkCountsParams) => Promise<ReadonlyMap<DocumentId, number>>;

/** Bring the owner's stored targets in line with what their vector bindings resolve to now. */
export type SyncTargetGenerationsOp = (ownerId: UserId) => Promise<EmbedTargetRefusal | null>;

const UNMOVED_TARGET_KINDS = ["skip", "unresolved"] as const;
/** A target move preview that moves nothing: the target is skipped, or its binding does not resolve yet. */
export type UnmovedTargetKind = (typeof UNMOVED_TARGET_KINDS)[number];

/** Prove the prospective move without publishing a target or writing the proposed connection. The proof resolves the
 *  proposed encoder, so it takes the caller's `Signal`; an `at-write` width probe answers the move without probing. */
export type PreviewTargetMoveOp<Signal> = (
  args: PreviewTargetMoveArgs & { readonly signal: Signal },
) => Promise<
  | { readonly kind: "move"; readonly spaceMove: SpaceMove }
  | { readonly kind: UnmovedTargetKind }
  | { readonly kind: "refused"; readonly refusal: EmbedTargetRefusal }
>;

// `signal` is the caller's cancel: the resolve can wake a sleeping encoder, so it waits under the caller's signal.
interface ResolveEmbeddingCall<Signal> {
  readonly signal: Signal;
  readonly connectionId?: UserConnectionId | undefined;
  readonly previewConnection?: UserConnection | undefined;
}

// The binding form, and a named connection with its preview: neither can answer `null`.
type NeverNullCall = { readonly connectionId?: undefined } | { readonly connectionId: UserConnectionId; readonly previewConnection: UserConnection };

/** Resolve the owner's encoder for `task` into a connection snapshot. Only an explicit `connectionId` that no longer
 *  resolves answers `null`; the binding form and a previewed connection throw instead, so their snapshot is never
 *  `null`. The snapshot's call closures take an AbortSignal, so each domain types its own connection.
 *
 *  `Signal` is a type parameter because this isomorphic package cannot name `AbortSignal`, and it has no default. */
export interface ResolveEmbeddingConnectionOp<TConnection, Signal> {
  (ownerId: AdmittedFunder, task: EmbeddingTask, call: ResolveEmbeddingCall<Signal> & NeverNullCall): Promise<TConnection>;
  (ownerId: AdmittedFunder, task: EmbeddingTask, call: ResolveEmbeddingCall<Signal>): Promise<TConnection | null>;
}
