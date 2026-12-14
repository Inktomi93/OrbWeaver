import type {
  CountDocumentChunksByOwnerOp,
  CountDocumentChunksOp,
  EmbeddingTask,
  EmbedPassResult,
  GenerationReceipt,
  PruneDocumentChunksOp,
  PruneMemoryBlocksParams,
  VectorScope,
} from "@orb/contracts/embeddings";
import type { AssetCreatedEvent, CharacterUpdatedEvent, DomainEvent } from "@orb/contracts/events";
import type { ResolveUserEnabled } from "@orb/contracts/identity";
import type { CapabilityFacts, EmbedInputType, SpaceMove, UserConnection } from "@orb/contracts/inference";
import type { EmbedResult, ImageEmbedResult, SoleEmbedResult, SoleImageEmbedResult } from "@orb/contracts/providers";
import type { ImageEmbedInput, SoleImageTextInput } from "@orb/contracts/role-clients";
import type { GetEffectiveConfigOp } from "@orb/contracts/settings";
import type { ListCorpusOwners } from "@orb/contracts/workloads";
import type { Db } from "@orb/db";
import type { DbAssemblyInput } from "@orb/db/wiring";
import type { EmbeddingExecution, RoleClientsWithSignal, WordedIntentOp } from "@orb/inference";
import type {
  AdmittedFunder,
  AssetId,
  CharacterEmbeddingId,
  CharacterId,
  ChatDigestId,
  ChatId,
  ChatSegmentId,
  ConsentingHostId,
  DocumentChunkId,
  EmbedGenerationId,
  ImageEmbeddingId,
  ModelId,
  UserId,
} from "@orb/kit/ids";
import type { NonBlankText } from "@orb/kit/strings";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import type { SQL } from "drizzle-orm";
import type { Logger } from "#foundation/observability";
import type { AssetEmbeddingReads, LoadAssetBytes } from "#src/ports/assets.ts";
import type { EmitUserEvent } from "#src/ports/character.needs.ts";
import type { PreviewTargetMoveOp, SyncTargetGenerationsOp } from "#src/ports/connection.needs.ts";
import type { EmbeddingConnectionFacts, ListCharacterIds, ListImageAssetIds, ResolveEmbeddingConnectionOp } from "#src/ports/embeddings.needs.ts";
import type { StoreResult, TargetSnapshotOp, WriteHubScoresOp } from "#src/ports/embeddings.ts";
import type { ResolveUtilityPresetParams } from "#src/ports/preset.needs.ts";
import type { EmbedPassParams, SegmentStoreParams, StoreParams } from "./params.ts";
import type { ImageSpace, ImageSpaceDegrade } from "./results.ts";

// The typed API surface: the two DI bundles, the verb interface, injected cross-feature op types, and the
// indexer interface. Every cross-feature capability arrives as an injected op (no sideways imports); there is
// no principal/guard on any bundle — the vector substrate carries no ownerId.

/** One resolved encoder snapshot. It deliberately omits credentials while retaining every non-secret field
 * that can change geometry; the call closures execute through this exact snapshot. */
export interface EmbeddingConnectionSnapshot extends EmbeddingConnectionFacts {
  /** The attempts behind each leaf of `capability`: whether the width the space is sized at was assumed. */
  readonly facts: CapabilityFacts;
  readonly execution: EmbeddingExecution;
  readonly embed: (input: string | readonly string[], opts: { inputType?: EmbedInputType; instruction?: string; signal: AbortSignal }) => Promise<EmbedResult>;
  readonly imageEmbed: (input: ImageEmbedInput, opts: { signal: AbortSignal }) => Promise<ImageEmbedResult>;
  /** One text that is not blank: its one vector, with no null slot to check. */
  readonly embedSole: (input: NonBlankText, opts: { inputType?: EmbedInputType; instruction?: string; signal: AbortSignal }) => Promise<SoleEmbedResult>;
  /** One text that is not blank, embedded into the image space. */
  readonly imageEmbedSole: (input: SoleImageTextInput, opts: { signal: AbortSignal }) => Promise<SoleImageEmbedResult>;
}

/** The boot scan's answer. `owners` holds every owner with a target that differs from what its binding resolves to now,
 *  or that never finished promoting. `rederived` counts the targets the current identity no longer accepts for the same
 *  binding: the spaces an identity change moved, which a rebuild that merely died does not. */
export interface StaleGenerations {
  readonly owners: readonly UserId[];
  readonly rederived: number;
}

