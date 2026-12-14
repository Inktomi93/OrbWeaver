import type { HistoryFloorSeq } from "@orb/contracts/chat";
import type { EmbeddingTask } from "@orb/contracts/embeddings";
import type { ImageEmbedResult } from "@orb/contracts/providers";
import type { ImageEmbedInput, RoleClients, RoleClientsFor } from "@orb/contracts/role-clients";
import type {
  CharacterCardHit,
  CorpusSource,
  DiscoverResult,
  DocumentSearchParams,
  FieldSearchResult,
  ImageSearchHit,
  SearchCorpusHitsOp,
  SearchDigestHitsOp,
  SearchDocumentsOp,
  SearchHit,
  SearchSpaceStatus,
  SearchSuggestion,
  SimilarArtHit,
  UnifiedSearchResult,
} from "@orb/contracts/search";
import type { ReadOnlyDb } from "@orb/db";
import type { AdmittedFunder, EmbedGenerationId, UserId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { SQL } from "drizzle-orm";
import type { Logger } from "#foundation/observability";
import type { EmbeddingConnectionFacts, ResolveEmbeddingConnectionOp } from "#src/ports/embeddings.needs.ts";
import type { ResolveActiveDocumentIdsOp, ResolveViewerVisibility } from "#src/ports/search.needs.ts";
import type { ResolveCorpusSourceState, SimilarCharactersOp, Tier0RangeOp } from "#src/ports/search.ts";
import type { FieldIndexCache } from "./field-index.ts";
import type {
  DiscoverParams,
  FieldSearchParams,
  FindCharactersParams,
  ImagesParams,
  KnnParams,
  SimilarArtParams,
  SuggestParams,
  UnifiedSearchParams,
} from "./params.ts";

// domain/search/contract/service — typed API surface: SearchContext (the DI bundle, which is also the
// entry-root input) and SearchService (the verb interface).
//
// search is the one vector-retrieval engine. Its only cross-tier seam is `roleClients` (embed/rerank/
// embedModel), a required dep the entry root wires at boot. search reads the vector tables directly via
// @orb/db (allowed by design — it's the bulk reader) and never calls embeddings verbs.
//
// The unified `search(UnifiedSearchParams)` verb is a DISPATCH over the sibling verbs (verbs/search.ts):
// it adds one genuinely new capability — the by-character cross-chat digest scan via the
// chat_digest_speakers OR-branch — and otherwise delegates.

/** Databank's current retrieval predicate, resolved after external query embedding and applied before ranking. */
export type ResolveActiveDocumentScopeOp = (scope: DocumentSearchParams["scope"]) => Promise<SQL>;

/** The resolved encoder a query embeds through: the shared connection facts plus the two call closures search
 *  invokes. The embeddings owner's snapshot satisfies it. */
export interface QueryEmbedConnection extends EmbeddingConnectionFacts {
  readonly embed: RoleClients<AbortSignal>["embed"];
  readonly imageEmbed: (input: ImageEmbedInput, opts: { signal: AbortSignal }) => Promise<ImageEmbedResult>;
}

export type ResolveQueryConnection = ResolveEmbeddingConnectionOp<QueryEmbedConnection, AbortSignal>;

/** The active generation a query is served from. `via` carries the joint-space rule's read-side answer
 *  (§10-3, `persistence/space.ts`): `"imageEmbed"` is the ordinary picture arm, `"embed"` the captioned-text
 *  fallback for an owner with no image-capable embedder. `model` is the space tag `nearest.ts` filters on
 *  in both arms. */
export interface ActiveQuerySpace {
  readonly generationId?: EmbedGenerationId | undefined;
  /** Every fingerprint a generation of this encoder may carry now, the narrowed one and the pre-narrowing ones: a scan
   *  that matches other owners' generations reads them all, since each owner's row is rewritten by that owner's own resolve. */
  readonly fingerprints: readonly string[];
  readonly model: string;
  readonly via: EmbeddingTask;
  readonly connection: QueryEmbedConnection;
}

const SEARCH_READINESS = ["ready", "downloading"] as const;
/** A search model's readiness as the search reads it. */
export type SearchReadiness = (typeof SEARCH_READINESS)[number];

/** Whether a built-in model a search runs is ready. `downloading` started its download and answers without waiting
 *  for it; a model served elsewhere, or one whose load failed, is `ready`, so the search runs and meets its own error. */
export interface SearchModelReadiness {
  /** The query encoder the search just resolved. */
  readonly encoder: (connection: Pick<QueryEmbedConnection, "wire" | "model" | "capability">) => Promise<SearchReadiness>;
  /** The owner's reranker. One that does not resolve is `ready`: the search degrades it to unreranked hits. */
  readonly reranker: (params: { readonly ownerId: AdmittedFunder; readonly signal: AbortSignal }) => Promise<SearchReadiness>;
}

/** DI bundle the search verbs close over. Read-only (ReadOnlyDb — a write call is a tsc error). */
export interface SearchContext {
  readonly logger: Logger;
  readonly fieldIndex: Pick<FieldIndexCache, "fields" | "suggest">;
  readonly resolveViewerVisibility: ResolveViewerVisibility;
  readonly db: ReadOnlyDb;
  /** The per-OWNER role-client bundle (inference program §7.5-2): every retrieval embeds the query in the
   *  OWNER's space (their `embed`/`imageEmbed` binding) and reranks on their `rerank` row. */
  readonly roleClientsFor: RoleClientsFor<AbortSignal>;
  readonly resolveEmbeddingConnection: ResolveQueryConnection;
  /** Asked only by the unified search, so a first search does not hold the request for a model download. */
  readonly searchModelReadiness: SearchModelReadiness;
  /** Consumed only by the lexical fields/suggest engine's per-owner BM25 index cache (TTL freshness). */
  readonly now: Clock;
  readonly digestConsolidationHash: (prefix: string, childHashes: readonly string[]) => string;
  readonly tier0RangeOf: Tier0RangeOp;
  /** The databank scope resolver (DB5) — injected by `domain/databank` at compose; consumed ONLY by the
   *  `documents` lens. The union SQL lives in databank, so search stays free of databank's authority model. */
  readonly resolveActiveDocumentIds: ResolveActiveDocumentIdsOp;
  readonly resolveActiveDocumentScope: ResolveActiveDocumentScopeOp;
}

export interface SearchService {
  readonly resolveCorpusSourceState: ResolveCorpusSourceState;
  readonly knn: (params: KnnParams) => Promise<SearchHit[]>;
  readonly findCharacters: (params: FindCharactersParams) => Promise<CharacterCardHit[]>;
  /** Returns ranked hits each carrying its BlockKey — the compose root maps these into ChatContext. */
  readonly digests: SearchDigestHitsOp<AbortSignal>;
  readonly corpus: SearchCorpusHitsOp<AbortSignal>;
  /** Ranks on raw cosine distance — hub_score is deliberately not applied on this cross-modal path. */
  readonly images: (params: ImagesParams) => Promise<ImageSearchHit[]>;
  /** score is a BM25 score (higher = better). */
  readonly fields: (params: FieldSearchParams) => Promise<FieldSearchResult>;
  readonly suggest: (params: SuggestParams) => Promise<SearchSuggestion[]>;
  readonly discover: (params: DiscoverParams) => Promise<DiscoverResult>;
  /** The databank RAG lens (DB5): scope-gated cosine retrieval over `document_chunks`, reading-order
   *  restored. Scope resolves through the injected `resolveActiveDocumentIds` — an empty bank short-circuits
   *  with ZERO embed calls. */
  readonly documents: SearchDocumentsOp<AbortSignal>;
  readonly similarCharacters: SimilarCharactersOp<AbortSignal>;
  readonly similarArt: (params: SimilarArtParams & { readonly signal: AbortSignal }) => Promise<SimilarArtHit[]>;
  /** The unified omnibox dispatch — one query + target + scope → the matching verb's hits, tagged by
   *  `over`. A dispatcher over the siblings; the only new capability is the by-character cross-chat
   *  digest scan (the chat_digest_speakers OR-branch). */
  readonly search: (params: UnifiedSearchParams) => Promise<UnifiedSearchResult>;
  /** Whether the owner's vector search is paused for a rebuild, read from the same generation state it refuses on. */
  readonly spaceStatus: (params: { readonly ownerId: UserId }) => Promise<SearchSpaceStatus>;
}

export type DigestSourceLocator = Pick<
  Extract<CorpusSource, { kind: "digest" }>,
  "chatId" | "generationId" | "scopedCharacterId" | "tier" | "blockIdx" | "contentHash"
>;
export type DigestSourceSpan = Pick<CorpusSource, "seqStart" | "seqEnd" | "messageStartId" | "messageEndId">;
export type DigestCoverageOp = (source: DigestSourceLocator, floorSeq: HistoryFloorSeq | null) => Promise<DigestSourceSpan>;
