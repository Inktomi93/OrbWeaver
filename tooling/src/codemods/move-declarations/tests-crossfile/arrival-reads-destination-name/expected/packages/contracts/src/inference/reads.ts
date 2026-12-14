export type Capability = { readonly dims: number };

export const servesVectors = (capability: Capability): boolean => capability.dims > 0;

export const embedDims = (capability: Capability): number => (servesVectors(capability) ? capability.dims : 0);
