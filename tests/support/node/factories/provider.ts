// Provider seeds run the production verbs and return their outcomes; rows-tier twins in `rows/provider.ts` read the rows.

import type { ProviderDef } from "@orb/contracts/inference";
import type { pluginProviderClaims, providerRows } from "@orb/db";
import type { UserId } from "@orb/kit/ids";
import type { ServerProducerRoot } from "../server.ts";

export type ProviderRow = typeof providerRows.$inferSelect;
type PluginProviderClaimRow = typeof pluginProviderClaims.$inferSelect;

export interface SeededPluginProvider {
  readonly definition: ProviderRow;
  readonly claim: PluginProviderClaimRow;
}

/** Run the registry's admin-row creation; the registered definition it returns is the seed's result. A taken id
 *  throws, because a seed that silently kept another definition would test the wrong row. */
export async function seedAdminProvider(root: ServerProducerRoot, definition: ProviderDef, admin: UserId): Promise<ProviderDef> {
  const created = await root.app.runtime.providers.registry.createAdmin(definition, admin);
  if (created === null) {
    throw new Error(`seedAdminProvider: the admin provider id "${definition.id}" is already taken`);
  }
  return created;
}
