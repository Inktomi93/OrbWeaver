// Memory retrieval options and immutable Corpus evidence are shared boundary shapes.
// Cross-domain search ops and their params live here; the other execution params and internal scan rows remain in the server domain contracts.

// The chat-scoped retrieval-mode axis: off | mixA (all tier-0, chronological) | mixB (+vector retrieve)
// | mixC (+rerank) | tiered (consolidation bridge). `contracts/settings`'s memory defaults enum derives
// from this tuple.

import type { AdmittedFunder, AssetId, CharacterId, ChatId, DocumentChunkId, DocumentId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { BlockKey } from "@orb/kit/recall";
import { z } from "zod";
import type { ImageLens } from "../embeddings/index.ts";
import { imageLensSchema } from "../embeddings/index.ts";
import type { CorpusSource } from "./source.ts";
import { corpusSourceSchema } from "./source.ts";

export const MEMORY_RETRIEVAL_MODES = ["off", "mixA", "mixB", "mixC", "tiered"] as const;
export type MemoryRetrievalMode = (typeof MEMORY_RETRIEVAL_MODES)[number];
export const memoryRetrievalModeSchema = z.enum(MEMORY_RETRIEVAL_MODES) satisfies z.ZodType<MemoryRetrievalMode>;

/** ONE RANKED BLOCK as retrieval hands it back across the domain seam — the block's identity plus BOTH
 *  ranking readouts, so a caller that has to EXPLAIN a result (memory's recall trace) is not left
 *  holding an unattributed key. `score` is the CSLS-adjusted rank signal (LOWER = closer, never rendered);
 *  `relevance` is cosine `1 − distance` (HIGHER = closer, the number a surface prints) — the split
 *  `domain/search/contract/results.ts` owns and states in full. Search's own `DigestSearchHit` EXTENDS this
 *  (it adds the source text a prompt assembler needs), so the two can never drift. */
export interface ScoredBlock {
  readonly blockKey: BlockKey;
  readonly score: number;
  readonly relevance: number;
}

/** The cross-domain options `memory.recall` threads into `search.digests`/`search.corpus`. `memory`
 *  builds the egocentric query text itself (pre-call); `search` owns the scan. */
export interface MemoryQueryOptions {
  /** First-class chat-scope — the scan is restricted to this one chat. */
  scope: { chat: ChatId };
  /** The chat HOST — the owner of the digest space this scan reads (vector tasks are owner-scoped: the
   *  entity owner's `embed`/`rerank` bindings define the space and fund the query). */
  ownerId: AdmittedFunder;
  /** The recent-window retrieval query text: `memory` assembles the egocentric (name-prefixed) query
   *  pre-call; `search` embeds + scans it (mixB/mixC). Absent for the non-embedding modes. */
  queryText?: string | undefined;
  /** The active speaker's own witnessed bucket for a within-chat recall. Always a real `CharacterId`,
   *  never `''` or null. Absent for an owner-wide cross-chat scan with no single egocentric POV. */
  scopedCharacterId?: CharacterId | undefined;
  /** The tiered bridge restriction: `memory` computes coverage and passes the surviving block-keys;
   *  `search` scores ONLY these. Absent ⇒ scan the full scoped pool. */
  candidates?: BlockKey[] | undefined;
  mode: MemoryRetrievalMode;
  /** Fold keyword-overlap hits into the kept set even below the cosine floor. */
  keywordMatch: boolean;
  /** Raw-cosine inclusion floor. */
  minScore: number;
  /** The vector candidate pool size for mixB/mixC — the cosine-ranked, floor-passing pool is cut to its top
   *  `retrieveK` (the neo "top retrieveK" retrieval count). In mixC this is the pool the cross-encoder reranks. */
  retrieveK: number;
  /** The mixC rerank cut — after the cross-encoder reorders the retrieved pool, keep the top `rerankTo`. */
  rerankTo: number;
}

export type {
  CorpusDigestSource,
  CorpusSource,
  CorpusSourceOutcome,
  CorpusSourceState,
  MessageWindowCursor,
  MessageWindowTarget,
  ResolveCorpusSourceState,
} from "./source.ts";
export { messageWindowCursorSchema, messageWindowTargetSchema } from "./source.ts";

/** A memory-digest hit as RETRIEVAL returns it — what `memory.recall` assembles a prompt from. EXTENDS the
 *  cross-domain {@link ScoredBlock} (the seam shape `memory`'s injected `searchDigests` op speaks) rather
 *  than re-spelling its three fields: this shape IS that one plus the source text, and the extends clause is
 *  what makes a widened seam fail `tsc` here instead of drifting. */
export interface DigestSearchHit extends ScoredBlock {
  readonly text: string;
}

/**
 * A digest hit plus WHERE IT CAME FROM — the shape a hit takes when it is going to be READ rather than
 * assembled into a prompt (the unified `digests` branch). A row without it rendered as a bare `Chat 2y1mf5`
 * id slice because the wire carried nothing else nameable.
 *
 * It is a separate shape on purpose: `recall` calls the `digests` verb dozens of times a turn and renders
 * nothing, so paying two display joins there would buy a prompt assembler two strings it throws away.
 *
 * `chatTitle` is the room's AUTHORED title, empty-normalized to null; `scopedCharacterName` is the digest's
 * scoped-producer character — the CAST rung of the client's ONE title chain (`deriveChatTitle`), so an
 * unnamed room reads as the character whose memory it is instead of an id slice. Either is null when the row
 * vanished between the scan and the display join. NO timestamp: a digest row carries no time of its own, and
 * `chats.updatedAt` is when the ROOM was last touched rather than when the moment happened — a moment-level
 * stamp arrives with the moment artifact, not from a column that would read as a lie.
 */
export interface DigestSourceHit extends DigestSearchHit {
  readonly source: Extract<CorpusSource, { kind: "digest" }>;
  readonly chatTitle: string | null;
  readonly scopedCharacterName: string | null;
}

/** One evidence segment inside a discovery character hit — a verbatim lived-scene block matching the query.
 *  `chatTitle` is the room's authored title (null when unnamed — the client falls back through
 *  `deriveChatTitle` to the hit's own character), so the evidence group names a room instead of `Chat gr10xx`. */
export interface DiscoverSegment {
  readonly source: Extract<CorpusSource, { kind: "segment" }>;
  readonly chatId: ChatId;
  readonly snippet: string;
  readonly score: number;
  readonly relevance: number;
  readonly chatTitle: string | null;
}

/** score is the raw cosine distance, not CSLS-adjusted — hub_score inverts a cross-modal ranking so the
 *  verb deliberately omits it. */
export interface ImageSearchHit {
  readonly assetId: AssetId;
  /** The matched blob's CAS hash — an image result has to be able to SHOW the image.
   *  Projected off the `assets` row the scan already joins for the owner belt. */
  readonly hash: string;
  /** The current owned character wearing this asset, or null for an unattached asset detail. */
  readonly characterId: CharacterId | null;
  readonly characterName: string | null;
  readonly score: number;
  readonly relevance: number;
  readonly lens: ImageLens;
  readonly caption: string | null;
}

export interface SearchHit {
  readonly characterId: CharacterId;
  readonly score: number;
  /** Carried here because `findCharacters` layers display over THIS hit — the raw distance dies inside knn
   *  otherwise, and a card row could then only render the clamped score. */
  readonly relevance: number;
}

/** A findCharacters hit — a {@link SearchHit} enriched with distilled card facets + the avatar CAS key. */
export interface CharacterCardHit {
  readonly characterId: CharacterId;
  readonly score: number;
  readonly relevance: number;
  readonly name: string;
  readonly avatarHash: string | null;
  readonly genre: string | null;
  readonly tone: string | null;
  readonly elevatorPitch: string | null;
}

/** A block that survived the joint digest+segment rerank, block-level dedupe, and content-hash collapse. */
export interface CorpusHit {
  readonly source: CorpusSource;
  readonly chatTitle: string | null;
  readonly relevance: number;
  readonly score: number;
  readonly text: string;
}

/** score is the BM25 score (higher = better) — the lexical surface's own unit, never mixed with CSLS. The
 *  name and avatar are read with the hit, so a hit names its card whatever page of the library it sits on. */
export interface FieldSearchHit {
  readonly characterId: CharacterId;
  readonly score: number;
  readonly name: string;
  readonly avatarHash: string | null;
}

export interface FieldSearchResult {
  readonly hits: readonly FieldSearchHit[];
  readonly coverage: {
    readonly requestLimit: number;
    readonly indexedCharacters: number;
    readonly matchingCharacters: number;
  };
}

export interface SearchSuggestion {
  readonly suggestion: string;
}

// A group-scene block credits every co-star present in it, so one segment can be evidence for several characters.
interface DiscoverCharacter {
  readonly characterId: CharacterId;
  readonly score: number;
  readonly relevance: number;
  readonly name: string;
  readonly avatarHash: string | null;
  readonly genre: string | null;
  readonly tone: string | null;
  readonly elevatorPitch: string | null;
  readonly matchCount: number;
  readonly segments: readonly DiscoverSegment[];
}

/** Character credit and uncredited transcript evidence remain separate; no synthetic character identity. */
export interface DiscoverResult {
  readonly hits: readonly DiscoverCharacter[];
  readonly standaloneSegments: readonly DiscoverSegment[];
}

/** CSLS applies here (same-space image↔image), unlike the cross-modal images verb which skips it. */
export interface SimilarArtHit {
  readonly characterId: CharacterId;
  readonly relevance: number;
  readonly name: string;
  readonly avatarHash: string | null;
}

/** The scope a document search runs over: one chat's active documents, or an owner's whole bank. */
type DocumentSearchScope = { readonly chatId: ChatId } | { readonly ownerId: UserId };

/** The databank scope-junction resolver, injected into search at the composition root. The union SQL has one
 *  home in the databank domain, so search never re-implements it. */
export type ResolveActiveDocumentIdsOp = (scope: DocumentSearchScope) => Promise<readonly DocumentId[]>;

/** The memory tier grid: the message-index span one digest block `(tier, blockIdx)` covers. The fanOut math
 *  stays one-homed in chat/memory (`resolveTier0Range`); consumers receive the resolver bound over the live
 *  memory config at the entry root and never spell `fanOut` themselves. Tier 0 is the identity range. */
export type Tier0RangeOp = (tier: number, blockIdx: number) => { readonly startIdx: number; readonly endIdx: number };

/** One databank chunk hit. `score` is the CSLS-adjusted retrieval score
 *  (LOWER = closer), preserved even when rerank reordered the list. `documentName` is joined from
 *  `documents` for the `# {name}` provenance header the slot renders; `contentHash` is the collapse key. */
export interface DocumentChunkHit {
  readonly documentId: DocumentId;
  readonly documentName: string;
  readonly chunkId: DocumentChunkId;
  readonly content: string;
  /** The chunk's span in the document's extracted text, end exclusive. */
  readonly charStart: number;
  readonly charEnd: number;
  readonly score: number;
}

/** The unified search() result — discriminated by `over` (the {@link SearchTarget}), each branch carrying
 *  the underlying verb's hit shape. Exhaustive: a new SearchTarget without a branch here fails `tsc` at the
 *  dispatch's `assertNever`. */
interface SearchCoverage {
  readonly requestLimit: number;
  readonly candidateLimit: number;
  readonly evidencePerCharacter: number | null;
  readonly reranked: boolean;
}

/** Why semantic search could not serve: the owner's first index is building, the index is moving to a new embedding
 *  model, a built-in model is downloading, or the embedding model failed or is not bound. */
export const SEARCH_FALLBACK_CAUSES = ["indexing", "reindexing", "downloading", "unavailable"] as const;
export type SearchFallbackCause = (typeof SEARCH_FALLBACK_CAUSES)[number];

/** The unified search targets whose hits are cards, so the lexical card index can answer them. */
export const KEYWORD_SEARCH_TARGETS = ["entities", "characters"] as const satisfies readonly SearchTarget[];
type KeywordSearchTarget = (typeof KEYWORD_SEARCH_TARGETS)[number];

/** A unified search answered from the lexical card index because semantic search could not serve. Partial by design:
 *  `cause` tells the reader why, and the next search after the cause clears is semantic again. */
export interface KeywordSearchResult {
  readonly retrieval: "keyword";
  readonly over: KeywordSearchTarget;
  readonly cause: SearchFallbackCause;
  readonly hits: readonly FieldSearchHit[];
  readonly coverage: FieldSearchResult["coverage"];
}

/** A semantic answer carries no `retrieval` key, so its wire shape is the one the published corpus captured. */
type SemanticSearchResult = UnifiedSearchRows & { readonly coverage: SearchCoverage; readonly retrieval?: never };

export type UnifiedSearchResult = SemanticSearchResult | KeywordSearchResult;

export type UnifiedSearchRows =
  | { readonly over: "entities"; readonly hits: readonly SearchHit[] }
  | { readonly over: "characters"; readonly hits: readonly CharacterCardHit[] }
  | ({ readonly over: "discover" } & DiscoverResult)
  | { readonly over: "digests"; readonly hits: readonly DigestSourceHit[] }
  | { readonly over: "corpus"; readonly hits: readonly CorpusHit[] }
  | { readonly over: "images"; readonly hits: readonly ImageSearchHit[] }
  | { readonly over: "documents"; readonly hits: readonly DocumentChunkHit[] };

const [segmentSource, digestSource] = corpusSourceSchema.options;
const strictSegmentSource = segmentSource.strict();
const strictDigestSource = digestSource.strict();
const strictCorpusSource = z.discriminatedUnion("kind", [strictSegmentSource, strictDigestSource]);

const blockKeySchema = z.strictObject({
  chatId: typeIdSchema(ID_PREFIX.chat),
  tier: z.number(),
  blockIdx: z.number(),
  scopedCharacterId: typeIdSchema(ID_PREFIX.character),
}) satisfies z.ZodType<BlockKey>;

const scoredBlockSchema = z.strictObject({
  blockKey: blockKeySchema,
  score: z.number(),
  relevance: z.number(),
}) satisfies z.ZodType<ScoredBlock>;

const digestSearchHitSchema = scoredBlockSchema.extend({ text: z.string() }) satisfies z.ZodType<DigestSearchHit>;
const digestSourceHitSchema = digestSearchHitSchema.extend({
  source: strictDigestSource,
  chatTitle: z.string().nullable(),
  scopedCharacterName: z.string().nullable(),
}) satisfies z.ZodType<DigestSourceHit>;

const discoverSegmentSchema = z.strictObject({
  source: strictSegmentSource,
  chatId: typeIdSchema(ID_PREFIX.chat),
  snippet: z.string(),
  score: z.number(),
  relevance: z.number(),
  chatTitle: z.string().nullable(),
}) satisfies z.ZodType<DiscoverSegment>;

const imageSearchHitSchema = z.strictObject({
  assetId: typeIdSchema(ID_PREFIX.asset),
  hash: z.string(),
  characterId: typeIdSchema(ID_PREFIX.character).nullable(),
  characterName: z.string().nullable(),
  score: z.number(),
  relevance: z.number(),
  lens: imageLensSchema,
  caption: z.string().nullable(),
}) satisfies z.ZodType<ImageSearchHit>;

const searchHitSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  score: z.number(),
  relevance: z.number(),
}) satisfies z.ZodType<SearchHit>;

