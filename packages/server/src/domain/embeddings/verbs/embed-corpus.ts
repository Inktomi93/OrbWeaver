// verb: embedCorpus — bulk text catch-up sweep, driven by the embed-corpus workload. Enumerates characters
// and routes each through the one write path (store). Resumable via store's content_hash short-circuit
// (force bypasses it); cooperative abort between items and at the embed's wait on the model, every completed
// item durable + idempotent; an embed failure (an abort mid-embed included) propagates so the rerun resumes.
//
// This is the REINDEX half of purge+reindex. The purge already happened when the owner's target moved to a
// new generation (`persistence/space-state.ts` `switchTargetGeneration`), so this sweep only refills the
// cards. A complete sweep records the `cards` scope's completion per owner (vector tasks are owner-scoped,
// §7.5); an aborted one records nothing, leaves a partial new-generation index, and the rerun finishes it.

import type { EmbedPassResult, StoreResult } from "@orb/contracts/embeddings";
import { admitFunder } from "@orb/contracts/identity";
import type { AdmittedFunder, CharacterId, UserId } from "@orb/kit/ids";
import { GenerationSupersededError } from "#primitives/embedding-generation";
import type { EmbedPassParams } from "../contract/params.ts";
import type { EmbeddingsContext, EmbeddingsService } from "../contract/service.ts";
import { completeGenerationScope, resolveTargetGeneration } from "../persistence/generation.ts";
import { requireTaskModel } from "../substrate/task-model.ts";

interface CardSweep {
  readonly force: boolean | undefined;
  readonly signal: AbortSignal;
  readonly receipts: Map<AdmittedFunder, StoreResult>;
  /** The sweep's enabled read, resolved once per owner: the owner as a funder, or `null` when disabled. */
  readonly admittedOwner: (ownerId: UserId) => Promise<AdmittedFunder | null>;
}

/** One card's sweep step: no text or no owner/embed binding ⇒ skipped (a card whose owner has no `embed`
 *  connection is not embedded in anyone else's space — vector tasks are owner-scoped, §7.5). A disabled owner's
 *  card is skipped too, as a departed account's would be: it stays un-indexed, so the next sweep embeds it. */
async function embedOneCard(
  ctx: EmbeddingsContext,
  deps: { readonly store: EmbeddingsService["store"] },
  characterId: CharacterId,
  sweep: CardSweep,
): Promise<"written" | "skipped"> {
  const text = await ctx.loadCardText(characterId);
  if (text === undefined || text.length === 0) {
    return "skipped";
  }
  const storedOwnerId = await ctx.loadCharacterOwner(characterId);
  const cardOwnerId = storedOwnerId === null ? null : await sweep.admittedOwner(storedOwnerId);
  if (cardOwnerId === null) {
    return "skipped";
  }
  const embedModel = await requireTaskModel(ctx, cardOwnerId, sweep.signal);
  if (embedModel === null) {
    return "skipped";
  }
  const result = await deps.store({
    lens: "card-text",
    ownerId: cardOwnerId,
    characterId,
    content: text,
    model: embedModel,
    force: sweep.force,
    signal: sweep.signal,
  });
  const prior = sweep.receipts.get(cardOwnerId);
  if (prior !== undefined && prior.generationId !== result.generationId) {
    throw new GenerationSupersededError(cardOwnerId, "card");
  }
  sweep.receipts.set(cardOwnerId, result);
  return result.outcome === "written" ? "written" : "skipped";
}

export function createEmbedCorpus(ctx: EmbeddingsContext, deps: { readonly store: EmbeddingsService["store"] }): EmbeddingsService["embedCorpus"] {
  return async ({ force, signal, ownerId, onProgress }: EmbedPassParams): Promise<EmbedPassResult> => {
    let embedded = 0;
    let skipped = 0;
    // Every owner the sweep resolved, with the space it embedded into — the purge set.
    const receipts = new Map<AdmittedFunder, StoreResult>();
    const admitted = new Map<UserId, Promise<AdmittedFunder | null>>();
    const admittedOwner = (cardOwnerId: UserId): Promise<AdmittedFunder | null> =>
      admitted.getOrInsertComputed(cardOwnerId, () => admitFunder(ctx.isAccountEnabled, cardOwnerId));
    const characterIds = await ctx.listCharacterIds(ownerId);
    for (const characterId of characterIds) {
      if (signal.aborted) {
        break;
      }
      if ((await embedOneCard(ctx, deps, characterId, { force, signal, receipts, admittedOwner })) === "written") {
        embedded += 1;
      } else {
        skipped += 1;
      }
      onProgress?.(embedded + skipped, characterIds.length);
    }
    // Only a complete sweep may claim the `cards` scope; an aborted one leaves the space moving.
    if (!signal.aborted) {
      await completeCardSweep(ctx, ownerId === null ? null : await admittedOwner(ownerId), receipts);
    }
    return { embedded, skipped };
  };
}

// `ownerId` is the narrowed sweep's owner, admitted; `null` for a bulk sweep or a disabled owner, whose space no
// generation resolve may touch.
async function completeCardSweep(ctx: EmbeddingsContext, ownerId: AdmittedFunder | null, receipts: ReadonlyMap<AdmittedFunder, StoreResult>): Promise<void> {
  for (const [spaceOwnerId, receipt] of receipts) {
    const generation = await resolveTargetGeneration(ctx, spaceOwnerId, "embed");
    if (generation.id === receipt.generationId && generation.epoch === receipt.generationEpoch) {
      await completeGenerationScope(ctx, { ownerId: spaceOwnerId, scope: "cards", generation });
    }
  }
  if (ownerId !== null && !receipts.has(ownerId)) {
    await completeGenerationScope(ctx, { ownerId, scope: "cards", generation: await resolveTargetGeneration(ctx, ownerId, "embed") });
  }
}
