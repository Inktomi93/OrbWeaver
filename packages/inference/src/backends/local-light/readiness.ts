// Whether a local-light model is ready for a request that should not wait out its first download. A search asks
// before it embeds: weights that are not on disk start downloading here and the search answers at once, so the person
// sees a downloading status instead of a request that hangs for minutes.
// One load per model at a time. A failed load is reported once, so the next request meets the load's own error rather
// than a downloading status that never ends; the request after that starts a fresh download.
import type { LocalLightPrefetchTarget, LocalLightReadiness, LocalLightReadinessDeps, LocalLightReadinessHandle } from "#src/contract/local-light.ts";

const LOAD_STATES = ["loading", "ready", "failed"] as const;
type LoadState = (typeof LOAD_STATES)[number];

interface Load {
  state: LoadState;
  /** Set when the load began with no weights on disk: its files appear while it runs, so the disk cannot say later. */
  readonly download: boolean;
  readonly settled: Promise<void>;
}

export function createLocalLightReadiness(deps: LocalLightReadinessDeps): LocalLightReadinessHandle {
  const loads = new Map<string, Load>();

  function begin(key: string, { slot, modelId, onnx }: LocalLightPrefetchTarget): Load {
    const load: Load = {
      state: "loading",
      download: !deps.onDisk(modelId),
      settled: deps
        .cache()
        .preload(slot, modelId, onnx)
        .then(
          () => {
            load.state = "ready";
          },
          (err: unknown) => {
            load.state = "failed";
            deps.log.warn({ slot, modelId, err: err instanceof Error ? err.message : String(err) }, "local-light: model load failed");
          },
        ),
    };
    loads.set(key, load);
    return load;
  }

  async function answer(key: string, load: Load): Promise<LocalLightReadiness> {
    if (load.state === "loading" && load.download) {
      return "downloading";
    }
    await load.settled;
    if (load.state === "failed") {
      loads.delete(key);
    }
    return load.state === "failed" ? "failed" : "ready";
  }

  return {
    check: async (target): Promise<LocalLightReadiness> => {
      const key = `${target.slot}:${target.modelId}`;
      return await answer(key, loads.get(key) ?? begin(key, target));
    },
  };
}