const characterCardHitSchema = searchHitSchema.extend({
  name: z.string(),
  avatarHash: z.string().nullable(),
  genre: z.string().nullable(),
  tone: z.string().nullable(),
  elevatorPitch: z.string().nullable(),
}) satisfies z.ZodType<CharacterCardHit>;

const corpusHitSchema = z.strictObject({
  source: strictCorpusSource,
  chatTitle: z.string().nullable(),
  relevance: z.number(),
  score: z.number(),
  text: z.string(),
}) satisfies z.ZodType<CorpusHit>;

const fieldSearchHitSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  score: z.number(),
  name: z.string(),
  avatarHash: z.string().nullable(),
}) satisfies z.ZodType<FieldSearchHit>;

export const fieldSearchResultSchema = z.strictObject({
  hits: z.array(fieldSearchHitSchema).readonly(),
  coverage: z.strictObject({ requestLimit: z.number(), indexedCharacters: z.number(), matchingCharacters: z.number() }),
}) satisfies z.ZodType<FieldSearchResult>;

export const searchSuggestionSchema = z.strictObject({ suggestion: z.string() }) satisfies z.ZodType<SearchSuggestion>;

const discoverCharacterSchema = characterCardHitSchema.extend({
  matchCount: z.number(),
  segments: z.array(discoverSegmentSchema).readonly(),
}) satisfies z.ZodType<DiscoverCharacter>;

