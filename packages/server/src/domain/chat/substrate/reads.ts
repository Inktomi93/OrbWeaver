import type { FactSource, GenerationRead } from "@orb/contracts/inference";
import { leafAt, WINDOW_KEYS, winnerOf } from "@orb/contracts/inference";

/** The source whose attempt won the window, or `null` when the read recorded none. After {@link windowForPreset} a
 *  preset's number is the `preset-window` attempt, so a surface that names the window's source names the preset. */
export function windowSourceOf(read: GenerationRead): FactSource | null {
  return winnerOf(leafAt(read.leaves, WINDOW_KEYS))?.source ?? null;
}
