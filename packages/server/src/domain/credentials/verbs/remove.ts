// verb: remove — delete a credential (ownership-scoped). The owner check is the `fetchOwnedCredential` →
// `requireOwned` load (not-owned collapses to `CredentialsNotFoundError`); then a plain DELETE. The ONE FK
// that references credential rows, `user_connections.credential_id`, is SET NULL (schema/connection.ts), so a
// connection on the removed key survives and reads `no-connection` at send until re-keyed.
// The runtime directory the key's children ran in is released unless another of the owner's keys runs in it
// (`releaseUnsharedRuntimeScope`, D372). The endpoint lists the key read are released BEFORE the delete: the SET NULL
// unlinks the connections that name them.

import type { RemoveCredentialParams } from "../contract/params.ts";
import type { CredentialContext, CredentialsService } from "../contract/service.ts";
import { deleteOwnedCredential, fetchOwnedCredential } from "../persistence/queries.ts";
import { releaseUnsharedRuntimeScope } from "../persistence/runtime-scope.ts";
import { requireOwned } from "../substrate/credential-not-found.ts";

export function createRemove(ctx: CredentialContext): CredentialsService["remove"] {
  return async (params: RemoveCredentialParams): Promise<void> => {
    const ownerId = params.principal.userId;
    const { credentialId } = params;
    const removed = requireOwned(await fetchOwnedCredential(ctx.db, ownerId, credentialId), credentialId);
    await ctx.releaseEndpointCatalogs(ownerId, credentialId);
    await deleteOwnedCredential(ctx.db, ownerId, credentialId);
    await releaseUnsharedRuntimeScope(ctx, ownerId, removed);
    await ctx.audit({ actorUserId: ownerId, action: "credential.remove", entityType: "credential", entityId: credentialId }, ctx.now());
    ctx.emitUserEvent(ownerId, { type: "credentialsChanged" });
  };
}
