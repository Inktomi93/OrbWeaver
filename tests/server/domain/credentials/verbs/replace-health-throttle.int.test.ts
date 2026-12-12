// @subject packages/server/src/domain/credentials/verbs/replace.ts
// @subject packages/server/src/domain/credentials/substrate/health-throttle.ts
// A replaced key is a key no check has seen: it starts with no throttle window and no unreachable streak, so a check
// right after the replace answers for the new key, and the old key's failed dials do not count toward revoking it.
import type { CredentialHealth } from "@orb/contracts/credentials";
import type { UserCredentialId } from "@orb/kit/ids";
import { CREDENTIALS_OP_CODES } from "@orb/server/domain/credentials";
import { testProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makeKeyedEvidence, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { TEST_PROVIDER_ID } from "@orb/testkit/node/helpers";

const OLD_KEY = "throttle-replace-old-key";
const NEW_KEY = "throttle-replace-new-key";
const OTHER_KEY = "throttle-replace-other-key";
// Past the one-check-a-minute window.
const PROBE_GAP_MS = 120_000;
// A ceiling on the streak loop, so a streak that never revokes fails instead of spinning.
const MAX_STRIKES = 10;
const ACCEPTED = { status: "ok", checkedAt: 0 } satisfies CredentialHealth;
const NO_ANSWER = { status: "unreachable", checkedAt: 0, reason: "scripted dial failure" } satisfies CredentialHealth;

interface Keys {
  readonly root: ServerTestHarness;
  readonly add: (key: string) => Promise<UserCredentialId>;
  readonly revokedReason: (credentialId: UserCredentialId) => Promise<string | null | undefined>;
  /** Record one check of the key as stored now, with the evidence a check would resolve. */
  readonly check: (credentialId: UserCredentialId, result: CredentialHealth) => Promise<CredentialHealth>;
  readonly replace: (credentialId: UserCredentialId) => Promise<unknown>;
}

async function keys(stack: AsyncDisposableStack): Promise<Keys> {
  const root = stack.use(await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, startJobs: false }));
  const principal = await root.principalFor(root.ownerId);
  const providerId = testProviderId(TEST_PROVIDER_ID);
  return {
    root,
    add: async (key) => (await root.services.credentials.add({ principal, provider: providerId, key, label: key })).id,
    revokedReason: async (credentialId) => (await root.services.credentials.list({ principal })).find((key) => key.id === credentialId)?.revokedReason,
    check: async (credentialId, result) =>
      root.services.credentials.recordProbeOutcome({
        principal,
        credential: await makeKeyedEvidence(root, { ownerId: root.ownerId, credentialId, providerId }),
        localEndpoint: () => Promise.resolve(false),
        result,
      }),
    replace: (credentialId) => root.services.credentials.replace({ principal, credentialId, key: NEW_KEY }),
  };
}

/** Unanswered checks, one per window, until the key is revoked: how many it took. */
async function strikesToRevoke(subject: Keys, credentialId: UserCredentialId): Promise<number> {
  for (let strikes = 1; strikes <= MAX_STRIKES; strikes += 1) {
    const health = await subject.check(credentialId, NO_ANSWER);
    subject.root.clock.advance(PROBE_GAP_MS);
    if (health.status === "revoked") {
      return strikes;
    }
  }
  throw new Error("unanswered checks never revoked the key");
}

test("a check right after a replace answers for the new key, not with the old key's throttle window", async () => {
  await using stack = new AsyncDisposableStack();
  const subject = await keys(stack);
  const credentialId = await subject.add(OLD_KEY);
  const checkedAt = subject.root.clock.now();
  expect(await subject.check(credentialId, ACCEPTED)).toEqual({ status: "ok", checkedAt });
  await subject.replace(credentialId);

  expect(await subject.check(credentialId, ACCEPTED)).toEqual({ status: "ok", checkedAt });
  // Positive control: inside the new key's own window, a second check is throttled.
  expect(await subject.check(credentialId, ACCEPTED)).toEqual({ status: "throttled", checkedAt });
});

test("a replace forgets only its own key: a sibling key and another owner's key keep their windows", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY, startJobs: false });
  const providerId = testProviderId(TEST_PROVIDER_ID);
  const owner = await root.principalFor(root.ownerId);
  const other = await root.principalFor((await root.actor()).id);
  type Principal = typeof owner;
  const add = async (principal: Principal, key: string): Promise<UserCredentialId> =>
    (await root.services.credentials.add({ principal, provider: providerId, key, label: key })).id;
  const check = async (principal: Principal, credentialId: UserCredentialId): Promise<CredentialHealth> =>
    root.services.credentials.recordProbeOutcome({
      principal,
      credential: await makeKeyedEvidence(root, { ownerId: principal.userId, credentialId, providerId }),
      localEndpoint: () => Promise.resolve(false),
      result: ACCEPTED,
    });
  const mine = await add(owner, OLD_KEY);
  const sibling = await add(owner, OTHER_KEY);
  const theirs = await add(other, OTHER_KEY);
  const checkedAt = root.clock.now();
  for (const [principal, credentialId] of [
    [owner, mine],
    [owner, sibling],
    [other, theirs],
  ] as const) {
    expect(await check(principal, credentialId)).toEqual({ status: "ok", checkedAt });
  }

  await root.services.credentials.replace({ principal: owner, credentialId: mine, key: NEW_KEY });
  expect(await check(owner, sibling)).toEqual({ status: "throttled", checkedAt });
  expect(await check(other, theirs)).toEqual({ status: "throttled", checkedAt });
  // Another owner cannot replace the sibling, so cannot reset its window either.
  await expect(root.services.credentials.replace({ principal: other, credentialId: sibling, key: NEW_KEY })).rejects.toMatchObject({
    code: CREDENTIALS_OP_CODES.notFound,
  });
  expect(await check(owner, sibling)).toEqual({ status: "throttled", checkedAt });
  // Positive control: the replaced key itself is checkable at once.
  expect(await check(owner, mine)).toEqual({ status: "ok", checkedAt });
});

test("the old key's unreachable streak does not count toward revoking its replacement", async () => {
  await using stack = new AsyncDisposableStack();
  const subject = await keys(stack);
  // Positive control: a key no check has seen takes this many unanswered checks to revoke, and more than one.
  const fresh = await strikesToRevoke(subject, await subject.add(OTHER_KEY));
  expect(fresh).toBeGreaterThan(1);

  const credentialId = await subject.add(OLD_KEY);
  expect(await subject.check(credentialId, NO_ANSWER)).toMatchObject({ status: "unreachable" });
  subject.root.clock.advance(PROBE_GAP_MS);
  await subject.replace(credentialId);

  expect(await strikesToRevoke(subject, credentialId)).toBe(fresh);
  expect(await subject.revokedReason(credentialId)).toBe("unreachable");
});