export interface PinnedGeneration extends GenerationReceipt {
  readonly connection: EmbeddingConnectionSnapshot;
  /** The width every vector of this generation is written at — the bound embedder's, never the deployment's. */
  readonly dims: number;
}

/** Image routing and the target it selected, resolved from one stable owner binding snapshot. */
export interface PinnedImageSpace {
  readonly space: ImageSpace;
  readonly generation: PinnedGeneration;
}

/** A target move a resolve would make now, without making it. */
export interface PendingTargetMove {
  readonly id: EmbedGenerationId;
  readonly moves: boolean;
  readonly connection: EmbeddingConnectionSnapshot;
  readonly dims: number;
  /** What the move changes about the encoder, against the facts the stored generation recorded. */
  readonly spaceMove: SpaceMove;
}

/** The owner's target generation (`generation/target.ts`), bound by the composition root. */
export interface EmbeddingGenerationOps {
  /** Record one scope of a generation complete for its owner, and announce the promotion when this completion made it. */
  readonly completeScope: (input: {
    readonly ownerId: UserId;
    readonly scope: VectorScope;
    readonly generation: GenerationReceipt;
    readonly onlyIf?: SQL | undefined;
  }) => Promise<void>;
  /** The owner's target generation for `task`, moving the stored target first when the binding now resolves
   *  elsewhere. A move probes the new width before it purges anything. `via` defaults to `task`. */
  readonly resolveTarget: (ownerId: AdmittedFunder, task: EmbeddingTask, via?: EmbeddingTask) => Promise<PinnedGeneration>;
  /** The image route and its target, chosen and published inside one owner binding snapshot. */
  readonly resolveImageTarget: (ownerId: AdmittedFunder) => Promise<PinnedImageSpace | null>;
  /** {@link EmbeddingGenerationOps.resolveTarget} inside binding settlement's owner queue, with the generation a probe
   *  already proved. */
  readonly landProvenTarget: (
    ownerId: AdmittedFunder,
    target: { readonly task: EmbeddingTask; readonly via: EmbeddingTask },
    proven: EmbedGenerationId,
  ) => Promise<PinnedGeneration>;
  /** Prove a space's width within the runtime's bound before publishing or purging a generation; `signal` is the
   *  caller's cancel, beside that bound.
   *  @throws `SpaceMismatchError` when the embedder makes another width. */
  readonly probeWidth: (connection: EmbeddingConnectionSnapshot, via: EmbeddingTask, dims: number, signal: AbortSignal) => Promise<void>;
  /** Would the owner's stored target move to what `via` resolves to now, or to `previewConnection` as if it were
   *  bound? Read-only; a binding that cannot resolve throws. */
  readonly pendingTargetMove: (args: {
    readonly ownerId: AdmittedFunder;
    readonly task: EmbeddingTask;
    readonly via: EmbeddingTask;
    readonly previewConnection?: UserConnection | undefined;
    readonly signal: AbortSignal;
  }) => Promise<PendingTargetMove>;
}

export type ResolveEmbeddingConnection = ResolveEmbeddingConnectionOp<EmbeddingConnectionSnapshot, AbortSignal>;

/** Re-read a character card's embeddable text by id. `undefined` when deleted between emit and handler. */
export type LoadCardText = (characterId: CharacterId) => Promise<string | undefined>;

/** One root's memory of which summarize models cannot analyse an avatar, keyed by model id. */
export interface AvatarAnalysisAvailability {
  readonly unservable: (model: ModelId) => boolean;
  /** Latch the backend's own refusal; true when THIS call latched it, so the caller logs the loud line once. */
  readonly markUnservable: (model: ModelId) => boolean;
  /** True the first time this model's pre-call skip is announced. */
  readonly announceSkip: (model: ModelId) => boolean;
}

/** Says once per owner, space and cause that a root's images are indexed by their caption alone. */
export type ReportImageSpaceDegrade = (ownerId: UserId, space: string, cause: ImageSpaceDegrade, logger: Logger) => void;

/** One root's announce and availability latches (`createEmbeddingLatches`); another root's verdict never reaches them. */
export interface EmbeddingLatches {
  readonly avatarAnalysis: AvatarAnalysisAvailability;
  readonly reportImageSpaceDegrade: ReportImageSpaceDegrade;
}

/** A packaged vector for these content bytes in this encoder space, or `null` when none ships. */
export type FindSeedEmbeddingOp = (
  hash: string,
  space: string,
  kind: StoreParams["lens"],
) => {
  readonly model: string;
  readonly vector: Float32Array<ArrayBuffer>;
  /** The `localTextEncoding` version a text vector was made under; `null` for an image vector. */
  readonly textEncodingVersion: number | null;
} | null;

