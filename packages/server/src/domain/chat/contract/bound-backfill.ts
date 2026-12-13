import type { backfillGroupCharacters, backfillMemory } from "../memory/backfill/backfill.ts";
import type { estimateMemoryBackfillCalls } from "../memory/backfill/estimate.ts";
export interface ChatBoundBackfillOps {
  readonly backfill: {
    readonly memory: (args: Parameters<typeof backfillMemory>[1]) => ReturnType<typeof backfillMemory>;
    readonly groupCharacters: (args: Parameters<typeof backfillGroupCharacters>[1]) => ReturnType<typeof backfillGroupCharacters>;
    readonly estimateMemory: (args: Parameters<typeof estimateMemoryBackfillCalls>[1]) => ReturnType<typeof estimateMemoryBackfillCalls>;
  };
}
