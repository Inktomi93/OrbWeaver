// verb: replace — the one explicit way a stored key's secret changes, named by id and owner-scoped. The row
// keeps its id and label, so every connection on it moves to the new secret; a fresh key clears revocation.

import type { CredentialView } from "@orb/contracts/credentials";
import type { ReplaceCredentialParams } from "../contract/params.ts";
import type { CredentialContext, CredentialsService } from "../contract/service.ts";
import { aadFor } from "../persistence/aad.ts";
import { fetchOwnedCredential, rotateSealed } from "../persistence/queries.ts";
import { releaseUnsharedRuntimeScope } from "../persistence/runtime-scope.ts";
import { reloadView, requireStorage } from "../persistence/stored.ts";
import { requireOwned } from "../substrate/credential-not-found.ts";

export function createReplace(ctx: CredentialContext): CredentialsService["replace"] {
  return async (params: ReplaceCredentialParams): Promise<CredentialView> => {
    const ownerId = params.principal.userId;
    const { credentialId } = params;
    requireStorage(ctx);
    const row = requireOwned(await fetchOwnedCredential(ctx.db, ownerId, credentialId), credentialId);
    const sealed = ctx.box.encrypt(params.key.trim(), aadFor(ownerId, row.provider));
    const now = ctx.now();
    await rotateSealed(ctx.db, { ownerId, credentialId, sealed, now });
    // The old key's check window and unreachable streak judged other material; the new key starts unchecked.
    ctx.healthThrottle.forgetKey(credentialId);
    // The new secret may sign in to another account or organization, so the old one's runtime state and the model lists
    // it read must not carry over. A warm still listing with the old secret publishes nothing once the rotate lands.
    await releaseUnsharedRuntimeScope(ctx, ownerId, row);
    await ctx.releaseEndpointCatalogs(ownerId, credentialId);
    await ctx.audit(
      {
        actorUserId: ownerId,
        action: "credential.replace",
        entityType: "credential",
        entityId: credentialId,
        metadata: { provider: row.provider, label: row.label },
      },
      now,
    );
    ctx.emitUserEvent(ownerId, { type: "credentialsChanged" });
    return reloadView(ctx, ownerId, credentialId);
  };
}
