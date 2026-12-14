import type { TokenProvenance } from "@orb/contracts/chat";
import type { CharacterId, UserId } from "@orb/kit/ids";

/** Per-character economics rollup (selected assistant-variant totals, owner-scoped). Absent characters
 *  (no assistant generation) simply don't appear. */
export interface CharacterEconomics {
  readonly characterId: CharacterId;
  /** Output tokens summed over the selected variants — `null` when NOT ONE of them recorded a count.
   *  ABSENT ACCOUNTING IS NOT ZERO: an imported library carries thousands of
   *  real assistant turns whose `tokens_out` was never written, and coalescing that to 0 makes the corpus
   *  surface print "0 tokens returned" beside a four-digit exchange count — a contradiction the reader can
   *  only resolve as a bug. A genuine 0 (the provider reported it) still sums to 0 and stays distinguishable. */
  readonly tokensOut: number | null;
  readonly tokensOutProvenance: TokenProvenance;
}

/** Per-(character, model) economics rollup. `genTimeMs` is the sum of wall-clock durations over
 *  `genSamples` variants carrying both timestamps (so a consumer derives a mean without null-skew). */
export interface CharacterModelEconomics {
  readonly characterId: CharacterId;
  readonly model: string;
  readonly provider: string | null;
  readonly generations: number;
  readonly tokensOut: number | null;
  readonly tokensOutProvenance: TokenProvenance;
  readonly genTimeMs: number;
  readonly genSamples: number;
  readonly costUsd: number | null;
  /** The part of `costUsd` a route's price estimated; `null` exactly when `costUsd` is. */
  readonly estimatedCostUsd: number | null;
}

/** Per-character selected-variant economics, owner-scoped. */
export type CharacterEconomicsOp = (ownerId: UserId) => Promise<CharacterEconomics[]>;

/** Per-(character, model) selected-variant economics, owner-scoped. */
export type CharacterModelEconomicsOp = (ownerId: UserId) => Promise<CharacterModelEconomics[]>;
