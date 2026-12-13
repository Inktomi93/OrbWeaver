// Prefetch only slots whose resolved route runs in process for an available principal; inference's
// `localLightTargetOf` answers which model that is, never a provider id.
// The shared image/text encoder warms once; tuple order keeps downloads sequential.
// Resolver failures preserve lazy loading and never fail boot.
// The boot prefetch is off unless LOCAL_LIGHT_PREFETCH=on: by default a model downloads on its first use. A search's
// readiness reads below start and report it, and turning memory on starts the models memory runs on. With the prefetch
// off, boot and a newly bound embed space still warm weights already on disk into memory, which downloads nothing.

import type { Principal, ResolveUserEnabled } from "@orb/contracts/identity";
import { admitFunder } from "@orb/contracts/identity";
import type { FactsReach, RoutableTask } from "@orb/contracts/inference";
import type { InferenceRuntime, LocalLightModelSlot, LocalLightPrefetchTarget } from "@orb/inference";
import { LOCAL_LIGHT_LOAD_PRIORITY, LOCAL_LIGHT_MODEL_SLOTS, localLightTargetOf, NoConnectionError } from "@orb/inference";
import type { AdmittedFunder, UserId } from "@orb/kit/ids";
import type { SearchModelReadiness, SearchReadiness } from "#domain/search";
import type { Logger } from "#foundation/observability";
import { getLog } from "#foundation/observability";

/** Which tasks feed which prefetch slot. `embed` and `imageEmbed` share ONE slot on purpose: they are the same
 *  jina-clip-v2 weights (one joint text↔image space), so warming them separately would be the same download
 *  twice — the first of them that lands in process claims the slot. */
const TASK_SLOTS: readonly { readonly slot: LocalLightModelSlot; readonly tasks: readonly RoutableTask[] }[] = [
  { slot: "rerank", tasks: ["rerank"] },
  { slot: "embed", tasks: ["embed", "imageEmbed"] },
];

export interface LocalLightPrefetchPlanDeps {
  readonly logger: Logger;
  /** The runtime's resolve — the SAME fold a search uses, so the plan cannot disagree with the first request. */
  readonly resolve: InferenceRuntime["resolve"];
  /** The principals whose bindings the plan reads (the box owner at boot; empty ⇒ no plan). */
  readonly principals: readonly Principal[];
  /** The boot's own cancel: shutdown ends the plan's resolves. */
  readonly signal: AbortSignal;
  /** How far each task's resolve reaches. A warm-up loads only in-process models, whose facts need no fetch, so it reads
   *  `held` and dials no provider; the download prefetch reads `full`, as the first request will. */
  readonly reach: FactsReach;
}

/** Resolve one task for one principal and report the in-process model it would load into `slot`, or `null` when it
 *  lands elsewhere or nowhere. `no-connection` is the ordinary "not in process" answer here; any OTHER resolver
 *  failure is logged and treated the same — the prefetch is an optimization and must never fail a boot. */
async function localLightTargetFor(
  deps: LocalLightPrefetchPlanDeps,
  principal: Principal,
  task: RoutableTask,
  slot: LocalLightModelSlot,
): Promise<LocalLightPrefetchTarget | null> {
  try {
    const { resolved } = await deps.resolve({ task, principal, signal: deps.signal, reach: deps.reach });
    return localLightTargetOf(resolved, slot);
    // DELIBERATE fail-closed. The owner of a resolver failure is the REQUEST that hits it — this is a speculative pre-warm asking a question it is allowed not to get an answer to, and the only consequence of `null` here is that the box keeps the lazy path it had before this file existed. `no-connection` is the ordinary answer; anything else is surfaced as a structured log naming the task + reason. Ends if the prefetch ever becomes required for correctness rather than latency.
  } catch (err) {
    if (!(err instanceof NoConnectionError)) {
      getLog(deps.logger).debug(
        { task, userId: principal.userId, err: err instanceof Error ? err.message : String(err) },
        "local-light prefetch: task did not resolve; not prefetching it",
      );
    }
    return null;
  }
}

/** The first of a slot's tasks that lands in process for this principal claims the slot (header). */
async function firstLocalLightTarget(
  deps: LocalLightPrefetchPlanDeps,
  principal: Principal,
  { slot, tasks }: (typeof TASK_SLOTS)[number],
): Promise<LocalLightPrefetchTarget | null> {
  for (const task of tasks) {
    const target = await localLightTargetFor(deps, principal, task, slot);
    if (target !== null) {
      return target;
    }
  }
  return null;
}

export interface SearchModelReadinessDeps {
  readonly logger: Logger;
  readonly resolve: InferenceRuntime["resolve"];
  readonly readiness: InferenceRuntime["localLight"]["readiness"];
  /** The funder's row-derived Principal: a readiness read resolves, and so can wake, the funder's own connections. */
  readonly principalOf: (funder: AdmittedFunder) => Promise<Principal>;
}

type LoadReadiness = Awaited<ReturnType<InferenceRuntime["localLight"]["readiness"]["check"]>>;

// A slot still downloading holds the search back; a loaded or a failed one does not, so a failure never blocks it.
const PREFETCH_READINESS = {
  ready: "ready",
  downloading: "downloading",
  failed: "ready",
} as const satisfies Readonly<Record<LoadReadiness, SearchReadiness>>;

const readyUnlessDownloading = (state: LoadReadiness): SearchReadiness => PREFETCH_READINESS[state];

