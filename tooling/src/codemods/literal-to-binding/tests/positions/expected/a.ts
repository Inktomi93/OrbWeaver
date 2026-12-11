import type { CatalogReader, Wire } from "@orb/contracts/inference";
import { WIRE } from "@orb/contracts/inference";

export const wire: Wire = WIRE.agentSdk;
export const reader: CatalogReader = "agent-sdk";
export const both = { wire: WIRE.agentSdk, reader: "agent-sdk" };
