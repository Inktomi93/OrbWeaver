// Progress and new writes follow the current binding, not the last completed retrieval space.
import type { AdmittedFunder } from "@orb/kit/ids";
import type { LiveEmbedSpace, LiveEmbedSpaceDeps } from "../contract/live-embed-space.ts";
import { requireTaskModel } from "../substrate/task-model.ts";

export function createGetLiveEmbedSpace(deps: LiveEmbedSpaceDeps): (ownerId: AdmittedFunder, signal: AbortSignal) => Promise<LiveEmbedSpace | null> {
  return async (ownerId, signal) => {
    const model = await requireTaskModel(deps, ownerId, signal);
    return model === null ? null : { model };
  };
}
