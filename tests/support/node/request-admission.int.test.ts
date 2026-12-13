// The harness admits an internal caller through the request seam's cookie path with a real session, so an account the
// seam refuses over HTTP is anonymous to an internal caller and has no request Principal.
// @subject packages/server/src/entry/auth/seam.ts
import { expect, test } from "./fixtures.ts";
import { createServerHarness } from "./server.ts";

test("a disabled account is anonymous to an internal caller and has no request Principal, and is admitted again once re-enabled", async () => {
  await using root = await createServerHarness({ startJobs: false });
  const admin = await root.requestPrincipalFor(root.ownerId);
  const member = await root.actor();
  const setEnabled = (enabled: boolean): Promise<unknown> => root.services.admin.setEnabled({ principal: admin, userId: member.id, enabled });

  expect((await (await root.internalCallerFor(member.id)).sessions.me()).userId).toBe(member.id);
  expect((await root.requestPrincipalFor(member.id)).userId).toBe(member.id);

  await setEnabled(false);
  await expect((await root.internalCallerFor(member.id)).sessions.me()).toThrowTRPCError("UNAUTHORIZED");
  await expect(root.requestPrincipalFor(member.id)).rejects.toThrow(/the request seam refused/);
  // The stored-id resolver reads no enabled gate, which is why `ownFunderOf` refuses its Principal by type.
  expect((await root.principalFor(member.id)).userId).toBe(member.id);

  await setEnabled(true);
  expect((await (await root.internalCallerFor(member.id)).sessions.me()).userId).toBe(member.id);
  expect((await root.requestPrincipalFor(member.id)).userId).toBe(member.id);
});

test("an agent account is anonymous to an internal caller and has no request Principal", async () => {
  await using root = await createServerHarness({ startJobs: false });
  const agentId = await root.app.sessions.provisionAgentPrincipal(root.ownerId);
  if (agentId === null) {
    throw new Error("the owner's agent principal was not minted");
  }

  await expect((await root.internalCallerFor(agentId)).sessions.me()).toThrowTRPCError("UNAUTHORIZED");
  await expect(root.requestPrincipalFor(agentId)).rejects.toThrow(/the request seam refused/);
  const unknown = root.idSource.userId();
  await expect((await root.internalCallerFor(unknown)).sessions.me()).toThrowTRPCError("UNAUTHORIZED");
  expect((await (await root.internalCallerFor(root.ownerId)).sessions.me()).userId).toBe(root.ownerId);
});
