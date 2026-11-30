// The boot issuer backfill labels a subject bound before `users.external_issuer` existed, once, with the provider the
// box verifies at that boot, or as unverified when it verifies none. Until it runs the subject matches no login; after
// it, no later run relabels it, so a box that changes providers later never reads old subjects as the new one's. The
// unlabelled row is the pre-column state only a migration leaves, so this suite plants it directly.
// @subject packages/server/src/domain/sessions/persistence/users.ts
import type { ResolvedIdentity } from "@orb/contracts/identity";
import { externalIdSchema, handleSchema } from "@orb/contracts/identity";
import { backfillSubjectIssuers } from "@orb/server/domain/sessions";
import { expect, test } from "@orb/testkit/node";
import { bootGrantFor } from "@orb/testkit/node/helpers";
import { seedUser } from "@orb/testkit/node/rows";

const HERON = externalIdSchema.parse("sub-heron");
const HANDLE = handleSchema.parse("heron");
const IDP = "https://idp.example/";
const OTHER_IDP = "https://other-idp.example/";

function heronLogin(externalIssuer: string | null): ResolvedIdentity {
  return { externalId: HERON, externalIssuer, handle: HANDLE, groups: [], email: null };
}

test("an unlabelled subject matches no login until the backfill records the box's issuer, and a later run relabels nothing", async ({ harness }) => {
  const heron = await seedUser(harness.db, { handle: HANDLE, externalId: HERON, externalIssuer: null }, harness.idSource);
  const { provisionIdentity, loadLoginIdentity } = harness.app.sessions;

  const beforeBackfill = await provisionIdentity(heronLogin(IDP), { ownerClaimProven: false });
  const labelled = await backfillSubjectIssuers(bootGrantFor(harness.db), IDP);
  const afterBackfill = await provisionIdentity(heronLogin(IDP), { ownerClaimProven: false });
  const relabelled = await backfillSubjectIssuers(bootGrantFor(harness.db), OTHER_IDP);

  expect({ beforeBackfill, labelled, relabelled }).toEqual({ beforeBackfill: { outcome: "denied" }, labelled: 1, relabelled: 0 });
  expect(afterBackfill).toMatchObject({ outcome: "provisioned", userId: heron.id });
  expect(await loadLoginIdentity(heron.id)).toEqual({ provider: "sso", issuer: IDP, subject: "sub-heron" });
});

test("on a box that verifies no provider the backfill labels the subject unverified, which no later provider takes over", async ({ harness }) => {
  const heron = await seedUser(harness.db, { handle: HANDLE, externalId: HERON, externalIssuer: null }, harness.idSource);
  const { provisionIdentity, loadLoginIdentity } = harness.app.sessions;

  const labelled = await backfillSubjectIssuers(bootGrantFor(harness.db), null);
  const relabelled = await backfillSubjectIssuers(bootGrantFor(harness.db), IDP);
  const verified = await provisionIdentity(heronLogin(IDP), { ownerClaimProven: false });
  const asserted = await provisionIdentity(heronLogin(null), { ownerClaimProven: false });

  expect({ labelled, relabelled, verified }).toEqual({ labelled: 1, relabelled: 0, verified: { outcome: "denied" } });
  expect(asserted).toMatchObject({ outcome: "provisioned", userId: heron.id });
  expect(await loadLoginIdentity(heron.id)).toEqual({ provider: "sso", subject: "sub-heron" });
});
