// domain/buddy — COMPOSITION ROOT. Wires the verbs over the injected context. ZERO logic.

import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { BuddyContext, BuddyService } from "./contract/service.ts";
import { createHatch } from "./verbs/hatch.ts";
import { createRunWorkbench } from "./verbs/run-workbench.ts";
import { createSetGrants } from "./verbs/set-grants.ts";

export function createBuddyService(input: DbAssemblyInput<BuddyContext>): BuddyService {
  const ctx: BuddyContext = { ...input, db: databaseForOwner(input.db) };
  return {
    hatch: createHatch(ctx),
    setGrants: createSetGrants(ctx),
    runWorkbench: createRunWorkbench(ctx),
  };
}
