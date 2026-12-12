// The boot warm-up for the in-process tier: the weights download lazily on first use, which stalls the first search for
// minutes on a box with no GPU. The prefetch moves that download to just after the listener binds, and only for slots a
// task has resolved to (embed and imageEmbed use the encoder, rerank uses the bound reranker).
// It keeps no readable state and has no tRPC route: a failure heals itself on the lazy path, so there is nothing for a
// user to act on.
// One attempt per slot per boot; a failure is a warning, never a crash.
import { errorMessage } from "@orb/kit/error-message";
import type { LocalLightPrefetchHandle, LocalLightPrefetchTarget } from "#src/contract/backend-lifetimes.ts";
import { NO_PROVIDER_SECRETS, scrubbedText } from "#src/contract/sanitize.ts";
import { ownText } from "#src/contract/scrubbed.ts";
import type { LocalLightPrefetchDeps } from "./contract.ts";

export function createLocalLightPrefetch(deps: LocalLightPrefetchDeps): LocalLightPrefetchHandle {
  let stopped = false;

  async function warm({ slot, modelId, onnx }: LocalLightPrefetchTarget): Promise<void> {
    try {
      await deps.cache().preload(slot, modelId, onnx);
    } catch (err) {
      deps.log.warn(
        { slot, modelId, err: scrubbedText(errorMessage(err), NO_PROVIDER_SECRETS) },
        "local-light: model prefetch failed — the weights will download lazily on first use instead",
      );
    }
  }

  // SEQUENTIAL by design: concurrent fetches on a home connection make the one a user waits for arrive last.
  async function walk(targets: readonly LocalLightPrefetchTarget[]): Promise<void> {
    for (const target of targets) {
      if (stopped) {
        return;
      }
      await warm(target);
    }
  }

  return {
    start(targets): () => void {
      if (targets.length === 0) {
        return (): void => undefined;
      }
      deps.log.info({ targets: targets.map((t) => ownText`${t.slot}:${t.modelId}`) }, "boot: local-light model prefetch scheduled (background, non-blocking)");
      deps.detach("local-light.prefetch.walk", () => walk(targets));
      return (): void => {
        stopped = true;
      };
    },
  };
}