const discoverResultSchema = z.strictObject({
  hits: z.array(discoverCharacterSchema).readonly(),
  standaloneSegments: z.array(discoverSegmentSchema).readonly(),
}) satisfies z.ZodType<DiscoverResult>;

export const similarArtHitSchema = searchHitSchema.omit({ score: true }).extend({
  name: z.string(),
  avatarHash: z.string().nullable(),
}) satisfies z.ZodType<SimilarArtHit>;

const documentChunkHitSchema = z.strictObject({
  documentId: typeIdSchema(ID_PREFIX.document),
  documentName: z.string(),
  chunkId: typeIdSchema(ID_PREFIX.documentChunk),
  content: z.string(),
  charStart: z.int().nonnegative(),
  charEnd: z.int().nonnegative(),
  score: z.number(),
}) satisfies z.ZodType<DocumentChunkHit>;

const searchCoverageSchema = z.strictObject({
  requestLimit: z.number(),
  candidateLimit: z.number(),
  evidencePerCharacter: z.number().nullable(),
  reranked: z.boolean(),
}) satisfies z.ZodType<SearchCoverage>;

const unifiedSearchRowsSchema = z.discriminatedUnion("over", [
  z.strictObject({ over: z.literal("entities"), hits: z.array(searchHitSchema).readonly() }),
  z.strictObject({ over: z.literal("characters"), hits: z.array(characterCardHitSchema).readonly() }),
  discoverResultSchema.extend({ over: z.literal("discover") }),
  z.strictObject({ over: z.literal("digests"), hits: z.array(digestSourceHitSchema).readonly() }),
  z.strictObject({ over: z.literal("corpus"), hits: z.array(corpusHitSchema).readonly() }),
  z.strictObject({ over: z.literal("images"), hits: z.array(imageSearchHitSchema).readonly() }),
  z.strictObject({ over: z.literal("documents"), hits: z.array(documentChunkHitSchema).readonly() }),
]) satisfies z.ZodType<UnifiedSearchRows>;

