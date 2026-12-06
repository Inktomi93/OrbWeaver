// A failed logical invocation may have completed paid batches. Their append survives the failure;
// later concurrently observed batches inherit the settled outcome rather than becoming fake successes.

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
    let pending = Promise.resolve();
    // Settles when the newest reserved slot has recorded or been released, so each slot's append waits for every
    // earlier one. Rows and their minted ids then follow the order batches were sent, never the order providers answered.
    let turn = Promise.resolve();
    const appends: Promise<void>[] = [];
    const append = (batch: EmbeddingBatchObservation): Promise<void> => {
      const written = pending.then(() => appendEmbeddingBatch(ctx, invocation, { invocationId, batch, outcome }));
      appends.push(written);
      // Recover only the queue, never the caller's append promise: an earlier durable-write failure
      // must not suppress a different already-observed physical batch or repeat provider work.
      pending = written.catch(() => undefined);
      return written;
    };
    const reserveBatch = (): EmbeddingBatchSlot => {
      const prior = turn;
      const done = Promise.withResolvers<void>();
      turn = prior.then(() => done.promise);
      return {
        record: async (batch): Promise<void> => {
          await prior;
          try {
            await append(batch);
          } finally {
            done.resolve();
          }
        },
        release: () => done.resolve(),
      };
    };
    return {
      reserveBatch,
      recordBatch: (batch) => reserveBatch().record(batch),
      finish: async (success): Promise<void> => {
        outcome = success ? "completed" : "failed";
        await pending;
        await settleEmbeddingInvocation(ctx, invocation, invocationId, outcome);
        await Promise.all(appends);
      },
    };
  };
}
