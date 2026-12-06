// A failed logical invocation may have completed paid batches. Their append survives the failure;
// later concurrently observed batches inherit the settled outcome rather than becoming fake successes.
// A batch reserves its place when it is sent, so rows and their ids follow send order, never provider answer order.

import type { BeginEmbeddingAccounting, EmbeddingBatchObservation, EmbeddingBatchSlot, EmbeddingInvocationOutcome } from "@orb/contracts/embeddings";
import { batchHandle, databaseForOwner } from "@orb/db/wiring-owner";
import type { EmbeddingAccountingAssemblyContext, EmbeddingAccountingContext } from "../contract/accounting.ts";
import { appendEmbeddingBatch, settleEmbeddingInvocation } from "../persistence/usage-write.ts";

export function createRecordUsage(input: EmbeddingAccountingAssemblyContext): BeginEmbeddingAccounting {
  const ctx: EmbeddingAccountingContext = {
    ...input,
    db: databaseForOwner(input.db),
    applyStatsDelta: (batch, _db, delta) => input.applyStatsDelta(batchHandle(batch), input.db, delta),
  };
  return (invocation) => {
    const invocationId = ctx.newInvocationId();
    let outcome: EmbeddingInvocationOutcome | null = null;
    // Settles once the newest reserved slot, and so every earlier one, has written or been released.
    let turn = Promise.resolve();
    const appends: Promise<void>[] = [];
    const reserve = (): { readonly write: (batch: EmbeddingBatchObservation) => Promise<void>; readonly release: () => void } => {
      const prior = turn;
      const done = Promise.withResolvers<void>();
      turn = prior.then(() => done.promise);
      let claimed = false;
      return {
        write: (batch): Promise<void> => {
          claimed = true;
          // An earlier durable-write failure only settles its own append: a different already-observed physical
          // batch is still written, and no provider work repeats.
          const written = prior.then(() => appendEmbeddingBatch(ctx, invocation, { invocationId, batch, outcome })).finally(done.resolve);
          appends.push(written);
          return written;
        },
        release: (): void => {
          if (!claimed) {
            done.resolve();
          }
        },
      };
    };
    const reserveBatch = (): EmbeddingBatchSlot => {
      const { write, release } = reserve();
      return {
        // Nobody awaits a queued write, so `finish` reports its failure; the handler keeps it from escaping unhandled.
        record: (batch): void => {
          write(batch).catch(() => undefined);
        },
        release,
      };
    };
    return {
      reserveBatch,
      recordBatch: (batch) => reserve().write(batch),
      drain: async (): Promise<void> => {
        await Promise.allSettled(appends);
        await Promise.all(appends);
      },
      finish: async (success): Promise<void> => {
        outcome = success ? "completed" : "failed";
        await Promise.allSettled(appends);
        await settleEmbeddingInvocation(ctx, invocation, invocationId, outcome);
        await Promise.all(appends);
      },
    };
  };
}
