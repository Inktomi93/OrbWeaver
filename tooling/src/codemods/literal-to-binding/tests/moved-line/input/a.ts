import type { CatalogReader, Wire } from "@orb/contracts/inference";

// A line added above the planned sites after the plan was keyed.
export const wire: Wire = "agent-sdk";
export const reader: CatalogReader = "agent-sdk";
export const both = { wire: "agent-sdk", reader: "agent-sdk" };
