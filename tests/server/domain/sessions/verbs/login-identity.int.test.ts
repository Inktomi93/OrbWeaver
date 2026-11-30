// D362: a backup records its maker's login identity, the SSO subject and the identity provider this box verifies for
// an account bound to one, else its handle, and a recorded account matches the caller by id first, then by that
// identity. An agent row (D60) never signs in, so it has no login identity and nothing matches it by one.
import { externalIdSchema, handleSchema } from "@orb/contracts/identity";
import type { LoginIdentity, RecordedAccount, RecordedAccountMatch } from "@orb/contracts/session";
import type { UserId } from "@orb/kit/ids";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

const HERON = externalIdSchema.parse("sub-heron");
const IDP = "https://idp.example/";
const OTHER_IDP = "https://other-idp.example/";

test("a login identity is the account's SSO subject and this box's identity provider, else its handle, and an agent or an unknown id has none", async () => {
  await using root = await createServerHarness();
  const local = await root.actor({ handle: handleSchema.parse("plover") });
  const sso = await root.actor({ handle: handleSchema.parse("heron"), externalId: HERON });
  const agent = present(await root.app.sessions.provisionAgentPrincipal(local.id));
  const { loadLoginIdentity } = root.app.sessions;

  expect({
    local: await loadLoginIdentity(local.id, IDP),
    ssoWithProvider: await loadLoginIdentity(sso.id, IDP),
    ssoWithoutProvider: await loadLoginIdentity(sso.id, null),
    agent: await loadLoginIdentity(agent, IDP),
    unknown: await loadLoginIdentity(root.idSource.userId(), IDP),
  }).toEqual({
    local: { provider: "local", handle: "plover" },
    ssoWithProvider: { provider: "sso", issuer: IDP, subject: "sub-heron" },
    ssoWithoutProvider: { provider: "sso", subject: "sub-heron" },
    agent: null,
    unknown: null,
  });
});

test("a recorded account matches by id first, then by login identity, and each miss names its reason", async () => {
  await using root = await createServerHarness();
  const caller = await root.actor({ handle: handleSchema.parse("Curlew") });
  const ssoCaller = await root.actor({ handle: handleSchema.parse("heron"), externalId: HERON });
  const other = await root.actor({ handle: handleSchema.parse("dunlin") });
  const agent = present(await root.app.sessions.provisionAgentPrincipal(caller.id));
  const agentHandle = present(await root.app.sessions.loadUserById(agent)).handle;
  const unheld = root.idSource.userId();
  const login = (handle: string): LoginIdentity => ({ provider: "local", handle: handleSchema.parse(handle) });
  const sso = (subject: string, issuer?: string): LoginIdentity => ({
    provider: "sso",
    subject: externalIdSchema.parse(subject),
    ...(issuer === undefined ? {} : { issuer }),
  });
  const match = (userId: UserId, recorded: RecordedAccount, issuer: string | null = IDP): Promise<RecordedAccountMatch> =>
    root.app.sessions.matchRecordedAccount(userId, recorded, issuer);

  expect({
    sameIdNoIdentity: await match(caller.id, { userId: caller.id, identity: null }),
    sameIdOtherIdentity: await match(caller.id, { userId: caller.id, identity: login("dunlin") }),
    newIdSameHandle: await match(caller.id, { userId: unheld, identity: login("Curlew") }),
    newIdCaseVariant: await match(caller.id, { userId: unheld, identity: login("curlew") }),
    newIdNoIdentity: await match(caller.id, { userId: unheld, identity: null }),
    newIdOtherHandle: await match(caller.id, { userId: unheld, identity: login("dunlin") }),
    localCallerSsoFile: await match(caller.id, { userId: unheld, identity: sso("Curlew", IDP) }),
    ssoCallerLocalFile: await match(ssoCaller.id, { userId: unheld, identity: login("heron") }),
    sameSubjectSameProvider: await match(ssoCaller.id, { userId: unheld, identity: sso("sub-heron", IDP) }),
    sameSubjectNoProviderOneHere: await match(ssoCaller.id, { userId: unheld, identity: sso("sub-heron") }),
    sameSubjectOtherProvider: await match(ssoCaller.id, { userId: unheld, identity: sso("sub-heron", OTHER_IDP) }),
    sameSubjectNoneHere: await match(ssoCaller.id, { userId: unheld, identity: sso("sub-heron", IDP) }, null),
    sameSubjectNoProviderNoneHere: await match(ssoCaller.id, { userId: unheld, identity: sso("sub-heron") }, null),
    otherSubject: await match(ssoCaller.id, { userId: unheld, identity: sso("sub-egret", IDP) }),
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
    localCallerSsoFile: { match: false, refusal: "made-by-sso-account" },
    ssoCallerLocalFile: { match: false, refusal: "made-by-local-account" },
    sameSubjectSameProvider: { match: true },
    sameSubjectNoProviderOneHere: { match: true },
    sameSubjectOtherProvider: { match: false, refusal: "other-issuer" },
    sameSubjectNoneHere: { match: false, refusal: "issuer-unknown" },
    sameSubjectNoProviderNoneHere: { match: false, refusal: "issuer-unknown" },
    otherSubject: { match: false, refusal: "other-identity" },
    heldIdCallerHandle: { match: false, refusal: "id-held" },
    heldAgentIdCallerHandle: { match: false, refusal: "id-held" },
    agentByItsHandle: { match: false, refusal: "other-identity" },
  });
});
