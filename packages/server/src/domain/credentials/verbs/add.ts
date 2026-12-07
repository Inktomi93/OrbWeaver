// verb: add — seal and insert a NEW credential; it never overwrites one, so a taken label (the implicit
// "default" too) gets the next free spelling and `replace` is the only way a stored secret changes. The
// provider is checked against the registry before sealing: its id is half the AAD.

import type { CredentialView } from "@orb/contracts/credentials";
import type { Db } from "@orb/db";
import { isConstraintViolation } from "@orb/db/query";
import { DomainOperationError } from "@orb/kit/errors";
import { nextFreeLabel } from "@orb/kit/strings";
import { CREDENTIALS_OP_CODES, CredentialsConflictError } from "../contract/errors.ts";
import type { AddCredentialParams } from "../contract/params.ts";
import type { CredentialContext, CredentialsService } from "../contract/service.ts";
import { aadFor } from "../persistence/aad.ts";
import { insertSealed, listProviderLabels } from "../persistence/queries.ts";
import { reloadView, requireStorage } from "../persistence/stored.ts";

const DEFAULT_LABEL = "default";

type SlotRow = Omit<Parameters<typeof insertSealed>[1], "label">;

// Adds that run at once each read a label as free, and the slot's unique index refuses the later inserts. A refusal means
// a competing row landed, so the re-read names the next free label and every retry sees strictly more taken labels. A
// re-read that names the label that just failed is no such race: it is a conflict the caller retries.
async function insertAtFreeLabel(db: Db, row: SlotRow, wanted: string, refused?: { readonly label: string; readonly error: unknown }): Promise<string> {
  const label = nextFreeLabel(wanted, await listProviderLabels(db, row.ownerId, row.provider));
  if (refused?.label === label) {
    const conflict = new CredentialsConflictError(`A ${row.provider} credential already exists for this slot — refresh and retry.`);
    conflict.cause = refused.error;
    throw conflict;
  }
  try {
    await insertSealed(db, { ...row, label });
    return label;
  } catch (error) {
    if (isConstraintViolation(error)?.kind !== "unique") {
      throw error;
    }
    return await insertAtFreeLabel(db, row, wanted, { label, error });
  }
}

export function createAdd(ctx: CredentialContext): CredentialsService["add"] {
  return async (params: AddCredentialParams): Promise<CredentialView> => {
    const ownerId = params.principal.userId;
    requireStorage(ctx);
    const registeredProvider = ctx.findProvider(params.provider, ownerId);
    if (registeredProvider === undefined) {
      throw new DomainOperationError(CREDENTIALS_OP_CODES.providerUnknown, `"${params.provider}" is not a registered provider.`);
    }
    const provider = registeredProvider.id;
    const trimmedLabel = params.label?.trim();
    const wanted = trimmedLabel !== undefined && trimmedLabel !== "" ? trimmedLabel : DEFAULT_LABEL;
    const sealed = ctx.box.encrypt(params.key.trim(), aadFor(ownerId, provider));
    const now = ctx.now();

    const id = ctx.newCredentialId();
    const label = await insertAtFreeLabel(ctx.db, { id, ownerId, provider, sealed, now }, wanted);
    await ctx.audit({ actorUserId: ownerId, action: "credential.add", entityType: "credential", entityId: id, metadata: { provider, label } }, now);
    ctx.emitUserEvent(ownerId, { type: "credentialsChanged" });
    return reloadView(ctx, ownerId, id);
  };
}
