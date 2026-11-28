// A start whose params fail their kind's schema is refused with a code only the server declares, so the contracts' refusal registry
// must not admit it: a client that read it would branch on a reason it cannot name.
// @subject packages/server/src/domain/workloads/substrate/params.ts
import { isRefusalReason, REFUSAL_REASONS } from "@orb/contracts/refusal";
import { DomainOperationError } from "@orb/kit/errors";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

test("a start with params its kind rejects is refused with a code the refusal registry does not admit", async () => {
  await using root = await createServerHarness({ startJobs: false });
  const owner = await root.principalFor(root.ownerId);
  const refusal = await root.services.workloads
    .start({ caller: owner, ownerId: owner.userId, mode: "singular", input: { kind: "compute-themes", params: { k: 0 } } })
    .then(
      () => null,
      (error: unknown) => error,
    );
  if (!(refusal instanceof DomainOperationError)) {
    throw new Error("The start was expected to be refused with a domain operation error");
  }
  expect(refusal.code).not.toBe("");
  expect(isRefusalReason(refusal.code)).toBe(false);
  // Control: the registry does admit a code the contracts declare, so the answer above is the registry's and not a broken guard.
  expect(isRefusalReason(REFUSAL_REASONS[0])).toBe(true);
});
