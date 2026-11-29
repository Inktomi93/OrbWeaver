// D362: a backup records its maker's login identity, the SSO subject of an account bound to one, else its handle, and a
// recorded account matches the caller by id first, then by that identity. An agent row (D60) never signs in, so it
// has no login identity and nothing matches it by one.
import { externalIdSchema, handleSchema } from "@orb/contracts/identity";
import type { RecordedAccount, RecordedAccountMatch } from "@orb/contracts/session";
import type { UserId } from "@orb/kit/ids";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

const subject = externalIdSchema.parse("sub-heron");

test("a login identity is the account's SSO subject, else its handle, and an agent or an unknown id has none", async () => {
  await using root = await createServerHarness();
  const local = await root.actor({ handle: handleSchema.parse("plover") });
  const sso = await root.actor({ handle: handleSchema.parse("heron"), externalId: subject });
  const agent = present(await root.app.sessions.provisionAgentPrincipal(local.id));
  const { loadLoginIdentity } = root.app.sessions;

  expect({
    local: await loadLoginIdentity(local.id),
    sso: await loadLoginIdentity(sso.id),
    agent: await loadLoginIdentity(agent),
    unknown: await loadLoginIdentity(root.idSource.userId()),
  }).toEqual({
    local: { provider: "local", handle: "plover" },
    sso: { provider: "sso", subject: "sub-heron" },
    agent: null,
    unknown: null,
  });
});

test("a recorded account matches by id first, then by login identity, and each miss names its reason", async () => {
  await using root = await createServerHarness();
  const caller = await root.actor({ handle: handleSchema.parse("Curlew") });
  const other = await root.actor({ handle: handleSchema.parse("dunlin") });
  const agent = present(await root.app.sessions.provisionAgentPrincipal(caller.id));
  const agentHandle = present(await root.app.sessions.loadUserById(agent)).handle;
  const unheld = root.idSource.userId();
  const login = (handle: string): RecordedAccount["identity"] => ({ provider: "local", handle: handleSchema.parse(handle) });
  const match = (userId: UserId, recorded: RecordedAccount): Promise<RecordedAccountMatch> => root.app.sessions.matchRecordedAccount(userId, recorded);

  expect({
    sameIdNoIdentity: await match(caller.id, { userId: caller.id, identity: null }),
    sameIdOtherIdentity: await match(caller.id, { userId: caller.id, identity: login("dunlin") }),
    newIdSameHandle: await match(caller.id, { userId: unheld, identity: login("Curlew") }),
    newIdCaseVariant: await match(caller.id, { userId: unheld, identity: login("curlew") }),
    newIdNoIdentity: await match(caller.id, { userId: unheld, identity: null }),
    newIdOtherHandle: await match(caller.id, { userId: unheld, identity: login("dunlin") }),
    newIdSubjectOfHandleText: await match(caller.id, { userId: unheld, identity: { provider: "sso", subject: externalIdSchema.parse("Curlew") } }),
    heldIdCallerHandle: await match(caller.id, { userId: other.id, identity: login("Curlew") }),
    heldAgentIdCallerHandle: await match(caller.id, { userId: agent, identity: login("Curlew") }),
    agentByItsHandle: await match(agent, { userId: unheld, identity: login(agentHandle) }),
  }).toEqual({
    sameIdNoIdentity: { match: true },
    sameIdOtherIdentity: { match: true },
    newIdSameHandle: { match: true },
    newIdCaseVariant: { match: true },
    newIdNoIdentity: { match: false, refusal: "no-identity" },
    newIdOtherHandle: { match: false, refusal: "other-identity" },
    newIdSubjectOfHandleText: { match: false, refusal: "other-identity" },
    heldIdCallerHandle: { match: false, refusal: "id-held" },
    heldAgentIdCallerHandle: { match: false, refusal: "id-held" },
    agentByItsHandle: { match: false, refusal: "other-identity" },
  });
});
