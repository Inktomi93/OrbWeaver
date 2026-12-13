// @subject packages/server/src/entry/auth/seam.ts
// The buddy's agent row never becomes a caller (D60), so it can reach no user door: not the approval's install or
// install-and-enable, nor any other. The user's tap is the approval. The agent id is read from its row, as no door
// names it; the hatching user's own principal is the control.
import { users } from "@orb/db";
import { DomainForbiddenError } from "@orb/kit/errors";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { buddyModel } from "../buddy-model.ts";

test("the buddy's agent row resolves to no principal and no caller, while its hatching user's does", { tags: ["slow"], timeout: 60_000 }, async () => {
  await using root = await createServerHarness();
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  const [agent] = await root.db.select({ id: users.id }).from(users).where(eq(users.ownerUserId, member.id));
  if (agent === undefined) {
    throw new Error("the hatch wrote no agent row");
  }

  await expect(root.principalFor(agent.id)).rejects.toBeInstanceOf(DomainForbiddenError);
  // A request as the agent is anonymous: its row holds no session the cookie path admits.
  await expect((await root.internalCallerFor(agent.id)).sessions.me()).toThrowTRPCError("UNAUTHORIZED");
  expect((await root.principalFor(member.id)).userId).toBe(member.id);
  expect((await caller.sessions.me()).userId).toBe(member.id);
});
