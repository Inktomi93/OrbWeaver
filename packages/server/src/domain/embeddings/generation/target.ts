// The owner's target generation: resolve what the binding writes into now, prove a new space's width, and move the
// target, purging the old index, only after the proof. The composition root binds these as
// `EmbeddingsContext.generations`, so verbs and the indexer reach them without importing this subsystem. The rows
// they read and write live in `persistence/generation.ts`.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import { INITIAL_TARGET_EPOCH } from "@orb/contracts/embeddings";
import { embedDtypeOf } from "@orb/contracts/inference";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { AdmittedFunder, EmbedGenerationId, UserId } from "@orb/kit/ids";
import { embedSpaceOf } from "@orb/kit/ids";
import { nonBlankLiteral } from "@orb/kit/strings";
import {
  connectionFingerprint,
  embedDimsOf,
  generationIdOf,
  spaceFactsRecordOf,
  storedGenerationServes,
  vectorSpaceFingerprint,
} from "#primitives/embedding-generation";
import { SpaceMismatchError } from "../contract/errors.ts";
import type { EmbeddingConnectionSnapshot, EmbeddingGenerationOps, EmbeddingsContext, PendingTargetMove, PinnedGeneration } from "../contract/service.ts";
import type { StoredTarget } from "../persistence/generation.ts";
import { adoptNarrowedFingerprint, insertInitialTarget, readTarget, upsertGeneration } from "../persistence/generation.ts";
import { markGenerationComplete, switchTargetGeneration } from "../persistence/space-state.ts";
import { spaceMoveOf } from "../substrate/embed-space-facts.ts";
import { resolveImageSpace } from "../substrate/task-model.ts";

/** What the generation ops read off the context they are bound to. */
export type GenerationOpsCtx = Omit<EmbeddingsContext, "generations">;

type TargetResolveCtx = Pick<GenerationOpsCtx, "db" | "now" | "resolveEmbeddingConnection" | "onTargetGenerationMoved" | "scheduleTimeout" | "logger">;

/** The generation ops over one context, for the composition root to bind. */
export function createEmbeddingGenerationOps(ctx: GenerationOpsCtx): EmbeddingGenerationOps {
  return {
    completeScope: async (input): Promise<void> => {
      if (await markGenerationComplete(ctx.db, { ...input, now: ctx.now() })) {
        ctx.onTargetPromoted(input.ownerId);
      }
    },
    resolveTarget: (ownerId, task, via = task) =>
      ctx.withStableEmbeddingBinding(ownerId, () => resolveTargetGenerationAttempt({ ctx, ownerId, task, via, proven: undefined, attempt: 0 })),
    // Choose the image/fallback route and publish its target inside the same owner snapshot. A refused joint-encoder
    // write must not leave a reader holding the transient fallback route after rollback.
    resolveImageTarget: (ownerId) =>
      ctx.withStableEmbeddingBinding(ownerId, async () => {
        // Runs inside the owner's binding queue, which pins the image target for every reader; no one caller's cancel
        // may leave it half-moved, and each resolve keeps its own deadline.
        const space = await resolveImageSpace(ctx, ownerId, new AbortController().signal);
        if (space === null) {
          return null;
        }
        const generation = await resolveTargetGenerationAttempt({ ctx, ownerId, task: "imageEmbed", via: space.via, proven: undefined, attempt: 0 });
        return { space, generation };
      }),
    // Inside binding settlement's owner queue: landing the proven generation does not acquire that queue again or
    // probe twice.
    landProvenTarget: (ownerId, target, proven) => resolveTargetGenerationAttempt({ ctx, ownerId, ...target, proven, attempt: 0 }),
    probeWidth: (connection, via, dims, signal) => probeWidth(ctx, { connection, via, dims, signal }),
    pendingTargetMove: async ({ ownerId, task, via, previewConnection, signal }): Promise<PendingTargetMove> => {
      const connection =
        previewConnection === undefined
          ? await ctx.resolveEmbeddingConnection(ownerId, via, { signal })
          : await ctx.resolveEmbeddingConnection(ownerId, via, { signal, connectionId: previewConnection.id, previewConnection });
      const candidate = candidateOf(ownerId, task, via, connection);
      const prior = await readTarget(ctx.db, ownerId, task);
      const id = await generationFor(ctx, { prior, candidate, connection, via, adopt: false });
      return {
        id,
        moves: movesTarget(prior, id),
        connection,
        dims: candidate.dims,
        spaceMove: spaceMoveOf(prior?.spaceFacts ?? null, spaceFactsRecordOf(connection, via)),
      };
    },
  };
}

// What the width probe embeds.
const WIDTH_PROBE_TEXT = nonBlankLiteral("width check");

// Prove the new space's width within the runtime's route-specific bound before publishing or purging a generation.
async function probeWidth(
  ctx: Pick<GenerationOpsCtx, "scheduleTimeout">,
  probe: { readonly connection: EmbeddingConnectionSnapshot; readonly via: EmbeddingTask; readonly dims: number; readonly signal: AbortSignal },
): Promise<void> {
  const { connection, via, dims } = probe;
  const bound = new AbortController();
  const cancelTimer = ctx.scheduleTimeout(() => bound.abort(), connection.execution.widthProbeTimeoutMs);
  const opts = { signal: AbortSignal.any([probe.signal, bound.signal]) };
  const result = await (via === "embed"
    ? connection.embedSole(WIDTH_PROBE_TEXT, opts)
    : connection.imageEmbedSole({ kind: "text", input: WIDTH_PROBE_TEXT }, opts)
  ).finally(cancelTimer);
  const [vector] = result.vectors;
  if (vector.length !== dims) {
    throw new SpaceMismatchError(result.model, dims, vector.length);
  }
}

