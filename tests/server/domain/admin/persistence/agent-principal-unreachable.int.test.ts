// D60: a buddy's agent principal is its human's alone. The admin table never lists it, and no admin verb reaches it,
// for the owner role or a delegated admin, so its stored row stays byte-for-byte unchanged.
// @subject packages/server/src/domain/admin/persistence/queries.ts
// @subject packages/server/src/domain/admin/verbs/list-users.ts
// @subject packages/server/src/domain/admin/verbs/link-sso-identity.ts
// @subject packages/server/src/domain/admin/verbs/reset-password.ts
// @subject packages/server/src/domain/admin/verbs/set-enabled.ts
// @subject packages/server/src/domain/admin/verbs/set-role.ts

import type { Principal } from "@orb/contracts/identity";
import { externalIdSchema } from "@orb/contracts/identity";
import { users } from "@orb/db";
import { DomainNotFoundError } from "@orb/kit/errors";
import type { UserId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { buddyModel } from "../../buddy/buddy-model.ts";

type AdminServices = ServerTestHarness["services"]["admin"];

// Every admin verb that names a target account. `setRole` is the owner's alone, so only the owner reaches its target read.
const TARGET_VERBS: Readonly<
  Record<"setRole" | "setEnabled" | "resetPassword" | "linkSsoIdentity", (admin: AdminServices, principal: Principal, userId: UserId) => Promise<unknown>>
> = {
  setRole: (admin, principal, userId) => admin.setRole({ principal, userId, role: "admin" }),
  setEnabled: (admin, principal, userId) => admin.setEnabled({ principal, userId, enabled: false }),
  resetPassword: (admin, principal, userId) => admin.resetPassword({ principal, userId, password: "agent-takeover-password" }),
  linkSsoIdentity: (admin, principal, userId) => admin.linkSsoIdentity({ principal, userId, externalId: externalIdSchema.parse(`agent-takeover-${userId}`) }),
};

test("neither the owner nor an admin lists or changes another user's agent principal, while both still manage that user", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const delegate = await root.actor({ role: "admin" });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  await (await root.internalCallerFor(member.id)).buddy.hatch({ grants: [], connectionId: await buddyModel(await root.internalCallerFor(member.id)) });
  const agent = await root.db.select().from(users).where(eq(users.ownerUserId, member.id)).get();
  if (agent === undefined) {
    throw new Error("the hatch minted no agent row");
  }

  const owner = await root.principalFor(root.ownerId);
  const admin = await root.principalFor(delegate.id);
  for (const principal of [owner, admin]) {
    const listed = (await root.services.admin.listUsers({ principal })).map(({ id }) => id);
    expect(listed).toContain(member.id);
    expect(listed).not.toContain(agent.id);
  }
  for (const [verb, call] of Object.entries(TARGET_VERBS)) {
    await expect(call(root.services.admin, owner, agent.id), `owner ${verb}`).rejects.toBeInstanceOf(DomainNotFoundError);
  }
  for (const verb of ["setEnabled", "resetPassword", "linkSsoIdentity"] as const) {
    await expect(TARGET_VERBS[verb](root.services.admin, admin, agent.id), `admin ${verb}`).rejects.toBeInstanceOf(DomainNotFoundError);
  }
  expect(await root.db.select().from(users).where(eq(users.id, agent.id)).get()).toEqual(agent);

  await TARGET_VERBS.setEnabled(root.services.admin, await root.principalFor(delegate.id), member.id);
  expect(await root.db.select({ enabled: users.enabled }).from(users).where(eq(users.id, member.id)).get()).toEqual({ enabled: false });
});
