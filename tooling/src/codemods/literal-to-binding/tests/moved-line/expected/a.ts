import type { CatalogReader, Wire } from "@orb/contracts/inference";
import { WIRE } from "@orb/contracts/inference";

// A line added above the planned sites after the plan was keyed.
export const wire: Wire = WIRE.agentSdk;
export const reader: CatalogReader = "agent-sdk";
export const both = { wire: WIRE.agentSdk, reader: "agent-sdk" };
