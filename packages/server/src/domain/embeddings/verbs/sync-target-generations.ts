// verb: syncTargetGenerations — move an owner's stored targets to what their vector bindings resolve to now. The
// stored target, not the previous binding, is what a re-point is measured against: re-binding the encoder the
// target already names moves nothing, and a move queues its rebuild through the resolver's own trigger.

import type { EmbeddingTask, WidthProbe } from "@orb/contracts/embeddings";
import { admitFunder } from "@orb/contracts/identity";
import type { EmbedTargetRefusal, SpaceMove, UserConnection } from "@orb/contracts/inference";
import { isGuessed, leafAt } from "@orb/contracts/inference";
import { ProviderError } from "@orb/inference";
import type { AdmittedFunder, EmbedGenerationId, UserId } from "@orb/kit/ids";
import { getLog } from "#foundation/observability";
import { isUnresolvableBinding } from "#primitives/embedding-generation";
import type { PreviewTargetMoveOp, UnmovedTargetKind } from "#src/ports/connection.needs.ts";
import type { EmbeddingsContext, EmbeddingsService } from "../contract/service.ts";
import { resolveImageSpace } from "../substrate/task-model.ts";
import { widthMismatchOf } from "../substrate/width-mismatch.ts";

/** One target the sync may move: its task, and the role its vectors are embedded through. */
interface SyncTarget {
  readonly task: EmbeddingTask;
  readonly via: EmbeddingTask;
}

type Proof =
  | { readonly kind: "move"; readonly generationId: EmbedGenerationId; readonly spaceMove: SpaceMove }
  | { readonly kind: UnmovedTargetKind }
  | { readonly kind: "refused"; readonly refusal: EmbedTargetRefusal };

/**
 * Probe one target's move before anything moves. A width the encoder does not make is the refusal the waiting write
 * reports, and so is an embedder that does not answer or refuses the row's key: an unchecked width is never accepted. An unresolvable binding
 * skips the target (its first write after it can resolve moves it). A preview whose stored row cannot fund the probe
 * yet answers the move unprobed (`at-write`); a landing proof always probes, so the write that funds it is checked.
 */
async function prove(
  ctx: EmbeddingsContext,
  ownerId: AdmittedFunder,
  target: SyncTarget,
  call: { readonly signal: AbortSignal; readonly previewConnection?: UserConnection; readonly widthProbe: WidthProbe },
): Promise<Proof> {
  let truncatable = false;
  let assumed = false;
  try {
    const move = await ctx.generations.pendingTargetMove({ ownerId, ...target, previewConnection: call.previewConnection, signal: call.signal });
    if (!move.moves) {
      return { kind: "skip" };
    }
    const { capability, facts } = move.connection;
    truncatable = capability.kind === "embedding" && capability.embedding.mrl;
    assumed = facts.kind === "embedding" && isGuessed(leafAt(facts.leaves, ["dims"]));
    if (call.widthProbe === "now") {
      await ctx.generations.probeWidth(move.connection, target.via, move.dims, call.signal);
    }
    return { kind: "move", generationId: move.id, spaceMove: move.spaceMove };
  } catch (error) {
    const width = widthMismatchOf(error);
    if (width !== null) {
      return { kind: "refused", refusal: { kind: "width", ...width, truncatable, assumed } };
    }
    if (isUnresolvableBinding(error)) {
      return { kind: "unresolved" };
    }
    const refusal = probeRefusal(ctx, error, { ownerId, task: target.task });
    if (refusal === null) {
      throw error;
    }
    return { kind: "refused", refusal };
  }
}

/** The refusal a failed width probe becomes, or `null` for a failure that is not the probe's answer. The provider's
 *  own failure is logged here. */
function probeRefusal(ctx: EmbeddingsContext, error: unknown, scope: { readonly ownerId: UserId; readonly task: EmbeddingTask }): EmbedTargetRefusal | null {
  if (!(error instanceof ProviderError)) {
    return null;
  }
  if (error.kind === "auth_failed") {
    getLog(ctx.logger).warn({ err: error, ...scope }, "embeddings: a re-point's width probe was refused its key; the write is refused");
    return { kind: "auth" };
  }
  getLog(ctx.logger).warn({ err: error, ...scope }, "embeddings: a re-point's width probe got no answer; the write is refused");
  return { kind: "unreachable" };
}

export function createPreviewTargetMove(ctx: EmbeddingsContext): PreviewTargetMoveOp<AbortSignal> {
  return async ({ ownerId, task, via, connection, signal, widthProbe }) =>
    await prove(ctx, ownerId, { task, via }, { signal, previewConnection: connection, widthProbe });
}

export function createSyncTargetGenerations(ctx: EmbeddingsContext): EmbeddingsService["syncTargetGenerations"] {
  return async (storedOwnerId: UserId): Promise<EmbedTargetRefusal | null> => {
    // A move probes the owner's encoder, so a disabled owner's targets stay where they are, as a departed owner's would.
    const ownerId = await admitFunder(ctx.isAccountEnabled, storedOwnerId);
    if (ownerId === null) {
      return null;
    }
    // Runs inside the owner's write queue, which must prove every target before it moves any; no request cancel may
    // stop it half-proved, and each resolve keeps its own deadline.
    const signal = new AbortController().signal;
    const image = await resolveImageSpace(ctx, ownerId, signal).catch((error: unknown) => {
      if (isUnresolvableBinding(error)) {
        return null;
      }
      throw error;
    });
    const targets: SyncTarget[] = [{ task: "embed", via: "embed" }, ...(image === null ? [] : [{ task: "imageEmbed" as const, via: image.via }])];
    // Every move is proved before any is made: a switch purges the old index, so a refusal must find both untouched.
    const proofs: { readonly target: SyncTarget; readonly proof: Proof }[] = [];
    for (const target of targets) {
      const proof = await prove(ctx, ownerId, target, { signal, widthProbe: "now" });
      if (proof.kind === "refused") {
        return proof.refusal;
      }
      proofs.push({ target, proof });
    }
    // Each move lands the generation its proof probed, without probing again.
    for (const { target, proof } of proofs) {
      if (proof.kind === "move") {
        await ctx.generations.landProvenTarget(ownerId, target, proof.generationId);
      }
    }
    return null;
  };
}