const [entitiesRows, charactersRows, discoverRows, digestRows, corpusRows, imageRows, documentRows] = unifiedSearchRowsSchema.options;
const searchCoverageFields = { coverage: searchCoverageSchema };
// The retrieval-surface axis the unified `search()` dispatches over — one member per underlying verb.
//  A new member fails `tsc` at the `UnifiedSearchResult` union + the exhaustive dispatch (no inline
//  re-declaration; `SEARCH_TARGETS` is the one home).
export const SEARCH_TARGETS = ["entities", "characters", "discover", "digests", "corpus", "images", "documents"] as const;
export type SearchTarget = (typeof SEARCH_TARGETS)[number];

const keywordSearchResultSchema = z.strictObject({
  retrieval: z.literal("keyword"),
  over: z.enum(KEYWORD_SEARCH_TARGETS),
  cause: z.enum(SEARCH_FALLBACK_CAUSES),
  hits: fieldSearchResultSchema.shape.hits,
  coverage: fieldSearchResultSchema.shape.coverage,
}) satisfies z.ZodType<KeywordSearchResult>;
export const unifiedSearchResultSchema: z.ZodType<UnifiedSearchResult> = z.union([
  keywordSearchResultSchema,
  z.discriminatedUnion("over", [
    entitiesRows.extend(searchCoverageFields),
    charactersRows.extend(searchCoverageFields),
    discoverRows.extend(searchCoverageFields),
    digestRows.extend(searchCoverageFields),
    corpusRows.extend(searchCoverageFields),
    imageRows.extend(searchCoverageFields),
    documentRows.extend(searchCoverageFields),
  ]),
]);

