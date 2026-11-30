// Boot step: record the issuer of every SSO subject bound before `users.external_issuer` existed, from this box's
// sign-in configuration at its first boot on the column.
//
// It is a boot step rather than a backfill in the migration because the issuer is env (`OIDC_ISSUER`, or the signed
// forward-header issuer), which no migration can read. It runs before compose: an unlabelled subject matches no login,
// so a bound account would refuse its own owner until this runs. Idempotent by predicate: every later bind records an
// issuer, the unverified marker included, so no unlabelled subject is ever written again and this is a no-op on every
// later boot. That one-time property is the guard: a step that relabelled on every boot would read old subjects as a
// new provider's after a switch.

import type { BootDatabaseHandle } from "@orb/db/wiring";
import { backfillSubjectIssuers } from "#domain/sessions";
import type { Logger } from "#foundation/observability";
import { getLog } from "#foundation/observability";

export interface BackfillSubjectIssuersDeps {
  readonly logger: Logger;
  readonly db: BootDatabaseHandle;
  /** The provider this box's sign-in verifies (`subjectIssuerOf`), or `null` when it verifies none. */
  readonly issuer: string | null;
}

/** Label every unlabelled subject with this box's subject issuer; returns how many rows it labelled. */
export async function backfillSubjectIssuersOnBoot(deps: BackfillSubjectIssuersDeps): Promise<number> {
  const labelled = await backfillSubjectIssuers(deps.db, deps.issuer);
  if (labelled > 0) {
    getLog(deps.logger).info(
      { labelled, issuer: deps.issuer },
      "boot/backfill-subject-issuers: recorded the issuer of subjects bound before issuers were stored",
    );
  }
  return labelled;
}