/** A slot's load state, or `ready` for a route that loads nothing in process. */
async function targetReadiness(deps: SearchModelReadinessDeps, target: LocalLightPrefetchTarget | null): Promise<SearchReadiness> {
  return target === null ? "ready" : readyUnlessDownloading(await deps.readiness.check(target, LOCAL_LIGHT_LOAD_PRIORITY.query));
}

/** The search's readiness reads over the in-process loads. The encoder is the one the search resolved; the reranker
 *  resolves here, and one that does not resolve is `ready` because the search degrades it. */
export function createSearchModelReadiness(deps: SearchModelReadinessDeps): SearchModelReadiness {
  return {
    encoder: async (connection): Promise<SearchReadiness> => await targetReadiness(deps, localLightTargetOf(connection, "embed")),
    reranker: async ({ ownerId, signal }): Promise<SearchReadiness> => {
      const principal = await deps.principalOf(ownerId);
      // A reranker that will not resolve is the search's to report: its rerank degrade logs the failure and keeps the
      // vector order, so this read logs it at debug only and lets the search run.
      const outcome = await deps.resolve({ task: "rerank", principal, signal, reach: "full" }).catch((err: unknown) => {
        if (!(err instanceof NoConnectionError)) {
          getLog(deps.logger).debug({ userId: ownerId, err: err instanceof Error ? err.message : String(err) }, "search readiness: reranker did not resolve");
        }
        return null;
      });
      return await targetReadiness(deps, outcome === null ? null : localLightTargetOf(outcome.resolved, "rerank"));
    },
  };
}

// The order an owner's warm-ups load in: the encoder first, because every search and every digest embeds with it, and
// the model worker runs one load at a time in the order they are asked for. Memory's default mode also reranks recall.
const WARM_SLOTS = ["embed", "rerank"] as const satisfies readonly LocalLightModelSlot[];

export interface OwnerModelWarmupDeps extends SearchModelReadinessDeps {
  /** The owner's fresh enabled read: a warm-up resolves the owner's connections, and a disabled account warms nothing. */
  readonly isOwnerEnabled: ResolveUserEnabled;
  /** Runs the warm-up detached: the write that started it never waits for a model. */
  readonly detach: (name: string, run: () => Promise<void>) => void;
  /** The root's background cancel: shutdown ends the warm-up's resolves. */
  readonly signal: AbortSignal;
}

// Run `step` on each planned target, one at a time, in WARM_SLOTS order.
async function inWarmOrder(targets: readonly LocalLightPrefetchTarget[], step: (target: LocalLightPrefetchTarget) => Promise<unknown>): Promise<void> {
  for (const slot of WARM_SLOTS) {
    const target = targets.find((planned) => planned.slot === slot);
    if (target !== undefined) {
      await step(target);
    }
  }
}

/** Warm the planned targets one at a time, encoder first, loading only weights already whole on disk. */
export async function warmLocalLightTargets(
  readiness: Pick<InferenceRuntime["localLight"]["readiness"], "warm">,
  targets: readonly LocalLightPrefetchTarget[],
): Promise<void> {
  await inWarmOrder(targets, (target) => readiness.warm(target));
}

function createOwnerWarmup(
  deps: OwnerModelWarmupDeps,
  name: string,
  reach: FactsReach,
  warm: (targets: readonly LocalLightPrefetchTarget[]) => Promise<void>,
): (ownerId: UserId) => void {
  return (ownerId) => {
    deps.detach(name, async () => {
      const funder = await admitFunder(deps.isOwnerEnabled, ownerId);
      if (funder === null) {
        return;
      }
      const targets = await planLocalLightPrefetch({
        logger: deps.logger,
        resolve: deps.resolve,
        principals: [await deps.principalOf(funder)],
        signal: deps.signal,
        reach,
      });
      await warm(targets);
    });
  };
}

/** Start the downloads of the built-in models a user's memory runs on, the moment they turn memory on. */
export function createMemoryModelWarmup(deps: OwnerModelWarmupDeps): (ownerId: UserId) => void {
  // A download answers at once, so the next model starts queueing behind it; the door logs a failed load.
  return createOwnerWarmup(deps, "local-light.memory-warmup", "full", (targets) =>
    inWarmOrder(targets, (target) => deps.readiness.check(target, LOCAL_LIGHT_LOAD_PRIORITY.background)),
  );
}

/** Load the built-in search models into memory for an owner whose embed space was just bound, such as a new account
 *  after its sign-up seed, so the first search does not wait seconds for a load. It downloads nothing. */
export function createSearchModelWarmup(deps: OwnerModelWarmupDeps): (ownerId: UserId) => void {
  return createOwnerWarmup(deps, "local-light.search-warmup", "held", (targets) => warmLocalLightTargets(deps.readiness, targets));
}

/** Build the ordered warm-up plan: the in-process model each slot loads for the principals. Empty ⇒ nothing to warm. */
export async function planLocalLightPrefetch(deps: LocalLightPrefetchPlanDeps): Promise<readonly LocalLightPrefetchTarget[]> {
  const bySlot = new Map<LocalLightModelSlot, LocalLightPrefetchTarget>();
  for (const principal of deps.principals) {
    for (const slotTasks of TASK_SLOTS) {
      const target = bySlot.has(slotTasks.slot) ? null : await firstLocalLightTarget(deps, principal, slotTasks);
      if (target !== null) {
        bySlot.set(slotTasks.slot, target);
      }
    }
  }
  return LOCAL_LIGHT_MODEL_SLOTS.flatMap((slot: LocalLightModelSlot) => bySlot.get(slot) ?? []);
}
