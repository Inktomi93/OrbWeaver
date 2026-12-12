// The rebuild trigger must agree with search's immutable-generation provenance check. A model/precision
// tag alone misses a width change and other resolved encoder changes, which search's generation check refuses.
// Compare the SAME concrete connection fingerprint generationIdOf uses,
// without changing its serialization or invalidating any unchanged stored generation.
//
// A task the principal has no binding for resolves to `null` — "no space": gaining a space from it asks the stored
// target whether anything moved, falling back to it moves nothing.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import { EMBEDDING_TASKS } from "@orb/contracts/embeddings";
import type { Principal } from "@orb/contracts/identity";
import type { EmbedTargetRefusal, FactsReach, RoutableTask, UserConnection } from "@orb/contracts/inference";
import { canFund, EMBED_SPACE_FIELDS, servesImageVectors } from "@orb/contracts/inference";
import type { UserConnectionId, UserId } from "@orb/kit/ids";
import { connectionFingerprint, isUnresolvableBinding } from "#primitives/embedding-generation";
import { EmbedAuthError, EmbedUnreachableError, EmbedWidthUnmakeableError } from "../contract/errors.ts";
import type { ConnectionFields } from "../contract/params.ts";
import type { EmbedSpace, EmbedSpaces } from "../contract/results.ts";
import type { ConnectionContext } from "../contract/service.ts";

interface SpaceResolveCtx {
  readonly runtime: Pick<ConnectionContext["runtime"], "resolve">;
}

type SpaceIdentityField = (typeof EMBED_SPACE_FIELDS)[number];
type ResolutionField = Exclude<keyof ConnectionFields, SpaceIdentityField>;

// Every writable field outside a space's identity, by whether its patch can change which encoder a vector task resolves.
// A changed credential can make an unresolvable encoder resolve, and background work switched on funds a paused
// encoder again ({@link vectorResolutionOf}), so either can move a space the patch never named.
// A field added to `ConnectionFields` fails `tsc` here until it is classified.
const RESOLUTION_EFFECT = {
  label: "inert",
  credentialId: "resolves",
  modelCheck: "inert",
  allowBackground: "resolves",
  promptCache: "inert",
} as const satisfies Record<ResolutionField, "resolves" | "inert">;

const isResolutionField = (key: string): key is ResolutionField => Object.hasOwn(RESOLUTION_EFFECT, key);

/** The fields whose patch can move an owner's vector space: a write naming one runs in the owner's write queue and
 *  settles the space it may have moved. */
export const SPACE_PATCH_FIELDS: readonly (SpaceIdentityField | ResolutionField)[] = [
  ...EMBED_SPACE_FIELDS,
  ...Object.keys(RESOLUTION_EFFECT)
    .filter(isResolutionField)
    .filter((field) => RESOLUTION_EFFECT[field] === "resolves"),
];

/** The routable tasks whose binding defines a vector space. Both are `scope: "owner"` in `TASK_DEFS`. */
export const VECTOR_TASKS: readonly RoutableTask[] = EMBEDDING_TASKS;

/** Resolve every vector task's space tag for `principal` RIGHT NOW — the snapshot the write verbs take
 *  before and after their write. The shape is {@link EmbedSpaces} (contract/results.ts). */
/** Runs inside the owner's write queue, which must judge a write's before and after spaces to land or undo it, so
 *  no request cancel may stop it half-judged; each resolve keeps its own deadline. */
export async function vectorSpacesOf(ctx: SpaceResolveCtx, principal: Principal): Promise<EmbedSpaces> {
  const signal = new AbortController().signal;
  const entries = await Promise.all(
    EMBEDDING_TASKS.map(async (task): Promise<readonly [RoutableTask, EmbedSpace | null]> => [task, await vectorSpaceOf(ctx, principal, task, signal)]),
  );
  return Object.fromEntries(entries);
}

/** One vector task's space and whether its encoder embeds pixels, through the bound connection or, when
 *  `connectionId` names one, through that row as if it were bound. A resolve REFUSAL is a legitimate reading of
 *  "no space" — an unbound, unservable or unfundable task has no vectors to strand — so it folds to `null`
 *  rather than failing the write that asked. A `held` reach reads the server facts already cached and dials nothing. */