/** A precomputed vector for these bytes on this resolved encoder, or `null` to embed live. */
export type PrecomputedEmbeddingOp = (
  hash: string,
  space: string,
  kind: StoreParams["lens"],
  connection: EmbeddingConnectionSnapshot,
) => ReturnType<FindSeedEmbeddingOp>;

/** The DI bundle the embeddings verbs close over (assembled at `entry/`, surfaced via `context.ts`). */
export interface EmbeddingsContext {
  readonly logger: Logger;
  /** The target-generation ops, bound over this context by the composition root. */
  readonly generations: EmbeddingGenerationOps;
  /** This root's latches, built once by its composition root. */
  readonly latches: EmbeddingLatches;
  readonly scheduleTimeout: ScheduleOp;
  readonly precomputedEmbedding?: PrecomputedEmbeddingOp | undefined;
  readonly loadAssetKinds: AssetEmbeddingReads["loadAssetKinds"];
  readonly loadAssetMime: AssetEmbeddingReads["loadAssetMime"];
  /** An asset's stored hash, the CAS key: the sha-256 of its bytes. `null` when the row is gone. */
  readonly loadAssetHash: AssetEmbeddingReads["loadAssetHash"];
  readonly db: Db;
  /** The per-FUNDER role-client bundle (inference program §7.5-2): a vector task is `scope: "owner"`, so the
   *  entity's OWNER funds the embed and DEFINES the space (their `embed`/`imageEmbed` binding). */
  readonly roleClientsFor: (funder: AdmittedFunder) => Promise<RoleClientsWithSignal>;
  /** The owner's Utility-role preset params (D304), `undefined` under task defaults — avatar analysis sampling. */
  readonly resolveUtilityPresetParams: ResolveUtilityPresetParams;
  /** An analysis item's word lists expanded once, for the route its image is read on. */
  readonly wordedIntent: WordedIntentOp;
  readonly resolveEmbeddingConnection: ResolveEmbeddingConnection;
  /** Serialize target publication with connection writes; binding settlement already holds this queue. */
  readonly withStableEmbeddingBinding: <T>(ownerId: UserId, read: () => Promise<T>) => Promise<T>;
  readonly now: Clock;
  readonly newCharacterEmbeddingId: () => CharacterEmbeddingId;
  readonly newImageEmbeddingId: () => ImageEmbeddingId;
  readonly newChatDigestId: () => ChatDigestId;
  readonly newChatSegmentId: () => ChatSegmentId;
  readonly newDocumentChunkId: () => DocumentChunkId;
  readonly listCharacterIds: ListCharacterIds;
  readonly loadCardText: LoadCardText;
  readonly listImageAssetIds: ListImageAssetIds;
  readonly loadAssetBytes: LoadAssetBytes;
  /** The entity OWNER by id (the sweeps' funder read; the indexer context carries the same pair). */
  readonly loadCharacterOwner: (characterId: CharacterId) => Promise<UserId | null>;
  readonly loadAssetOwner: AssetEmbeddingReads["loadAssetOwner"];
  /** The sessions enabled read. A sweep row embeds on its owner's encoder, so a disabled owner's rows are skipped. */
  readonly isAccountEnabled: ResolveUserEnabled;
  /** The chat's host when it consents (seated, present and enabled), else `null`: the funder whose generation a
   *  memory prune pins. Resolving that generation can probe the host's encoder, so it takes the consent proof. */
  readonly resolveConsentingHostUserId: (chatId: ChatId) => Promise<ConsentingHostId | null>;
  /** The owner's target generation just moved and its old vectors are gone: queue their full rebuild. Called
   *  after the switch commits, by whichever caller moved it; fire-and-forget. */
  readonly onTargetGenerationMoved: (ownerId: UserId) => void;
  /** The owner's target just promoted: every scope holds it, so their paused search answers again. Called once, by
   *  the scope completion that promoted it; fire-and-forget. */
  readonly onTargetPromoted: (ownerId: UserId) => void;
}

export type EmbeddingsAssemblyContext = DbAssemblyInput<Omit<EmbeddingsContext, "generations">>;

