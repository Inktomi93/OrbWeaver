import type { Capability } from "@orb/contracts/inference";

/** The width of the vectors a resolved connection writes — the owner's space width, taken from the bound
 *  embedder rather than fixed by the deployment. `undefined` for a non-embedding capability, which has no space. */
export function embedDimsOf(capability: Capability): number | undefined {
  return capability.kind === "embedding" ? capability.embedding.dims : undefined;
}
