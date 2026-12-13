// The avatar backfill's vocabulary: workload-only, no client and no wire, so it stays in the domain.

import type { CharacterId, UserId } from "@orb/kit/ids";

/** One staged card to (re)link: the character it belongs to + its card PNG bytes + the whole-file hash the
 *  flat `characters` row recorded at import (`importHash`, sha-256). The verb stores the bytes through the
 *  coherence writer, then links ONLY if the stored blob's hash matches this — a mismatch is a corrupt/wrong
 *  staging file, recorded not linked. */
export interface BackfillCard {
  readonly characterId: CharacterId;
  readonly bytes: Uint8Array;
  readonly importHash: string;
}

/** `backfillAvatars` input: the owner whose cards these are + the staged cards + the validate-only switch. */
export interface BackfillParams {
  readonly ownerId: UserId;
  readonly cards: readonly BackfillCard[];
  /** Report what WOULD link without storing bytes or writing the `avatarAssetId` UPDATE. */
  readonly dryRun?: boolean;
  /** Stop before the next store wave; already-started stores finish with their avatar links. */
  readonly signal: AbortSignal;
}

/** `backfillAvatars` outcome: cards scanned, avatars actually (re)linked, and `mismatched` cards whose bytes did not match
 *  their recorded hash — neither stored nor linked. */
export interface BackfillResult {
  readonly scanned: number;
  readonly linked: number;
  readonly mismatched: number;
}