/** Whether the owner's vector search is paused for an embedding build: a target moved and its scopes have not all
 *  completed on the new generation, so vector retrieval cannot serve. `embed` and `imageEmbed` say which target is
 *  moving; `paused` is either. */
export const searchSpaceStatusSchema = z.strictObject({ paused: z.boolean(), embed: z.boolean(), imageEmbed: z.boolean() });

/** The refusal reason a vector search answers while the owner's first index builds. */
export const SEARCH_SPACE_INDEXING = "search_space_indexing";

/** The refusal reason a vector search answers while the owner's index is moving to a new embedder. */
export const SEARCH_SPACE_REINDEXING = "search_space_reindexing";

/** The refusal reason a vector search answers while a built-in model it needs is still downloading. */
export const SEARCH_MODEL_DOWNLOADING = "search_model_downloading";

/** The refusal reason a vector search answers when the embedding model failed or no embedding model is bound. */
export const SEARCH_MODEL_UNAVAILABLE = "search_model_unavailable";

/** The refusal a unified search target with no keyword index answers for each fallback cause. */
export const SEARCH_FALLBACK_REASONS = {
  indexing: SEARCH_SPACE_INDEXING,
  reindexing: SEARCH_SPACE_REINDEXING,
  downloading: SEARCH_MODEL_DOWNLOADING,
  unavailable: SEARCH_MODEL_UNAVAILABLE,
} as const satisfies Record<SearchFallbackCause, string>;
export type SearchSpaceStatus = z.infer<typeof searchSpaceStatusSchema>;

