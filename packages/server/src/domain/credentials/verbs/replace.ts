// verb: replace — the one explicit way a stored key's secret changes, named by id and owner-scoped. The row
// keeps its id and label, so every connection on it moves to the new secret; a fresh key clears revocation.

import type { CredentialView } from "@orb/contracts/credentials";
import type { ReplaceCredentialParams } from "../contract/params.ts";
import type { CredentialContext, CredentialsService } from "../contract/service.ts";
import { aadFor } from "../persistence/aad.ts";
import { fetchOwnedCredential, rotateSealed } from "../persistence/queries.ts";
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
    // The new secret may belong to another organization, so the old one's runtime caches must not carry over (D372).
    ctx.releaseCredentialRuntimeState(ownerId, credentialId);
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
