// verb: relabel — a key follows its connection's rename. Only a key still carrying the old connection name moves,
// so a name the user gave the key by hand is never overwritten; a taken name gets the next free spelling.

import type { RelabelCredentialParams } from "@orb/contracts/credentials";
import type { ProviderId } from "@orb/contracts/inference";
import { isConstraintViolation } from "@orb/db/query";
import type { UserCredentialId, UserId } from "@orb/kit/ids";
import { nextFreeLabel } from "@orb/kit/strings";
import type { CredentialContext, CredentialsService } from "../contract/service.ts";
import { fetchOwnedCredential, listProviderLabels, setLabelOwned } from "../persistence/queries.ts";

interface Rename {
  readonly ownerId: UserId;
  readonly credentialId: UserCredentialId;
  readonly provider: ProviderId;
  readonly from: string;
  readonly to: string;
}

// Another write can take the free label between the read and this write; the slot's unique index refuses ours, and a
// re-read names the next one. Only a re-read that names the label that just failed is a real error.
async function writeAtFreeLabel(
  ctx: CredentialContext,
  rename: Rename,
  now: number,
  refused?: { readonly label: string; readonly error: unknown },
): Promise<string> {
  const { ownerId, credentialId } = rename;
  const taken = (await listProviderLabels(ctx.db, ownerId, rename.provider)).filter((held) => held !== rename.from);
  const label = nextFreeLabel(rename.to, taken);
  if (refused?.label === label) {
    throw refused.error;
  }
  try {
    await setLabelOwned(ctx.db, { ownerId, credentialId, label, now });
    return label;
  } catch (error) {
    if (isConstraintViolation(error)?.kind !== "unique") {
      throw error;
    }
    return await writeAtFreeLabel(ctx, rename, now, { label, error });
  }
}

export function createRelabel(ctx: CredentialContext): CredentialsService["relabel"] {
  return async (params: RelabelCredentialParams): Promise<void> => {
    const ownerId = params.principal.userId;
    const { credentialId } = params;
    const row = await fetchOwnedCredential(ctx.db, ownerId, credentialId);
    if (row?.label !== params.from) {
      return;
    }
    const now = ctx.now();
    const label = await writeAtFreeLabel(ctx, { ownerId, credentialId, provider: row.provider, from: params.from, to: params.to }, now);
    await ctx.audit(
      {
        actorUserId: ownerId,
        action: "credential.relabel",
        entityType: "credential",
        entityId: credentialId,
        metadata: { provider: row.provider, from: params.from, to: label },
      },
      now,
    );
    ctx.emitUserEvent(ownerId, { type: "credentialsChanged" });
  };
}
