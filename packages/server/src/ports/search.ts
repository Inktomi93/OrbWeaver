import type { CharacterCardHit, CorpusSource } from "@orb/contracts/search";
import type { AdmittedFunder, CharacterId } from "@orb/kit/ids";

/** The memory tier grid: the message-index span one digest block `(tier, blockIdx)` covers. The fanOut math
 *  stays one-homed in chat/memory (`resolveTier0Range`); consumers receive the resolver bound over the live
 *  memory config at the entry root and never spell `fanOut` themselves. Tier 0 is the identity range. */
export type Tier0RangeOp = (tier: number, blockIdx: number) => { readonly startIdx: number; readonly endIdx: number };

interface RetrievalFallback<T> {
  readonly empty: T;
  readonly onIndexUnavailable: (() => void) | undefined;
}

/** Runs a retrieval and degrades to the fallback only on an index-unavailable refusal; search owns the verb. */
export type RetrievalDegrade = <T>(run: () => Promise<T>, degraded: RetrievalFallback<T>) => Promise<T>;

/** Seed-vector top-k over the card space, seeded from the stored embedding (not a re-embed). */
export interface SimilarCharactersParams {
  readonly ownerId: AdmittedFunder;
  readonly characterId: CharacterId;
  readonly topN: number;
}

/** `Signal` is the caller's cancel: the seed read resolves the owner's encoder, which can wake a sleeping model. */
export type SimilarCharactersOp<Signal> = (params: SimilarCharactersParams & { readonly signal: Signal }) => Promise<CharacterCardHit[]>;

export interface CorpusSourceState {
  readonly generationFingerprint: string | null;
  readonly contentHash: string | null;
  readonly sourceSpanMatches: boolean;
}

/** Canon readers authorize membership before requesting vector-row identity metadata. */
export type ResolveCorpusSourceState = (source: CorpusSource) => Promise<CorpusSourceState>;
