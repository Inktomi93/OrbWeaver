// The one door every local-light model load goes through, so a load knows whether it started as a download. A search
// asks `check` before it embeds: weights that are not on disk start downloading here and the search answers at once,
// so the person sees a downloading status instead of a request that hangs for minutes. Every model call, the boot
// prefetch and the memory warm-up wait through `ready`, so a load any of them starts is the one a later check reports.
// The search warm-up goes through `warm`, which loads only weights a finished load left on disk: it moves the seconds a
// load takes off the first search without starting a download the prefetch setting did not ask for.
// One load per model at a time. A failed load answers `failed` until a model call meets its error, so that request fails
// with the load's own error rather than a downloading status that never ends; the request after it starts a fresh
// download, which reports downloading again: only a load that finished marks the model whole on disk, never the files a
// failed one left behind.
// A load runs at the priority of the caller that started it, and a person's query that finds it still queued behind
// background calls moves it ahead, so the first search on a cold model waits for its load and not for queued indexing.
import { errorMessage, toError } from "@orb/kit/error-message";
import type { LocalLightLoadPriority, LocalLightPrefetchTarget, LocalLightReadiness, LocalLightReadinessHandle } from "#src/contract/backend-lifetimes.ts";
import { LOCAL_LIGHT_LOAD_PRIORITY } from "#src/contract/backend-lifetimes.ts";
import { NO_PROVIDER_SECRETS, scrubbedText } from "#src/contract/sanitize.ts";
import type { LocalLightReadinessDeps } from "./contract.ts";
import { QueueFullRefusal } from "./contract.ts";

const LOAD_STATES = ["loading", "ready", "failed"] as const;
type LoadState = (typeof LOAD_STATES)[number];

interface Load {
  state: LoadState;
  // Why the load failed; set with the `failed` state.
  error: Error | undefined;
  // Set when the load began with no finished load on record: its files appear while it runs, so the disk cannot say.
  readonly download: boolean;
  // Never rejects: a waiter reads the outcome off the load.
  settled: Promise<void>;
}

export function createLocalLightReadiness(deps: LocalLightReadinessDeps): LocalLightReadinessHandle {
  const loads = new Map<string, Load>();
  const keyOf = (target: LocalLightPrefetchTarget): string => `${target.slot}:${target.modelId}`;

  // Settles the load's state and never rejects.
  async function settle(load: Load, target: LocalLightPrefetchTarget, priority: LocalLightLoadPriority): Promise<void> {
    const { slot, modelId } = target;
    try {
      await deps.load(target, priority);
    } catch (error) {
      load.state = "failed";
      load.error = toError(error);
      if (error instanceof QueueFullRefusal) {
        // A full queue turned the load away before it ran, so the next call starts it afresh; the callers already waiting on this one still meet the refusal.
        forget(target, load);
      }
      deps.log.warn({ slot, modelId, err: scrubbedText(load.error.message, NO_PROVIDER_SECRETS) }, "local-light: model load failed");
      return;
    }
    load.state = "ready";
    try {
      await deps.markCompleted(target);
    } catch (error) {
      // The marker only spares the next start a downloading answer, so a failed write is logged and the load stands.
      deps.log.warn({ slot, modelId, err: scrubbedText(errorMessage(error), NO_PROVIDER_SECRETS) }, "local-light: could not record a finished model load");
    }
  }

  function begin(key: string, target: LocalLightPrefetchTarget, priority: LocalLightLoadPriority): Load {
    const load: Load = { state: "loading", error: undefined, download: !deps.completed(target), settled: Promise.resolve() };
    load.settled = settle(load, target, priority);
    loads.set(key, load);
    return load;
  }

  const current = (target: LocalLightPrefetchTarget, priority: LocalLightLoadPriority): Load => {
    const key = keyOf(target);
    const held = loads.get(key);
    if (held === undefined) {
      return begin(key, target, priority);
    }
    if (held.state === "loading" && priority === LOCAL_LIGHT_LOAD_PRIORITY.query) {
      deps.hasten(target);
    }
    return held;
  };

  // A failed load leaves the map once a model call has met its error, so the request a check let through fails with that
  // error instead of starting the next download inside itself, and the caller after it starts a fresh download.
  const forget = (target: LocalLightPrefetchTarget, load: Load): void => {
    if (loads.get(keyOf(target)) === load) {
      loads.delete(keyOf(target));
    }
  };

  return {
    check: async (target, priority): Promise<LocalLightReadiness> => {
      const load = current(target, priority);
      if (load.state === "loading" && load.download) {
        return "downloading";
      }
      await load.settled;
      return load.state === "failed" ? "failed" : "ready";
    },
    ready: async (target, priority): Promise<void> => {
      const load = current(target, priority);
      await load.settled;
      if (load.error !== undefined) {
        forget(target, load);
        throw load.error;
      }
    },
    warm: async (target): Promise<void> => {
      if (loads.has(keyOf(target)) || deps.completed(target)) {
        await current(target, LOCAL_LIGHT_LOAD_PRIORITY.background).settled;
        await deps.copies(target);
      }
    },
  };
}
