import { tokenProvenanceSchema } from "@orb/contracts/chat";
import { EMBEDDING_CALL_TASKS, EMBEDDING_INVOCATION_OUTCOMES } from "@orb/contracts/embeddings";
import { modalitySchema, providerIdSchema, tokenDetailsSchema, wireSchema } from "@orb/contracts/inference";
import type { EmbeddingCallRow, RetiredSpend, SpendDelta } from "@orb/contracts/stats";
import { estimatedCostSlice, STATS_LIST_MAX_LIMIT } from "@orb/contracts/stats";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { statsBucketStart } from "@orb/kit/stats-tally";
import { z } from "zod";

/** One retired paid sample: the cost on the owner, timeline and model grains it was paid on, never a character or a turn.
 *  @remarks The rebuild folds a `retired-canon` ledger row with this builder, and a retirement keeps exactly these
 *  fields on the live rollups while it subtracts the rest of the canon, so the two writers agree on the kept spend. */
export function retiredCanonSpendDelta(spend: RetiredSpend): SpendDelta {
  const notional = spend.notional ? 1 : 0;
  return {
    ownerId: spend.ownerId,
    characterId: null,
    bucketStart: statsBucketStart(spend.now),
    model: spend.model,
    provider: spend.model === null ? null : spend.provider,
    costUsd: spend.costUsd,
    costSamples: 1,
    ...(notional > 0 ? { notionalCostSamples: notional } : {}),
    ...estimatedCostSlice(spend.costUsd, spend.estimated, spend.model !== null),
    ...(spend.model === null ? {} : { modelCostUsd: spend.costUsd, modelCostSamples: 1, ...(notional > 0 ? { modelNotionalCostSamples: notional } : {}) }),
    lastAt: spend.now,
    now: spend.now,
  };
}

/** How many times a rebuild folds an owner again after a live write moved the canon it folded, before it refuses
 *  with retry later and leaves the live rollups as they are. */
export const STATS_REBUILD_ATTEMPTS = 5;

export const embeddingCallRowSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.embeddingCall),
  task: z.enum(EMBEDDING_CALL_TASKS),
  model: z.string(),
  servedModel: z.string().nullable(),
  provider: providerIdSchema,
  wire: wireSchema,
  connectionLabel: z.string().nullable(),
  inputCount: z.int(),
  inputModalities: z.array(modalitySchema).readonly(),
  totalTokens: z.int().nullable(),
  tokenDetails: tokenDetailsSchema.nullable(),
  costUsd: z.number().nullable(),
  costProvenance: tokenProvenanceSchema,
  outcome: z.enum(EMBEDDING_INVOCATION_OUTCOMES).nullable(),
  at: z.number(),
}) satisfies z.ZodType<EmbeddingCallRow>;

/** The newest-first window of embedding calls a read returns; the same positive, capped limit `byModel` takes. */
export const statsEmbeddingCallsInputSchema = z.strictObject({ limit: z.int().positive().max(STATS_LIST_MAX_LIMIT).optional() }).optional();
