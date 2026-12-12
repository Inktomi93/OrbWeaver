// @subject packages/server/src/domain/credentials/verbs/record-probe-outcome.ts
// @subject packages/server/src/domain/credentials/persistence/queries.ts
// A key check's strike and clear bind to the sealed material the check sent in the statement itself. The verb's read
// sees the old key, its write is parked at the driver, and the owner replaces the key before the write runs: the write
// then touches nothing and the check answers that the key changed. The statement hold rides `createDb`'s
// `DbClientWrap`, the seam production's tracer uses; no module is replaced.
import type { CredentialHealth } from "@orb/contracts/credentials";
import { userCredentials } from "@orb/db";
import { testProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createDbStatementHold, createServerHarness, freshDb, makeKeyedEvidence, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { TEST_PROVIDER_ID } from "@orb/testkit/node/helpers";
import { getTableName } from "drizzle-orm";

const OLD_KEY = "write-race-old-key";
const NEW_KEY = "write-race-new-key";
const KEY_WRITE = new RegExp(`^update "${getTableName(userCredentials)}"`, "u");

interface Verdict {
  readonly result: CredentialHealth;
  /** Whether the owner revokes the key while the check is out: the clear only runs on a revoked key. */
  readonly revokedBefore: boolean;
  readonly answer: CredentialHealth["status"];
  readonly reasonAfter: string | null;
}

const VERDICTS = {
  ["a refusal's strike"]: {
    result: { status: "revoked", checkedAt: 0, reason: "scripted provider refusal" },
    revokedBefore: false,
    answer: "revoked",
    reasonAfter: "auth_failed",
  },
  ["an acceptance's clear"]: { result: { status: "ok", checkedAt: 0 }, revokedBefore: true, answer: "ok", reasonAfter: null },
} as const satisfies Record<string, Verdict>;

// Replaced: the new key keeps the owner's own revoke and no verdict is claimed for it. Unchanged (the positive control):
// the parked write lands.
const CASES = Object.entries(VERDICTS).flatMap(([name, verdict]) => [
  { name, verdict, replaced: true, expected: { status: "unchecked", reason: "user" } },
  { name, verdict, replaced: false, expected: { status: verdict.answer, reason: verdict.reasonAfter } },
]);

test.for(CASES)("$name, parked while the key is replaced: $replaced", async ({ verdict, replaced, expected }) => {
  const statements = createDbStatementHold();
  using held = await freshDb(statements.wrap);
  await using root = await createServerHarness({ db: held.db, secretBoxKey: SECRET_BOX_TEST_KEY, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const providerId = testProviderId(TEST_PROVIDER_ID);
  const { id: credentialId } = await root.services.credentials.add({ principal, provider: providerId, key: OLD_KEY });
  const credential = await makeKeyedEvidence(root, { ownerId: root.ownerId, credentialId, providerId });
  if (verdict.revokedBefore) {
    await root.services.credentials.markRevokedByUser({ principal, credentialId });
  }
  const reason = async (): Promise<string | null | undefined> =>
    (await root.services.credentials.list({ principal })).find((key) => key.id === credentialId)?.revokedReason;

  const write = statements.hold(KEY_WRITE);
  const outcome = root.services.credentials.recordProbeOutcome({ principal, credential, localEndpoint: () => Promise.resolve(false), result: verdict.result });
  try {
    await write.reached;
    write.disarm();
    if (replaced) {
      await root.services.credentials.replace({ principal, credentialId, key: NEW_KEY });
      await root.services.credentials.markRevokedByUser({ principal, credentialId });
    }
  } finally {
    write.release();
  }

  expect(await outcome).toMatchObject({ status: expected.status });
  expect(await reason()).toBe(expected.reason);
});
