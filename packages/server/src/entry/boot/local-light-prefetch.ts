// Prefetch only slots whose resolved route runs in process for an available principal; inference's
// `localLightTargetOf` answers which model that is, never a provider id.
// The shared image/text encoder warms once; tuple order keeps downloads sequential.
// Resolver failures preserve lazy loading and never fail boot.
// The boot prefetch is off unless LOCAL_LIGHT_PREFETCH=on: by default a model downloads on its first use. A search's
// readiness reads below start and report it, and turning memory on starts the models memory runs on.

import type { Principal } from "@orb/contracts/identity";
import type { RoutableTask } from "@orb/contracts/inference";
import type { InferenceRuntime, LocalLightModelSlot, LocalLightPrefetchTarget } from "@orb/inference";
import { LOCAL_LIGHT_MODEL_SLOTS, localLightTargetOf, NoConnectionError } from "@orb/inference";
import type { UserId } from "@orb/kit/ids";
import type { SearchModelReadiness } from "#domain/search";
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
  /** `false` short-circuits to an empty plan (nothing published, nothing logged): boot passes it for
   *  `LOCAL_LIGHT_PREFETCH=off`, and the memory warm-up always plans. */
  readonly enabled: boolean;
  /** The boot's own cancel: shutdown ends the plan's resolves. */
  readonly signal: AbortSignal;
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
    const { resolved } = await deps.resolve({ task, principal, signal: deps.signal, reach: "full" });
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
  readonly principalOf: (userId: UserId) => Promise<Principal>;
}

type LoadReadiness = Awaited<ReturnType<InferenceRuntime["localLight"]["readiness"]["check"]>>;

const readyUnlessDownloading = (state: LoadReadiness): "ready" | "downloading" => (state === "downloading" ? "downloading" : "ready");

/** A slot's load state, or `ready` for a route that loads nothing in process. */
async function targetReadiness(deps: SearchModelReadinessDeps, target: LocalLightPrefetchTarget | null): Promise<"ready" | "downloading"> {
  return target === null ? "ready" : readyUnlessDownloading(await deps.readiness.check(target));
}

/** The search's readiness reads over the in-process loads. The encoder is the one the search resolved; the reranker
 *  resolves here, and one that does not resolve is `ready` because the search degrades it. */
export function createSearchModelReadiness(deps: SearchModelReadinessDeps): SearchModelReadiness {
  return {
    encoder: async (connection): Promise<"ready" | "downloading"> => await targetReadiness(deps, localLightTargetOf(connection, "embed")),
    reranker: async ({ ownerId, signal }): Promise<"ready" | "downloading"> => {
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

// Memory embeds every digest and its default mode reranks recall, so turning it on warms both. The encoder goes first:
// the model worker runs one load at a time, in the order they are asked for.
const MEMORY_SLOTS = ["embed", "rerank"] as const satisfies readonly LocalLightModelSlot[];

export interface MemoryModelWarmupDeps extends SearchModelReadinessDeps {
  /** Runs the warm-up detached: the settings write that turned memory on never waits for a model. */
  readonly detach: (name: string, run: () => Promise<void>) => void;
  /** The root's background cancel: shutdown ends the warm-up's resolves. */
  readonly signal: AbortSignal;
}

/** Start the downloads of the built-in models a user's memory runs on, the moment they turn memory on. */
export function createMemoryModelWarmup(deps: MemoryModelWarmupDeps): (ownerId: UserId) => void {
  return (ownerId) => {
    deps.detach("local-light.memory-warmup", async () => {
      const plan: LocalLightPrefetchPlanDeps = {
        logger: deps.logger,
        resolve: deps.resolve,
        principals: [await deps.principalOf(ownerId)],
        enabled: true,
        signal: deps.signal,
      };
      const targets = await planLocalLightPrefetch(plan);
      for (const slot of MEMORY_SLOTS) {
        const target = targets.find((planned) => planned.slot === slot);
        if (target !== undefined) {
          // A download answers at once, so the next model starts queueing behind it; the door logs a failed load.
          await deps.readiness.check(target);
        }
      }
    });
  };
}

/** Build the ordered warm-up plan for this boot. Empty ⇒ schedule nothing at all. */
export async function planLocalLightPrefetch(deps: LocalLightPrefetchPlanDeps): Promise<readonly LocalLightPrefetchTarget[]> {
  if (!deps.enabled) {
    return [];
  }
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
