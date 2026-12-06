import type { messageVariants } from "@orb/db";
import type { CharacterId } from "@orb/kit/ids";

export interface SelectedCostSamples {
  costUsd: number;
  costSamples: number;
  notionalCostSamples: number;
  /** The part of `costUsd` a route's price estimated. */
  estimatedCostUsd: number;
}

export interface SelectedCostMaps {
  readonly models: ReadonlyMap<string, SelectedCostSamples>;
}

type SelectedCostRow = Pick<typeof messageVariants.$inferSelect, "id" | "model" | "provider" | "costUsd" | "costProvenance" | "metadata"> & {
  readonly characterId: CharacterId;
};

export interface SelectedCostAccumulator {
  readonly maps: SelectedCostMaps;
  readonly append: (rows: readonly SelectedCostRow[]) => void;
}