export interface EmbeddingsService {
  readonly purgeDisallowedImages: () => Promise<void>;
  readonly indexAsset: (
    assetId: AssetId,
    options: { readonly force?: boolean; readonly embedderChanged?: boolean | undefined; readonly signal: AbortSignal },
  ) => Promise<StoreResult | null>;
  readonly resolveGeneration: EmbeddingGenerationOps["resolveTarget"];
  /** Bring the owner's stored targets in line with what their vector bindings resolve to now, moving any that
   *  differ (which queues the rebuild through {@link EmbeddingsContext.onTargetGenerationMoved}). A binding that
   *  cannot resolve yet moves nothing and does not throw: its first write after it can resolve moves it. Every move
   *  is width-probed before any moves, so a refusal leaves both targets and their indexes as they were. */
  readonly syncTargetGenerations: SyncTargetGenerationsOp;
  /** Check a proposed move with the same width probe as binding settlement, without landing it. */
  readonly previewTargetMove: PreviewTargetMoveOp<AbortSignal>;
  /** Every stored target in scope (one owner, or every owner for `null`) as one comparable value: two equal
   *  snapshots mean no target in scope moved between them. Read-only. */
  readonly targetSnapshot: TargetSnapshotOp;
  /** What boot's catch-up must rebuild. Read-only. */
  readonly staleGenerationOwners: () => Promise<StaleGenerations>;
  /** How many vectors the owner has stored per scope — what an embedder change would delete and rebuild. */
  readonly countOwnedVectors: (ownerId: UserId) => Promise<Readonly<Record<VectorScope, number>>>;
  /** The only vector inserter for the single-item lenses. Hash-gates on `(key, model)` — a matched
   *  `content_hash` is a noop; else embeds, asserts the vector matches the declared space `dim`, and upserts.
   *  Never touches `hub_score`. Verbatim SEGMENTS go through {@link storeSegments} instead. */
  readonly store: (params: StoreParams) => Promise<StoreResult>;
  /**
   * The verbatim-segment write path — a BATCH, because segments are the one lens whose producer has the whole
   * corpus's work in hand at once (the owner batching ruling: "batch by phase, toss it all at vLLM, its
   * scheduler can handle it"). It hash-gates every chunk on `(chatId, blockIdx, chunkIdx, model)`, embeds ALL
   * the survivors in ONE call — no client-side throttle or round-robin; the provider surface owns how that
   * lands on the wire — and then upserts each row. Results are index-aligned to the input.
   *
   * A one-element call is the live post-turn path; the corpus sweep passes every chat's pending chunks at
   * once, which is what turns the segment phase from N serialized embeds into one saturated flood.
   */
  readonly storeSegments: (params: readonly SegmentStoreParams[], signal: AbortSignal) => Promise<readonly StoreResult[]>;
  /** The only path that writes `hub_score` — the discovery → embeddings seam. Takes pre-computed scores. */
  readonly writeHubScores: WriteHubScoresOp;
  /** Bulk text catch-up sweep: enumerate every non-synthetic character → re-read card text → `store`.
   *  Resumable (hash gate skips already-embedded), cooperative abort, failures propagate. */
  readonly embedCorpus: (params: EmbedPassParams) => Promise<EmbedPassResult>;
  /** Bulk image catch-up sweep: enumerate every image asset → re-read bytes → `store` both lenses. Caption
   *  generation only runs when retained analysis is missing or explicitly forced; embedder rebuilds reuse it. Same resume/abort contract. */
  readonly embedAssets: (params: EmbedPassParams) => Promise<EmbedPassResult>;
  /** The avatar analyses (one vision call each) {@link embedAssets} would make over this scope. Reads only. */
  readonly countAssetAnalysisCalls: (params: Pick<EmbedPassParams, "ownerId" | "force" | "embedderChanged" | "signal">) => Promise<number>;
  /** Reclaim the OLD chat-memory embed space — deletes `chat_segments`/`chat_digests` rows whose
   *  `model` differs from the active `roleClients.embedModel`. BULK-ONLY + skip-on-abort is the caller's
   *  guard (the memory-backfill runner), mirroring the embedCorpus/embedAssets purge. */
  readonly purgeMemoryVectors: (params: {
    readonly ownerId: UserId;
    readonly generation: GenerationReceipt;
    readonly emptyScope?: SQL | undefined;
  }) => Promise<void>;
  /** The chat-memory SHRINK seam: delete the digest/segment rows whose BLOCK no longer exists in canon (and,
   *  for digests, the consolidations that folded them). Distinct from {@link purgeMemoryVectors}, which
   *  reclaims a retired embed SPACE — this one reclaims blocks that canon itself dropped. memory calls it at
   *  the end of every build pass; an ordinary pass deletes nothing. */
  readonly pruneMemoryBlocks: (params: PruneMemoryBlocksParams) => Promise<void>;
  /** the reindex-shrink seam. After the ingest upserts a document's current chunks,
   *  this deletes the shrunk tail (`chunkIdx >= keepCount`) of the active generation, scoped to
   *  the one document. databank never touches `document_chunks` directly (single-write-path invariant). */
  readonly pruneDocumentChunks: PruneDocumentChunksOp;
  /** The DocumentView chunk-count read (per document, active model) — embeddings owns `document_chunks`, so
   *  databank derives its counts through this injected op rather than importing the vector table. */
  readonly countDocumentChunks: CountDocumentChunksOp;
  /** Every chunk count in an OWNER's bank — the databank library's PHASE-lens fact (its key set) and the
   *  bank-health census's passage sums. Owner-scoped, where {@link countDocumentChunks} is id-scoped (a page
   *  whose rows are already chosen). Same reason both exist at all: databank never imports the vector table. */
  readonly countDocumentChunksByOwner: CountDocumentChunksByOwnerOp;
  /** Reclaim the OLD document embed space — deletes `document_chunks` rows whose `model` differs
   *  from the active `roleClients.embedModel`. BULK-ONLY + skip-on-abort is the caller's guard (the
   *  databank-reindex runner), mirroring `purgeMemoryVectors`. */
  readonly purgeDocumentVectors: (params: { readonly ownerId: UserId; readonly generation: GenerationReceipt }) => Promise<void>;
}

