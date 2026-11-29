// domain/buddy — COMPOSITION ROOT. Wires the verbs over the injected context. ZERO logic.

import type { BuddyContext, BuddyService } from "./contract/service.ts";
import { createHatch } from "./verbs/hatch.ts";

export function createBuddyService(ctx: BuddyContext): BuddyService {
  return {
    hatch: createHatch(ctx),
  };
}
