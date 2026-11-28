// Owner-target validity is distinct from caller privilege; exercise both through the composed service.
// @subject packages/server/src/domain/admin/guard.ts
// @subject packages/server/src/domain/admin/verbs/create-user.ts
// @subject packages/server/src/domain/admin/verbs/link-sso-identity.ts
// @subject packages/server/src/domain/admin/verbs/reset-password.ts
// @subject packages/server/src/domain/admin/verbs/set-enabled.ts
// @subject packages/server/src/domain/admin/verbs/set-role.ts
import { adminUserViewSchema } from "@orb/contracts/identity";
import { sessionViewSchema } from "@orb/contracts/session";
import type { Handle } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { vi } from "vitest";
import { ADMIN_OP_CODES } from "#server/domain/admin/contract/errors.ts";

const PASSWORD = "native-owner-boundary-password";
const PRIVATE_PASSWORD_HASH = "private-password-hash";
const PRIVATE_SESSION_HASH = "private-session-hash";

test("admin wire schemas preserve composed views and the router refuses private extra fields", async () => {
  await using root = await createServerHarness();
  const owner = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(owner.userId);
  const target = await root.actor();
  await root.app.sessions.create({ userId: target.id });
  const userViews = await caller.admin.listUsers();
  expect(userViews.map((view) => adminUserViewSchema.parse(view))).toEqual(userViews);
  const devices = await caller.admin.listSessions({ userId: target.id });
  expect(devices).toHaveLength(1);
  expect(devices.map((view) => sessionViewSchema.parse(view))).toEqual(devices);
  // The device row names no user: the admin asked for this user's list, and no reader needs the id echoed back.
  expect(Object.keys(nonEmpty(devices)[0]).sort()).toEqual(["expiresAt", "id", "lastSeenAt", "revokedAt", "userAgent"]);
  expect(Object.isFrozen(devices[0])).toBe(true);
  const internalUsers = await root.services.admin.listUsers({ principal: owner });
  using listUsers = vi.spyOn(root.services.admin, "listUsers");
  listUsers.mockResolvedValueOnce(internalUsers.map((view) => ({ ...view, passwordHash: PRIVATE_PASSWORD_HASH })));
  await expect(caller.admin.listUsers()).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: "Output validation failed" });
  expect(nonEmpty(userViews).every((view) => !adminUserViewSchema.safeParse({ ...view, passwordHash: PRIVATE_PASSWORD_HASH }).success)).toBe(true);
  using listSessions = vi.spyOn(root.services.admin, "listSessions");
  listSessions.mockResolvedValueOnce(devices.map((view) => ({ ...view, tokenHash: PRIVATE_SESSION_HASH })));
  await expect(caller.admin.listSessions({ userId: target.id })).rejects.toMatchObject({
    code: "INTERNAL_SERVER_ERROR",
    message: "Output validation failed",
  });
  expect(nonEmpty(devices).every((view) => !sessionViewSchema.safeParse({ ...view, tokenHash: PRIVATE_SESSION_HASH }).success)).toBe(true);
});

test("owner includes delegated admin work while a delegate cannot grant elevated roles or create another owner", async () => {
  await using root = await createServerHarness();
  const owner = await root.principalFor(root.ownerId);
  const delegate = await root.actor({ role: "admin" });
  const admin = await root.principalFor(delegate.id);
  const member = await root.actor();
  const ordinary = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(owner.userId);
  const created = await root.services.admin.createUser({ principal: owner, handle: castId<Handle>("owner-created-user"), password: PASSWORD });
  const delegated = await root.services.admin.createUser({ principal: admin, handle: castId<Handle>("admin-created-user"), password: PASSWORD });
  expect(typeof created.role).toBe("object");
  expect(Object.isFrozen(created.role)).toBe(true);
  expect(Object.keys(created.role)).toEqual([]);
  const targets = await caller.admin.listUsers();
  expect(targets.find(({ id }) => id === created.id)).toMatchObject({ role: "user" });
  expect(targets.find(({ id }) => id === delegated.id)).toMatchObject({ role: "user" });
  await expect(root.services.admin.createUser({ principal: ordinary, handle: castId<Handle>("member-must-not-create"), password: PASSWORD })).rejects.toThrow(
    "requires admin privilege",
  );
  await expect(
    root.services.admin.createUser({ principal: admin, handle: castId<Handle>("delegate-must-not-mint-admin"), role: "admin", password: PASSWORD }),
  ).rejects.toThrow("requires owner privilege");
  await expect(root.services.admin.setRole({ principal: admin, userId: delegated.id, role: "admin" })).rejects.toThrow("requires owner privilege");
  await expect(
    root.services.admin.createUser({ principal: owner, handle: castId<Handle>("second-owner-must-not-exist"), role: "owner", password: PASSWORD }),
  ).rejects.toMatchObject({ code: ADMIN_OP_CODES.cannotGrantOwner });
  expect((await caller.admin.listUsers()).filter(({ role }) => role === "owner").map(({ id }) => ({ id }))).toEqual([{ id: root.ownerId }]);
  expect(await caller.admin.setRole({ userId: owner.userId, role: "owner" })).toMatchObject({ id: owner.userId, role: "owner" });
  await expect(root.services.admin.setRole({ principal: owner, userId: owner.userId, role: "admin" })).rejects.toMatchObject({
    code: ADMIN_OP_CODES.cannotModifyOwner,
  });
  expect(await root.app.sessions.loadUserById(delegated.id)).toMatchObject({ enabled: true });
  expect(await (await root.internalCallerFor(delegated.id)).sessions.me()).toMatchObject({ globalRole: "user" });
});
