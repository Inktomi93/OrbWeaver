import type { StoreGenerationReceipt } from "@orb/contracts/embeddings";
import type { AdmittedFunder, CharacterId, UserId } from "@orb/kit/ids";

/** Embed a character card's text. Unique key: `(characterId, model)`; `ownerId` funds its vector space. */
export interface CardTextStoreInput {
  readonly lens: "card-text";
  readonly ownerId: AdmittedFunder;
  readonly characterId: CharacterId;
  readonly content: string;
  readonly model: string;
  /** Re-embed even when the stored `content_hash` matches. */
  readonly force?: boolean | undefined;
}

/** noop = content_hash unchanged, no re-embed/write happened; written = a fresh insert or hash-changed update landed. */
interface StoreResultFields {
  readonly outcome: "noop" | "written";
  /** The concrete space of the row that satisfied this write (provider-stamped for a write). */
  readonly model: string;
}

export type StoreResult = StoreResultFields & StoreGenerationReceipt;

/** The primary vector tables the embeddings domain owns — the single registry all callers derive from.
 *  `document_chunks` is the 5th table, so the model-change purge and hub-score seams cover it uniformly. */
const VECTOR_TABLES = ["character_embeddings", "image_embeddings", "chat_digests", "chat_segments", "document_chunks"] as const;
export type VectorTable = (typeof VECTOR_TABLES)[number];

/** One row's CSLS hub score to persist, keyed by the vector row id and its model. */
export interface HubScoreUpdate {
  readonly id: string;
  readonly model: string;
  readonly hubScore: number;
}

/** `writeHubScores` input — the only non-`store` UPDATE surface (the chunk-reclaim DELETEs are the
 *  other non-`store` writes), and the only path that touches `hub_score`. `discovery` computes, this stores. */
export interface WriteHubScoresParams {
  readonly table: VectorTable;
  readonly updates: readonly HubScoreUpdate[];
}

/** The discovery → embeddings seam: takes pre-computed scores. */
export type WriteHubScoresOp = (params: WriteHubScoresParams) => Promise<void>;

/** Every stored embedding target in the enumeration scope as one comparable string; any target move changes it. */
export type TargetSnapshotOp = (enumerationScope: UserId | null) => Promise<string>;
