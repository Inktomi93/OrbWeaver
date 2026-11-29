// D60: an agent principal is one loginless `users` row an enabled human owns, and no sign-in path resolves to it.
// Storage-subject suite: the agent row has no production read by design.
// @subject packages/server/src/domain/sessions/persistence/users.ts
// @subject packages/server/src/domain/sessions/verbs/provision-agent-principal.ts
// @subject packages/server/src/domain/sessions/verbs/provision-identity.ts
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, authMeSchema, FORWARD_AUTH_TRUSTED_PROXIES_KEY, OIDC_ALLOWED_GROUPS_KEY } from "@orb/contracts/identity";
import type { LogLevel } from "@orb/contracts/settings";
import { users } from "@orb/db";
import type { UserId } from "@orb/kit/ids";
import { nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, createTestEnv } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { INSERT_MISS_EVENTS } from "#server/domain/sessions/contract/results.ts";

const MEMBER_GROUP = "agent-principal-members";
// The refused login's security events log at warn.
const EVENT_LEVEL = "warn" satisfies LogLevel;
const LOG_SCAN_LIMIT = 500;
const logRecordSchema = z.object({ event: z.string().optional() });

async function agentRowsOf(root: ServerTestHarness, ownerUserId: UserId): Promise<(typeof users.$inferSelect)[]> {
  return await root.db.select().from(users).where(eq(users.ownerUserId, ownerUserId));
}

async function mint(root: ServerTestHarness, ownerUserId: UserId): Promise<UserId> {
  return present(await root.app.sessions.provisionAgentPrincipal(ownerUserId));
}

test("the mint writes one loginless agent row for an enabled human, and nothing for a disabled human or an agent owner", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const disabled = await root.actor({ enabled: false });

  const agentId = await mint(root, member.id);
  expect(await agentRowsOf(root, member.id)).toEqual([
    expect.objectContaining({ id: agentId, kind: "agent", role: "user", enabled: true, passwordHash: null, externalId: null, email: null }),
  ]);

  expect(await root.app.sessions.provisionAgentPrincipal(disabled.id)).toBeNull();
  expect(await agentRowsOf(root, disabled.id)).toEqual([]);
  expect(await root.app.sessions.provisionAgentPrincipal(agentId)).toBeNull();
  expect(await agentRowsOf(root, agentId)).toEqual([]);
});

test("an owner disabled after the mint finds no agent, and the agent row stays", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const agentId = await mint(root, member.id);

  await root.services.admin.setEnabled({ principal: await root.principalFor(root.ownerId), userId: member.id, enabled: false });
  expect(await root.app.sessions.provisionAgentPrincipal(member.id)).toBeNull();
  expect((await agentRowsOf(root, member.id)).map(({ id }) => id)).toEqual([agentId]);
});

test("the mint is idempotent per owner, sequential and concurrent, and each owner's mint is their own", async () => {
  await using root = await createServerHarness();
  const first = await root.actor();
  const second = await root.actor();

  const minted = await mint(root, first.id);
  expect(await mint(root, first.id)).toBe(minted);
  expect(await Promise.all([mint(root, first.id), mint(root, first.id)])).toEqual([minted, minted]);
  expect((await agentRowsOf(root, first.id)).map(({ id }) => id)).toEqual([minted]);

  const [secondAgent, secondAgainAgent, ownerAgent] = await Promise.all([mint(root, second.id), mint(root, second.id), mint(root, root.ownerId)]);
  expect(secondAgainAgent).toBe(secondAgent);
  expect((await agentRowsOf(root, second.id)).map(({ id }) => id)).toEqual([secondAgent]);
  expect((await agentRowsOf(root, root.ownerId)).map(({ id }) => id)).toEqual([ownerAgent]);
  expect(secondAgent).not.toBe(minted);
  expect((await agentRowsOf(root, first.id)).map(({ id }) => id)).toEqual([minted]);
});

test("a session minted for an agent row never validates, while a human's does", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const agentId = await mint(root, member.id);

  const human = await root.app.sessions.create({ userId: member.id });
  expect(await root.app.sessions.validate(human.token)).toMatchObject({ userId: member.id });
  const forged = await root.app.sessions.create({ userId: agentId });
  expect(await root.app.sessions.validate(forged.token)).toBeNull();
});

function forwardHeaderRoot(): Promise<ServerTestHarness> {
  // Only this suite's group decides who may sign in, never a record default.
  const { OIDC_ADMIN_GROUPS: _admins, OIDC_ALLOWED_GROUPS: _allowed, OWNER_GROUP: _owners, ...base } = createTestEnv();
  return createServerHarness({
    logLevel: EVENT_LEVEL,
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

function eventsLogged(root: ServerTestHarness): readonly (string | undefined)[] {
  return root.observability.logLines(LOG_SCAN_LIMIT).map((line) => logRecordSchema.parse(JSON.parse(line)).event);
}

test("a proxy login presenting an agent's handle is refused under its own event and creates no account, while its human signs in", async () => {
  await using root = await forwardHeaderRoot();
  const member = await root.actor();
  await mint(root, member.id);
  const [agent] = nonEmpty(await agentRowsOf(root, member.id));

  expect(await proxyLogin(root, member.handle)).toMatchObject({ authenticated: true, handle: member.handle });
  expect(await proxyLogin(root, agent.handle)).toMatchObject({ authenticated: false, handle: null });
  expect((await root.db.select({ id: users.id }).from(users).where(eq(users.handle, agent.handle))).map(({ id }) => id)).toEqual([agent.id]);
  const events = eventsLogged(root);
  expect(events).toContain(INSERT_MISS_EVENTS.agentHandle);
  expect(events).not.toContain(INSERT_MISS_EVENTS.lostRace);
});