export interface CorpusParams {
  readonly ownerId: AdmittedFunder;
  readonly queryText: string;
  readonly mode: MemoryQueryOptions["mode"];
  readonly minScore: number;
}
/** Optional per-call observations for digest and document retrieval. The search remains useful when the reranker is
 * unavailable, but its owner must surface that honest degrade on the chat warning bus. A document search without
 * them stays strict: its rerank failure refuses the call. */
export interface DigestSearchEvents {
  readonly onRerankUnavailable: () => void;
  /** Told once, before the retrieval waits out a built-in model's download, so the waiting person can be shown it. */
  readonly onModelDownloading?: (() => void) | undefined;
}
interface RetrievalFallback<T> {
  readonly empty: T;
  readonly onIndexUnavailable: (() => void) | undefined;
}

/** Runs a retrieval and degrades to the fallback only on an index-unavailable refusal; search owns the verb. */
export type RetrievalDegrade = <T>(run: () => Promise<T>, degraded: RetrievalFallback<T>) => Promise<T>;

/** WHERE a unified search runs. `owner` = the whole corpus (all the user's cards/chats); `chat` = one
 *  authorized chat; `character` = this character ACROSS ALL the owner's chats — the membership-widened
 *  scope (D16) that credits co-star blocks via the `chat_digest_speakers` OR-branch, not just the digests
 *  the character egocentrically produced. Single importable union — never re-declared inline. */
export type SearchScope =
  | { readonly kind: "owner" }
  | { readonly kind: "chat"; readonly chatId: ChatId }
  | { readonly kind: "character"; readonly characterId: CharacterId };

