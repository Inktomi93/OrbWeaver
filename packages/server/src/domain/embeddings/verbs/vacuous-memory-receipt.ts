// Empty present-host universes need no memory build; enabled nonempty owners still owe their real sweep.
// A disabled owner gets no receipt: resolving one can width-probe their encoder and purge their vectors on a target
// move, so their memory stays owed until they are enabled, as a departed owner's would.

import { admitFunder } from "@orb/contracts/identity";
import type { UserId } from "@orb/kit/ids";
import type { VacuousMemoryReceipt, VacuousMemoryReceiptDeps } from "../contract/reindex.ts";

/** Resolve the current target for an off owner or a natively fenced empty present-host scope. */

export function createVacuousMemoryReceipt(deps: VacuousMemoryReceiptDeps): (ownerId: UserId) => Promise<VacuousMemoryReceipt | null> {
  return async (ownerId) => {
    const funder = await admitFunder(deps.isAccountEnabled, ownerId);
    if (funder === null) {
      return null;
    }
    const enabled = await deps.isMemoryEnabled(ownerId);
    const onlyIf = enabled ? await deps.emptyMemoryScope(ownerId) : null;
    if (enabled && onlyIf === null) {
      return null;
    }
    const generation = await deps.embeddings.resolveGeneration(funder, "embed");
    return { ownerId: funder, model: generation.space, generationId: generation.id, generationEpoch: generation.epoch, onlyIf };
  };
}