/** The DI bundle the indexer handlers close over (assembled at `entry/`). */
export interface EmbeddingsIndexerContext extends Pick<EmbeddingsContext, "roleClientsFor" | "isAccountEnabled"> {
  readonly logger: Logger;
  readonly indexAsset: EmbeddingsService["indexAsset"];
  readonly store: EmbeddingsService["store"];
  readonly loadCardText: LoadCardText;
  readonly loadCharacterOwner: (characterId: CharacterId) => Promise<UserId | null>;
  /** A bus event has no request or workload above it, so only shutdown ends the embed it starts. */
  readonly backgroundSignal: AbortSignal;
}

/** The event subscription shape `entry/` binds onto the bus: `character.updated` re-embeds the card,
 *  `asset.created` embeds both image lenses. Each handler re-reads canon by id and dispatches to `store`. */
export interface EmbeddingsIndexer {
  readonly onCharacterUpdated: (event: CharacterUpdatedEvent) => Promise<void>;
  readonly onAssetCreated: (event: AssetCreatedEvent) => Promise<void>;
}

/** What the domain's `WorkloadContribution` factory needs from the composition root (the `index` kind) —
 *  this domain's own verbs, plus the freshness plane the sweep's terminal fans on. */
export interface EmbeddingsWorkloadDeps {
  readonly embeddings: Pick<EmbeddingsService, "embedCorpus" | "embedAssets" | "countAssetAnalysisCalls" | "targetSnapshot">;
  /**
   * The per-user freshness plane (`corpusRecomputed`) — injected, never a sideways reach at the bus (D38).
   * The `index` sweep rewrites the vectors every `discovery.*` read and `search.similarArt` are derived from,
   * and it is a WORKLOAD: no mutation exists for any client to hang an `invalidates` on (survey §2.5). Fanned
   * at the pass TERMINAL, once per owner in scope — never per embedded row (that is a corpus-sized storm).
   *
   * The MEMBER is `corpusRecomputed`, shared with discovery's five analytics passes rather than an
   * `embeddingsChanged` of its own: no client read projects a raw vector, so what a subscriber is being told
   * is "the analytics over your corpus moved", which is one fact with one member (survey F6).
   *
   * FLAG[emit-is-total] — by construction: synchronous, `void`-returning, non-throwing (transport's
   * `publishUserEvent`, live-only, no durable row, no FK).
   */
  readonly emitUserEvent: EmitUserEvent;
  /** The bulk arm's announce audience — every owner with corpus rows. Only consulted when the run context's
   *  `ownerId` is `null`; wired at compose to discovery's `distinctCorpusOwners` (whose header states the
   *  deliberate over-inclusiveness), which is why it arrives as an op rather than a local query. */
  readonly listCorpusOwners: ListCorpusOwners;
}

export interface EmbeddingsIndexerSubscriptionDeps {
  readonly getEffectiveConfig: GetEffectiveConfigOp;
  readonly indexer: EmbeddingsIndexer;
}

export type EmbeddingsIndexerSubscription = (event: DomainEvent) => Promise<void>;
