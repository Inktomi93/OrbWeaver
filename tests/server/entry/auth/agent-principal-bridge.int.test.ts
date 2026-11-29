// D60: no `Principal` construction site resolves an agent row. The frozen-host bridge maps a bare user id with no
// request behind it, so it refuses an agent id by throwing instead of minting.
// @subject packages/server/src/entry/auth/seam.ts
import { DomainForbiddenError } from "@orb/kit/errors";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

test("the frozen-host bridge refuses an agent id and mints nothing, while the agent's human resolves", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const agentId = present(await root.app.sessions.provisionAgentPrincipal(member.id));

  expect(await root.principalFor(member.id)).toMatchObject({ userId: member.id, handle: member.handle });
  await expect(root.principalFor(agentId)).rejects.toBeInstanceOf(DomainForbiddenError);
});
