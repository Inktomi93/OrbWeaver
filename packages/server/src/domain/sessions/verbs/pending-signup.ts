// D259 — the pending OIDC join. The callback freezes a JIT-closed identity that arrived with a signup invite;
// the confirm plans its account through `decideProvision` (spine invariant 10), so this is not a second upsert.
// The plan's SQL carries only the race-relevant checks: the pending take, the invite admission, the handle-key
// and email NOT EXISTS, and the unique indexes. Everything else was decided from the rows read here.

import type { ResolvedIdentity } from "@orb/contracts/identity";
import { awaitableStatementToken, statementToken } from "@orb/db/wiring-owner";
import { admitsHandle } from "@orb/kit/handle-key";
import type { ExternalId } from "@orb/kit/ids";

import { OIDC_PENDING_JOIN_TTL_MS } from "../contract/policy.ts";
import type { PendingSignupPlan, ProvisionDecision, ProvisionInsert } from "../contract/results.ts";
import type { SessionsContext, SessionsService } from "../contract/service.ts";
import { sealedIdTokenOfPending, selectLivePendingSignup, takePendingSignupStatement, upsertPendingSignup } from "../persistence/pending-signups.ts";
import {
  insertPendingSignupUserStatement,
  selectForProvisionByHandle,
  selectForProvisionBySubject,
  selectHandleKeyTaken,
  selectOwnerUserId,
} from "../persistence/users.ts";
import { decideProvision } from "../substrate/decide-provision.ts";

type PendingSignupVerbs = Pick<SessionsService, "recordPendingSignup" | "readPendingSignup" | "preparePendingSignup">;
type HeldPendingSignup = NonNullable<Awaited<ReturnType<typeof selectLivePendingSignup>>> & { readonly externalIssuer: string };

// The only decisions a join may act on: a fresh insert, directly or once the email proves free (the SQL
// repeats that check). An update, an adoption or any refusal means the identity is not a new account.
function insertOf(decision: ProvisionDecision): ProvisionInsert | null {
  if (decision.kind === "insert") {
    return decision;
  }
  if (decision.kind === "require-free-email" && decision.otherwise.kind === "insert") {
    return decision.otherwise;
  }
  return null;
}

export function createPendingSignup(ctx: SessionsContext): PendingSignupVerbs {
  async function recordPendingSignup(args: {
    readonly identity: ResolvedIdentity & { readonly externalId: ExternalId };
    readonly inviteTokenHash: string;
    readonly idToken: string | null;
  }): Promise<string> {
    const secret = ctx.mintPendingSecret();
    const secretHash = ctx.hashPendingSecret(secret);
    const at = ctx.now();
    const { identity } = args;
    await upsertPendingSignup(ctx.db, {
      subject: identity.externalId,
      externalIssuer: identity.externalIssuer,
      secretHash,
      handle: identity.handle,
      email: identity.email,
      groups: identity.groups,
      inviteTokenHash: args.inviteTokenHash,
      idToken: args.idToken !== null && args.idToken.length > 0 ? ctx.sealPendingIdToken(args.idToken, secretHash) : null,
      expiresAt: at + OIDC_PENDING_JOIN_TTL_MS,
    });
    return secret;
  }

  // SECURITY: a join binds the provider that verified its subject at the callback, and only while this box still
  // verifies that provider. After a switch the held subject is the old provider's, and the confirm would mint a session
  // on a provider the box no longer trusts, so the join reads as gone; the user signs in again under the new provider.
  // A row held before issuers were stored has none and reads as gone too.
  async function heldJoin(secretHash: string, at: number): Promise<HeldPendingSignup | undefined> {
    const row = await selectLivePendingSignup(ctx.db, secretHash, at);
    if (row === undefined || row.externalIssuer === null || row.externalIssuer !== ctx.subjectIssuer) {
      return undefined;
    }
    return { ...row, externalIssuer: row.externalIssuer };
  }

  async function readPendingSignup(secret: string): Promise<{ readonly inviteTokenHash: string } | null> {
    const row = await heldJoin(ctx.hashPendingSecret(secret), ctx.now());
    return row === undefined ? null : { inviteTokenHash: row.inviteTokenHash };
  }

  async function preparePendingSignup(args: { readonly secret: string; readonly requireApproval: boolean }): Promise<PendingSignupPlan | null> {
    const secretHash = ctx.hashPendingSecret(args.secret);
    const at = ctx.now();
    const row = await heldJoin(secretHash, at);
    if (row === undefined) {
      return null;
    }
    const identity: ResolvedIdentity & { readonly externalId: ExternalId } = {
      externalId: row.subject,
      externalIssuer: row.externalIssuer,
      handle: row.handle,
      email: row.email,
      groups: row.groups,
    };
    // The frozen groups decide again: a gate tightened since the callback refuses, and an owner-by-policy
    // identity never joins through an invite (the owner is seeded or adopted, never signed up).
    if (
      ctx.rolePolicy.deriveIdentityAccess(identity.handle, identity.groups).outcome === "deny" ||
      ctx.rolePolicy.isOwnerByPolicy(identity.handle, identity.groups)
    ) {
      return null;
    }
    // The local signup's handle rules: an invite is the one path where a stranger picks the handle, so a
    // reserved seed key, a mixed-script handle or one sharing a member's key never becomes a look-alike account.
    if (!admitsHandle(identity.handle) || ctx.rolePolicy.isReservedSignupHandle(identity.handle) || (await selectHandleKeyTaken(ctx.db, identity.handle))) {
      return null;
    }
    const subject = { externalId: identity.externalId, externalIssuer: identity.externalIssuer };
    const existing = (await selectForProvisionBySubject(ctx.db, subject)) ?? (await selectForProvisionByHandle(ctx.db, identity.handle));
    const ownerId = await selectOwnerUserId(ctx.db);
    // The invite is the JIT admission for this one identity; approval stays the caller's resolved flag. An invite is
    // never owner-claim proof (D258); owner-by-policy is refused above in any case.
    const insert = insertOf(
      decideProvision(
        existing,
        identity,
        { ownerId, rolePolicy: ctx.rolePolicy },
        { allowJitProvision: true, requireApproval: args.requireApproval, ownerClaimProven: false },
      ),
    );
    if (insert === null) {
      return null;
    }
    const sealed = sealedIdTokenOfPending(row);
    const userId = ctx.idSource.userId();
    return {
      inviteTokenHash: row.inviteTokenHash,
      userId,
      handle: identity.handle,
      enabled: insert.enabled,
      oidcIdToken: sealed === null ? null : ctx.openPendingIdToken(sealed, secretHash),
      statements: (admission) => ({
        take: statementToken(takePendingSignupStatement(ctx.db, secretHash, at)),
        account: awaitableStatementToken(
          insertPendingSignupUserStatement(
            ctx.db,
            {
              id: userId,
              handle: identity.handle,
              subject,
              email: identity.email,
              role: insert.resolvedRole,
              enabled: insert.enabled,
              at,
            },
            admission,
          ),
        ),
      }),
    };
  }

  return { recordPendingSignup, readPendingSignup, preparePendingSignup };
}
