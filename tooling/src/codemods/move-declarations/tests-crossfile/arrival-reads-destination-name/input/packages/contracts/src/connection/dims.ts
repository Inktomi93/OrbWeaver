import { servesVectors } from "../inference/reads.ts";
import type { Capability } from "../inference/types.ts";

export const embedDims = (capability: Capability): number => (servesVectors(capability) ? capability.dims : 0);

export const other = 1;