/** Ranked digest hits, each carrying its block key. */
export type SearchDigestHitsOp<Signal> = (
  params: MemoryQueryOptions & { readonly signal: Signal },
  events?: DigestSearchEvents | undefined,
) => Promise<DigestSearchHit[]>;

export type SearchCorpusHitsOp<Signal> = (params: CorpusParams & { readonly signal: Signal }) => Promise<CorpusHit[]>;

/** The databank RAG lens. `scope` is the injected-resolver argument shape: a chat turn resolves host-global ∪
 *  chat-attached documents (host-only v1); an ad-hoc personal search is over the owner's whole bank. `k`,
 *  `minScore` and `rerank` default to the shipped values when the caller omits them. */
export interface DocumentSearchParams {
  readonly scope: DocumentSearchScope;
  /** The OWNER of the document space (the chat host on a chat scope, the caller on a personal one) — their
   *  `embed`/`rerank` bindings define the space and fund the query. */
  readonly ownerId: AdmittedFunder;
  readonly queryText: string;
  readonly k?: number | undefined;
  readonly minScore?: number | undefined;
  readonly rerank?: boolean | undefined;
}

/** Seed-vector top-k over the card space, seeded from the stored embedding (not a re-embed). */
export interface SimilarCharactersParams {
  readonly ownerId: AdmittedFunder;
  readonly characterId: CharacterId;
  readonly topN: number;
}

/** The `search.documents` lens: scope-gated cosine retrieval over `document_chunks`, reading-order restored. */
export type SearchDocumentsOp<Signal> = (
  params: DocumentSearchParams & { readonly signal: Signal },
  events?: DigestSearchEvents | undefined,
) => Promise<DocumentChunkHit[]>;

/** `Signal` is the caller's cancel: the seed read resolves the owner's encoder, which can wake a sleeping model. */
export type SimilarCharactersOp<Signal> = (params: SimilarCharactersParams & { readonly signal: Signal }) => Promise<CharacterCardHit[]>;
export { corpusSourceSchema } from "./source.ts";

// The `search.suggest` autocomplete page CEILING, enforced at the transport trust boundary (the
//  `CHARACTER_LIST_MAX_LIMIT` precedent) — an over-bound ask is a BAD_REQUEST rather than an unbounded
//  suggestion fetch. Clients ask ≤ 8.
const SEARCH_SUGGEST_MAX_LIMIT = 100;

/** The `topN` CEILING for the vector-search verbs (`search.search`, `search.fields`, `search.similarArt` /
 *  `similarCharacters`), enforced at the transport trust boundary. Same unbounded-fetch class as a `limit` field — a
 *  top-N over a growing embedding corpus — just spelled `topN`; an over-bound ask is a BAD_REQUEST rather
 *  than an unbounded ranked fetch. Clients ask ≤ 20. */
export const SEARCH_TOP_N_MAX = 200;

const searchScopeInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("owner") }),
  z.strictObject({
    kind: z.literal("chat"),
    chatId: typeIdSchema(ID_PREFIX.chat),
  }),
  z.strictObject({ kind: z.literal("character"), characterId: typeIdSchema(ID_PREFIX.character) }),
]) satisfies z.ZodType<SearchScope>;

const similarCharactersInput = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  topN: z.int().positive().max(SEARCH_TOP_N_MAX),
});

export const unifiedSearchInputSchema = z.strictObject({
  query: z.string().min(1),
  topN: z.int().positive().max(SEARCH_TOP_N_MAX),
  over: z.enum(SEARCH_TARGETS),
  scope: searchScopeInputSchema,
  rerank: z.boolean().optional(),
  lens: imageLensSchema.optional(),
});

export const fieldSearchInputSchema = z.strictObject({ query: z.string().min(1), topN: z.int().positive().max(SEARCH_TOP_N_MAX) });

export const searchSuggestInputSchema = z.strictObject({ query: z.string().min(1), limit: z.int().positive().max(SEARCH_SUGGEST_MAX_LIMIT) });

export const similarArtInputSchema = similarCharactersInput.extend({
  lens: imageLensSchema.optional(),
});
