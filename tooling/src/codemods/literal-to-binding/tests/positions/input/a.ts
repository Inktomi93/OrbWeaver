import type { CatalogReader, Wire } from "@orb/contracts/inference";

export const wire: Wire = "agent-sdk";
export const reader: CatalogReader = "agent-sdk";
export const both = { wire: "agent-sdk", reader: "agent-sdk" };
