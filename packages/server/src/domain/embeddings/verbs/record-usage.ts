// A failed logical invocation may have completed paid batches. Their append survives the failure;
// later concurrently observed batches inherit the settled outcome rather than becoming fake successes.
// A batch reserves its place when it is sent, so rows and their ids follow send order, never provider answer order.

import type { BeginEmbeddingAccounting, EmbeddingAccounting, EmbeddingBatchSlot, EmbeddingInvocationOutcome } from "@orb/contracts/embeddings";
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
    // Each entry settles when its write does and never rejects; the failures are kept for `drain` and `finish` to raise.
    const appends: Promise<void>[] = [];
    const failures: unknown[] = [];
    const raiseFirstFailure = (): void => {
      if (failures.length > 0) {
        throw failures[0];
      }
    };
    // Tracks a write whoever awaits it, so a queued write's failure is kept and never escapes as unhandled.
    const track = (written: Promise<void>): void => {
      appends.push(
        written.then(
          () => undefined,
          (error: unknown) => {
            failures.push(error);
          },
        ),
      );
    };
    const reserve = (): EmbeddingBatchSlot & { readonly write: EmbeddingAccounting["recordBatch"] } => {
      const prior = turn;
      const done = Promise.withResolvers<void>();
      turn = prior.then(() => done.promise);
      let claimed = false;
      const write: EmbeddingAccounting["recordBatch"] = (batch) => {
        claimed = true;
        // An earlier durable-write failure only settles its own append: a different already-observed physical
        // batch is still written, and no provider work repeats.
        return prior.then(() => appendEmbeddingBatch(ctx, invocation, { invocationId, batch, outcome })).finally(done.resolve);
      };
      return {
        write,
        // A queued write has no awaiter, so its failure surfaces through `drain` and `finish`.
        record: (batch): void => {
          track(write(batch));
        },
        release: (): void => {
          if (!claimed) {
            done.resolve();
          }
        },
      };
    };
    return {
      reserveBatch: reserve,
      recordBatch: (batch): Promise<void> => {
        const written = reserve().write(batch);
        track(written);
        return written;
      },
      drain: async (): Promise<void> => {
        await Promise.all(appends);
        raiseFirstFailure();
      },
      finish: async (success): Promise<void> => {
        outcome = success ? "completed" : "failed";
        await Promise.all(appends);
        await settleEmbeddingInvocation(ctx, invocation, invocationId, outcome);
        raiseFirstFailure();
      },
    };
  };
}
