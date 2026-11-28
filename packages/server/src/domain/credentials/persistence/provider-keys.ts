// A provider id is half of every key's AAD, so a key sealed under an id follows that id to whatever definition the
// registry holds for it next. The connection domain asks here before an admin may define an id again.

import type { ProviderId } from "@orb/contracts/inference";
import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import { anyCredentialNamesProvider } from "./queries.ts";

export function createProviderKeysHeld(handle: DatabaseHandle): (providerId: ProviderId) => Promise<boolean> {
  const db = databaseForOwner(handle);
  return async (providerId): Promise<boolean> => await anyCredentialNamesProvider(db, providerId);
}