interface Candidate {
  readonly id: EmbedGenerationId;
  readonly space: string;
  readonly dims: number;
}

// The generation a resolved connection would write into.
function candidateOf(ownerId: UserId, task: EmbeddingTask, via: EmbeddingTask, connection: EmbeddingConnectionSnapshot): Candidate {
  const dims = embedDimsOf(connection.capability);
  if (dims === undefined) {
    throw new DomainInternalFaultError(`the ${via} connection for an embedding generation resolved to a ${connection.capability.kind} model`);
  }
  const space = embedSpaceOf(connection.model, embedDtypeOf(connection.capability));
  return { id: generationIdOf({ ownerId, task, via, connection, space }), space, dims };
}

// The generation `connection` writes into: the stored target's own when it is the same encoder, a new one otherwise.
// A target stored before the identity narrowed keeps its id and has its fingerprint rewritten when `adopt` holds.
async function generationFor(
  ctx: Pick<TargetResolveCtx, "db">,
  args: {
    readonly prior: StoredTarget | undefined;
    readonly candidate: Candidate;
    readonly connection: EmbeddingConnectionSnapshot;
    readonly via: EmbeddingTask;
    readonly adopt: boolean;
  },
): Promise<EmbedGenerationId> {
  const { prior, candidate, connection, via } = args;
  const served = prior === undefined ? null : storedGenerationServes(prior.generation, { connection, via, space: candidate.space });
  if (prior === undefined || served === null) {
    return candidate.id;
  }
  if (served === "legacy" && args.adopt) {
    await adoptNarrowedFingerprint(ctx.db, prior.generationId, vectorSpaceFingerprint(connection, via));
  }
  return prior.generationId;
}

// THE move rule: a stored target that names another generation moves. No target yet is a creation, which purges
// nothing; the same generation again is no move at all.
function movesTarget(prior: { readonly generationId: string } | undefined, id: EmbedGenerationId): boolean {
  return prior !== undefined && prior.generationId !== id;
}

interface ResolveAttempt {
  readonly ctx: TargetResolveCtx;
  readonly ownerId: AdmittedFunder;
  readonly task: EmbeddingTask;
  readonly via: EmbeddingTask;
  readonly proven: EmbedGenerationId | undefined;
  readonly attempt: number;
}

// What `via` resolves to now. Resolution can span provider/catalog work, so it is read twice and the later answer
// wins: an older slow resolver cannot land after a newer binding and reset the target backwards.
async function resolveCurrentConnection(ctx: TargetResolveCtx, ownerId: AdmittedFunder, via: EmbeddingTask): Promise<EmbeddingConnectionSnapshot> {
  // Runs inside the owner's binding queue, which pins the target every writer of the owner's space shares; no one
  // caller's cancel may leave it half-moved, and each resolve keeps its own deadline.
  const signal = new AbortController().signal;
  const first = await ctx.resolveEmbeddingConnection(ownerId, via, { signal });
  const current = await ctx.resolveEmbeddingConnection(ownerId, via, { signal });
  return first.connectionId === current.connectionId && connectionFingerprint(first, via) === connectionFingerprint(current, via) ? first : current;
}

async function resolveTargetGenerationAttempt({ ctx, ownerId, task, via, proven, attempt }: ResolveAttempt): Promise<PinnedGeneration> {
  const prior = await readTarget(ctx.db, ownerId, task);
  const connection = await resolveCurrentConnection(ctx, ownerId, via);
  const candidate = candidateOf(ownerId, task, via, connection);
  const { space, dims } = candidate;
  const id = await generationFor(ctx, { prior, candidate, connection, via, adopt: true });
  const moves = movesTarget(prior, id);
  // The id is content-addressed over the connection's space-defining inputs, so a row already there that records no facts
  // (minted before they were kept) is this same encoder: it gains today's facts, and a later move can name what changed.
  await upsertGeneration(ctx.db, {
    id,
    ownerId,
    task,
    via,
    connectionId: connection.connectionId,
    fingerprint: vectorSpaceFingerprint(connection, via),
    space,
    spaceFacts: spaceFactsRecordOf(connection, via),
  });
  if (prior === undefined) {
    await insertInitialTarget(ctx.db, { ownerId, task, generationId: id, epoch: INITIAL_TARGET_EPOCH });
  } else if (moves) {
    // A new generation never shares the index with the old one: the switch purges the old vectors with it. So
    // prove the new space can be written first; a width the embedder does not make keeps the old index.
    // The owner's writes are serialized, so this resolve lands what the proof probed. Anything else (an endpoint's
    // facts re-read in between) is probed here: no purge happens on an unprobed width.
    if (proven !== id) {
      // The binding queue's own lifetime: no caller's cancel may leave the target half-moved.
      await probeWidth(ctx, { connection, via, dims, signal: new AbortController().signal });
    }
    // The switch emptied the old index; whoever moved it owes the owner the sweep that refills it, whatever the
    // caller was (a write, a sweep, a sync after a re-point).
    if (await switchTargetGeneration(ctx.db, { ownerId, task, from: prior, to: id })) {
      ctx.onTargetGenerationMoved(ownerId);
    }
  }
  const row = await readTarget(ctx.db, ownerId, task);
  if (row === undefined || row.generationId !== id) {
    if (attempt === 0) {
      return await resolveTargetGenerationAttempt({ ctx, ownerId, task, via, proven, attempt: 1 });
    }
    throw new DomainInternalFaultError("embedding generation target kept changing while the sweep was starting");
  }
  return { id, task, via, epoch: row.epoch, space, connection, dims };
}
