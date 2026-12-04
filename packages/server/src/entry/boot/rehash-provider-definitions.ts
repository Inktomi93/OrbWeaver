// Boot step: move provider definitions to their canonical hash after their stored bytes changed under them — a
// migration stripping a retired task, or migration 0046 rebuilding every row's flat columns into routes. SQL
// cannot compute the hash, and a claim on a stale hash refuses the plugin's own unchanged definition at
// activation, so this runs before compose activates any plugin. Admin rows move too: the deployment's row must
// hash over the same canonical document the registry parses.

import type { BootDatabaseHandle } from "@orb/db/wiring";
import { rehashProviderDefinitions } from "#domain/connection";
import type { Logger } from "#foundation/observability";
import { getLog } from "#foundation/observability";

export interface RehashProviderDefinitionsDeps {
  readonly logger: Logger;
  readonly db: BootDatabaseHandle;
}

/** Returns the number of definitions moved: 0 on every boot after the first, and on a db with no stale hash. */
export async function rehashProviderDefinitionsOnBoot(deps: RehashProviderDefinitionsDeps): Promise<number> {
  const moved = await rehashProviderDefinitions(deps.db);
  if (moved > 0) {
    getLog(deps.logger).info({ moved }, "boot/rehash-provider-definitions: moved provider definitions and their claims to the canonical hash");
  }
  return moved;
}
