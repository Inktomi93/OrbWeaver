// Ownership and the saved-for provider are proven by the credentials producer before a connection may refer to its row.

import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { OwnedCredentialProvider } from "#src/ports/credentials.ts";
import { fetchOwnedCredential } from "./queries.ts";

export function createOwnedCredentialProvider(handle: DatabaseHandle): OwnedCredentialProvider {
  const db = databaseForOwner(handle);
  return async (ownerId, credentialId) => (await fetchOwnedCredential(db, ownerId, credentialId))?.provider;
}
