// verb: recordProbeOutcome — the ROW half of a connection health probe. The connection domain resolves the
// row, dials the provider through the runtime's diagnostics, and hands the verdict here; this verb applies the
// consequences to `user_credentials` (only this domain writes it) and re-stamps `checkedAt` on its own clock.
//
// HONESTY INVARIANT (SID-01): `ok` is an EARNED green — a probe went out and the credential was accepted.
// `unchecked` carries NO row/breaker side-effect — it is the absence of a verdict, not a failure. Only a
// TRANSPORT failure strikes toward auto-revocation (3 strikes, `HEALTH_STRIKE_LIMIT`), and only an auth-class
// answer revokes outright; a loopback/LAN endpoint being unreachable is "the box is off" and strikes NOTHING
// (owner ruling). Throttled to one probe per credential per 60s window — the throttle is claimed HERE, after
// the dial, on the credential id, so a second ask inside the window answers `throttled` without a row write.
//
// SECURITY: a verdict judges the key material the probe SENT, carried as the resolve's opaque execution witness. A key
// replaced while the probe was in flight was never checked, so the answer is `unchecked` and nothing is written; the
// revoke and the clear also bind to that material in the statement itself, so a replace that lands between the read
// and the write is left alone and the check answers `unchecked`.

import type { CredentialHealth } from "@orb/contracts/credentials";
import { HTTP_STATUS_CLASS } from "@orb/kit/http-status";
import { getLog } from "#foundation/observability";
import type { RecordProbeOutcomeParams } from "#src/ports/credentials.ts";
import type { CapturedCredentialExecution } from "../contract/execution-witness.ts";
import type { CredentialContext, CredentialsService } from "../contract/service.ts";
import { clearRevokedExecution, fetchOwnedCredential, holdsExecutionMaterial, setRevokedById, strikeCredentialExecution } from "../persistence/queries.ts";
import { requireOwned } from "../substrate/credential-not-found.ts";
import { capturedCredentialExecution } from "../substrate/execution-witness.ts";

/** The answer for a key that changed while it was being checked: the stored key has no verdict yet. */
const KEY_CHANGED_DURING_CHECK = "the key changed while it was being checked; check it again";

interface Outcome {
  readonly captured: CapturedCredentialExecution;
  readonly revoked: boolean;
  readonly localEndpoint: RecordProbeOutcomeParams["localEndpoint"];
  readonly now: number;
}

function keyChanged(now: number): CredentialHealth {
  return { status: "unchecked", checkedAt: now, reason: KEY_CHANGED_DURING_CHECK };
}

async function applyOutcome(ctx: CredentialContext, args: Outcome, result: CredentialHealth): Promise<CredentialHealth> {
  const { captured, now } = args;
  const { ownerId, credentialId } = captured;
  if (result.status === "ok") {
    if (args.revoked && (await clearRevokedExecution(ctx.db, captured, now)).length === 0) {
      return keyChanged(now);
    }
    ctx.healthThrottle.resetStrikes(credentialId);
    return { status: "ok", checkedAt: now };
  }
  if (result.status === "revoked") {
    // The probe reached the provider and the provider rejected the key — the SAME fact the post-generation
    // strike-out records, so it carries the same persisted reason and the same material binding.
    const struck = await strikeCredentialExecution(ctx.db, captured, now);
    if (!struck.some((row) => row.applied)) {
      return keyChanged(now);
    }
    ctx.healthThrottle.resetStrikes(credentialId);
    return { status: "revoked", checkedAt: now, reason: result.reason };
  }
  if (result.status === "unreachable") {
    // A server that answered with a client error (a wrong path's 404) is up, so it strikes nothing; a 5xx is
    // often a proxy in front of a dead box, so it strikes like a transport failure.
    const answeredUp = result.httpStatus !== undefined && result.httpStatus < HTTP_STATUS_CLASS.serverError;
    if (answeredUp || (await args.localEndpoint())) {
      return { ...result, checkedAt: now };
    }
    const { strikes, limitHit } = ctx.healthThrottle.recordStrike(credentialId);
    if (limitHit) {
      // `unreachable`, NOT `auth_failed`: nothing ever answered, so nothing has judged the key. The fact is about the
      // endpoint, which a replaced key shares, so it binds to the row and not to the material.
      await setRevokedById(ctx.db, { ownerId, credentialId, revokedAt: now, reason: "unreachable" });
      getLog(ctx.logger).warn({ credentialId, strikes }, "credentials: health probe strike-limit hit — marking revoked despite no auth classification");
      return { status: "revoked", checkedAt: now, reason: result.reason };
    }
    return { status: "unreachable", checkedAt: now, reason: result.reason };
  }
  if (result.status === "unchecked") {
    return { status: "unchecked", checkedAt: now, reason: result.reason };
  }
  return result;
}

export function createRecordProbeOutcome(ctx: CredentialContext): CredentialsService["recordProbeOutcome"] {
  return async (params: RecordProbeOutcomeParams): Promise<CredentialHealth> => {
    const ownerId = params.principal.userId;
    const { credentialId } = params.credential;
    const captured = capturedCredentialExecution(params.credential.executionWitness);
    // The witness names one owner's key; any other pairing is a caller bug, refused as the key not being the caller's.
    const owned = captured.ownerId === ownerId && captured.credentialId === credentialId;
    const row = requireOwned(owned ? await fetchOwnedCredential(ctx.db, ownerId, credentialId) : undefined, credentialId);
    const now = ctx.now();
    if (params.result.status === "unchecked") {
      // No verdict claims no throttle window: nothing went out.
      return { status: "unchecked", checkedAt: now, reason: params.result.reason };
    }
    if (!holdsExecutionMaterial(row, captured)) {
      // A replaced key claims no throttle window either: the key the owner now holds was never checked.
      return keyChanged(now);
    }
    const throttledAt = ctx.healthThrottle.beginProbe(credentialId, now);
    if (throttledAt !== null) {
      return { status: "throttled", checkedAt: throttledAt };
    }
    return applyOutcome(ctx, { captured, revoked: row.revokedAt !== null, localEndpoint: params.localEndpoint, now }, params.result);
  };
}