export async function vectorResolutionOf(
  ctx: SpaceResolveCtx,
  principal: Principal,
  task: EmbeddingTask,
  through: {
    readonly connectionId?: UserConnectionId | undefined;
    readonly reach: FactsReach;
    readonly previewConnection?: UserConnection;
    readonly signal: AbortSignal;
  },
): Promise<{ readonly space: EmbedSpace; readonly servesImages: boolean } | null> {
  const { connectionId, reach } = through;
  // A binding that cannot resolve is the "no space" answer this comparison needs; any other failure fails the write.
  try {
    const { resolved } = await ctx.runtime.resolve({
      task,
      principal,
      signal: through.signal,
      ...(connectionId === undefined ? {} : { connectionId }),
      reach,
      ...(through.previewConnection === undefined ? {} : { previewConnection: through.previewConnection }),
    });
    // Resolve only warns on a background task its row does not fund, so the unfundable reading is taken here: a paused
    // encoder holds no space, and switching background work back on is the write that gains one and moves the target.
    if (resolved.capability.kind !== "embedding" || !canFund(resolved, task)) {
      return null;
    }
    return {
      space: {
        fingerprint: connectionFingerprint(resolved, task),
        dim: resolved.capability.embedding.dims,
      },
      servesImages: servesImageVectors(resolved.capability),
    };
  } catch (error) {
    if (!isUnresolvableBinding(error)) {
      throw error;
    }
    return null;
  }
}

/** One vector task's space — {@link vectorResolutionOf} without the pixel question. */
async function vectorSpaceOf(ctx: SpaceResolveCtx, principal: Principal, task: EmbeddingTask, signal: AbortSignal): Promise<EmbedSpace | null> {
  return (await vectorResolutionOf(ctx, principal, task, { signal, reach: "full" }))?.space ?? null;
}

/** Did one task's space move? Encoder identity or width — the trigger's whole condition, in one place. */
function spaceMoved(before: EmbedSpace | null | undefined, after: EmbedSpace | null | undefined): boolean {
  return before?.fingerprint !== after?.fingerprint || before?.dim !== after?.dim;
}

/** Could this write have moved the owner's stored target? Only when a vector task now resolves to a space it did
 *  not before. A cheap filter, not the verdict: the owner's stored target decides (a re-bind of the encoder it
 *  already names moves nothing). Losing a space never counts: nothing can embed there, and the old generation stays
 *  for a later re-bind (the preview's "clearing a role deletes nothing"). */
function spacesMayMoveTarget(before: EmbedSpaces, after: EmbedSpaces): boolean {
  return VECTOR_TASKS.some((task) => (after[task] ?? null) !== null && spaceMoved(before[task], after[task]));
}

/**
 * Settle a written change that may have moved the owner's stored targets. The sync probes the new encoder before any
 * target moves; a width it does not make, or a probe it does not answer, runs `undo` and refuses the write, so the
 * index and the binding stay as they were. A sync that throws undoes the write too: a write never stays landed behind
 * an error. `undo` must restore only what this write still holds, since a newer write may have landed meanwhile.
 *
 * @throws {@link EmbedWidthUnmakeableError}, {@link EmbedUnreachableError} or {@link EmbedAuthError} after `undo`.
 */
export async function settleEmbedSpace(
  ctx: Pick<ConnectionContext, "syncEmbedTargets">,
  args: { readonly ownerId: UserId; readonly before: EmbedSpaces; readonly after: EmbedSpaces; readonly undo: () => Promise<void> },
): Promise<void> {
  if (!spacesMayMoveTarget(args.before, args.after)) {
    return;
  }
  let refused: EmbedTargetRefusal | null;
  try {
    refused = await ctx.syncEmbedTargets(args.ownerId);
  } catch (error) {
    await args.undo();
    throw error;
  }
  if (refused === null) {
    return;
  }
  await args.undo();
  throw refusalError(refused);
}

function refusalError(refused: EmbedTargetRefusal): Error {
  switch (refused.kind) {
    case "width":
      return new EmbedWidthUnmakeableError(refused);
    case "unreachable":
      return new EmbedUnreachableError();
    case "auth":
      return new EmbedAuthError();
  }
}
