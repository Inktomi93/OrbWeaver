export type Capability = { readonly dims: number };

export const servesVectors = (capability: Capability): boolean => capability.dims > 0;
