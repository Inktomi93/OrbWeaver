// domain/buddy — COMPOSITION ROOT. Wires the verbs over the injected context. ZERO logic.

import { buddyDatabaseForOwner, databaseForOwner } from "@orb/db/wiring-owner";
import type { BuddyAssemblyInput, BuddyContext, BuddyService } from "./contract/service.ts";
import { createDeleteVerbs } from "./verbs/delete.ts";
import { createForkVerbs } from "./verbs/fork.ts";
import { createHatch } from "./verbs/hatch.ts";
import { createRunWorkbench } from "./verbs/run-workbench.ts";
import { createSessionVerbs, createStartNamedSession } from "./verbs/sessions.ts";
import { createSetGrants } from "./verbs/set-grants.ts";

export function createBuddyService(input: BuddyAssemblyInput): BuddyService {
  const ctx: BuddyContext = { ...input, db: databaseForOwner(input.db), buddyDb: buddyDatabaseForOwner(input.buddyDb) };
  const startNamedSession = createStartNamedSession(ctx);
  return {
    hatch: createHatch(ctx),
    setGrants: createSetGrants(ctx),
    runWorkbench: createRunWorkbench(ctx),
    ...createDeleteVerbs(ctx),
    ...createSessionVerbs(ctx, startNamedSession),
    ...createForkVerbs(ctx, startNamedSession),
  };
}
