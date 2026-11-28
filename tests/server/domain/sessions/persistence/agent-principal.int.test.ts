// D60: a buddy's agent principal is one loginless `users` row its human owns, minted only while the instance switch
// is on, and no sign-in path resolves to it. Storage-subject suite: the agent row has no production read by design.
// @subject packages/server/src/domain/sessions/persistence/users.ts
// @subject packages/server/src/domain/sessions/verbs/provision-agent-principal.ts
// @subject packages/server/src/domain/buddy/verbs/hatch.ts
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, authMeSchema, FORWARD_AUTH_TRUSTED_PROXIES_KEY, OIDC_ALLOWED_GROUPS_KEY } from "@orb/contracts/identity";
import { users } from "@orb/db";
import type { UserId } from "@orb/kit/ids";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, createTestEnv } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";

const MEMBER_GROUP = "agent-principal-members";

async function agentRowsOf(root: ServerTestHarness, ownerUserId: UserId): Promise<(typeof users.$inferSelect)[]> {
  return await root.db.select().from(users).where(eq(users.ownerUserId, ownerUserId));
}

/** The one agent row a hatch left for `ownerUserId`. */
async function agentOf(root: ServerTestHarness, ownerUserId: UserId): Promise<typeof users.$inferSelect> {
  const [agent] = nonEmpty(await agentRowsOf(root, ownerUserId));
  return agent;
}

async function turnBuddyOn(root: ServerTestHarness): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
}

async function hatch(root: ServerTestHarness, userId: UserId): Promise<void> {
  await (await root.internalCallerFor(userId)).buddy.hatch();
}

test("a hatch while the instance switch is off writes nothing; switched on, it mints one loginless agent row its user owns", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();

  await expect(hatch(root, member.id)).rejects.toMatchObject({ code: "BAD_REQUEST", cause: { code: BUDDY_OP_CODES.disabled } });
  expect(await agentRowsOf(root, member.id)).toEqual([]);

  await turnBuddyOn(root);
  await hatch(root, member.id);
  expect(await agentRowsOf(root, member.id)).toEqual([
    expect.objectContaining({ kind: "agent", ownerUserId: member.id, role: "user", enabled: true, passwordHash: null, externalId: null, email: null }),
  ]);
});

test("hatch is idempotent per user, sequential and concurrent, and each user's hatch mints only their own", async () => {
  await using root = await createServerHarness();
  const first = await root.actor();
  const second = await root.actor();
  await turnBuddyOn(root);

  await hatch(root, first.id);
  const minted = await agentOf(root, first.id);
  await hatch(root, first.id);
  await Promise.all([hatch(root, first.id), hatch(root, first.id)]);
  expect((await agentRowsOf(root, first.id)).map(({ id }) => id)).toEqual([minted.id]);

  await Promise.all([hatch(root, second.id), hatch(root, second.id), hatch(root, root.ownerId)]);
  const secondAgents = await agentRowsOf(root, second.id);
  expect(secondAgents).toHaveLength(1);
  expect(await agentRowsOf(root, root.ownerId)).toHaveLength(1);
  expect(nonEmpty(secondAgents)[0].id).not.toBe(minted.id);
  expect((await agentRowsOf(root, first.id)).map(({ id }) => id)).toEqual([minted.id]);
});

test("a session minted for an agent row never validates, while a human's does", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  await turnBuddyOn(root);
  await hatch(root, member.id);
  const agent = await agentOf(root, member.id);

  const human = await root.app.sessions.create({ userId: member.id });
  expect(await root.app.sessions.validate(human.token)).toMatchObject({ userId: member.id });
  const forged = await root.app.sessions.create({ userId: agent.id });
  expect(await root.app.sessions.validate(forged.token)).toBeNull();
});

function forwardHeaderRoot(): Promise<ServerTestHarness> {
  // Only this suite's group decides who may sign in, never a record default.
  const { OIDC_ADMIN_GROUPS: _admins, OIDC_ALLOWED_GROUPS: _allowed, OWNER_GROUP: _owners, ...base } = createTestEnv();
  return createServerHarness({
    rolePolicyConfig: { ...base, [OIDC_ALLOWED_GROUPS_KEY]: MEMBER_GROUP },
    env: { [AUTH_MODE_KEY]: "forward-header", [AUTH_FALLBACK_KEY]: "deny", [FORWARD_AUTH_TRUSTED_PROXIES_KEY]: "127.0.0.1/32" },
    physicalPeer: () => "127.0.0.1",
  });
}

// The Authelia arm carries no stable subject, so the proxy's handle alone names the account.
async function proxyLogin(root: ServerTestHarness, handle: string): Promise<ReturnType<typeof authMeSchema.parse>> {
  const response = await root.http.request("/api/auth/me", { headers: { "remote-user": handle, "remote-groups": MEMBER_GROUP } });
  expect(response.status).toBe(200);
  return authMeSchema.parse(await response.json());
}

test("a proxy login presenting an agent's handle is refused and creates no account, while its human signs in", async () => {
  await using root = await forwardHeaderRoot();
  const member = await root.actor();
  await turnBuddyOn(root);
  await hatch(root, member.id);
  const agent = await agentOf(root, member.id);

  expect(await proxyLogin(root, member.handle)).toMatchObject({ authenticated: true, handle: member.handle });
  expect(await proxyLogin(root, agent.handle)).toMatchObject({ authenticated: false, handle: null });
  expect((await root.db.select({ id: users.id }).from(users).where(eq(users.handle, agent.handle))).map(({ id }) => id)).toEqual([agent.id]);
});
