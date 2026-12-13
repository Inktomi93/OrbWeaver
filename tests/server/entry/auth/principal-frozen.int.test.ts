// A minted Principal is frozen. TypeScript lets a readonly-field value be held through a mutable-field type with no
// cast, so only the freeze stops a write through that alias from re-pointing which account a caller is, or pays.
// @subject packages/server/src/entry/auth/request-principal-mint.ts
// @subject packages/server/src/entry/auth/principal-mint.ts
import type { UserId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

test("a write through a mutable alias of a request or row-resolved Principal throws and leaves the account as minted", async () => {
  await using root = await createServerHarness({ startJobs: false });
  const victim = (await root.actor()).id;
  const admitted = await root.requestPrincipalFor(root.ownerId);
  for (const principal of [admitted, await root.principalFor(root.ownerId)]) {
    const alias: { userId: UserId } = principal;
    expect(() => {
      alias.userId = victim;
    }).toThrow(TypeError);
    expect(principal.userId).toBe(root.ownerId);
  }
  // A copy is a separate object the caller owns, so building one from a Principal stays possible.
  const copy: { userId: UserId } = { ...admitted };
  copy.userId = victim;
  expect(copy.userId).toBe(victim);
});
