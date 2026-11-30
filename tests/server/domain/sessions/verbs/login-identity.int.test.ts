// D362: a backup records its maker's login identity, the SSO subject under the identity provider the account recorded
// when it was bound, else its handle, and a recorded account matches the caller by id first, then by that identity. The
// issuer is the account's own, so a box that moves to another provider neither relabels an old subject nor matches a
// new provider's subject of the same text. An agent row (D60) never signs in, so it has no login identity.
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, externalIdSchema, handleSchema } from "@orb/contracts/identity";
import type { LoginIdentity, RecordedAccount, RecordedAccountMatch } from "@orb/contracts/session";
import type { ExternalId, UserId } from "@orb/kit/ids";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { HeldDb, ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, freshHeldDb } from "@orb/testkit/node/composed";

const HERON = externalIdSchema.parse("sub-heron");
const EGRET = externalIdSchema.parse("sub-egret");
const DUNLIN = externalIdSchema.parse("sub-dunlin");
const IDP = "https://idp.example/";
const OTHER_IDP = "https://other-idp.example/";

type Lineage = Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;

/** A root on `held` whose sign-in verifies `issuer`'s signed forward-header tokens, or verifies none when `null`; an
 *  admin link there records that issuer. A `lineage` continues an earlier root's owner, clock and ids. */
function rootVerifying(held: HeldDb, issuer: string | null, lineage?: Lineage): Promise<ServerTestHarness> {
  return createServerHarness({
    db: held.db,
    ...lineage,
    env: {
      [AUTH_MODE_KEY]: "forward-header",
      [AUTH_FALLBACK_KEY]: "deny",
      ...(issuer === null
        ? { ["FORWARD_AUTH_VERIFY_JWT"]: "false" }
        : {
            ["FORWARD_AUTH_VERIFY_JWT"]: "true",
            ["FORWARD_AUTH_JWKS"]: new URL("jwks", issuer).href,
            ["FORWARD_AUTH_JWT_ISSUER"]: issuer,
            ["FORWARD_AUTH_JWT_AUDIENCE"]: "orb",
          }),
    },
  });
}

function sso(subject: ExternalId, issuer?: string): LoginIdentity {
  return { provider: "sso", subject, ...(issuer === undefined ? {} : { issuer }) };
}

test("a login identity is the subject under the issuer its account recorded, whatever the box verifies now, else its handle", async () => {
  using held = await freshHeldDb();
  let lineage: Lineage;
  let local: UserId;
  let heron: UserId;
  let agent: UserId;
  {
    await using first = await rootVerifying(held, IDP);
    local = (await first.actor({ handle: handleSchema.parse("plover") })).id;
    heron = (await first.actor({ handle: handleSchema.parse("heron"), externalId: HERON })).id;
    agent = present(await first.app.sessions.provisionAgentPrincipal(local));
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
  }
  let dunlin: UserId;
  {
    await using unverified = await rootVerifying(held, null, lineage);
    dunlin = (await unverified.actor({ handle: handleSchema.parse("dunlin"), externalId: DUNLIN })).id;
    lineage = { ownerId: unverified.ownerId, clock: unverified.clock, ids: unverified.ids };
  }
  await using switched = await rootVerifying(held, OTHER_IDP, lineage);
  const egret = (await switched.actor({ handle: handleSchema.parse("egret"), externalId: EGRET })).id;
  const { loadLoginIdentity } = switched.app.sessions;

  expect({
    local: await loadLoginIdentity(local),
    boundBeforeTheSwitch: await loadLoginIdentity(heron),
    boundAfterTheSwitch: await loadLoginIdentity(egret),
    boundUnverified: await loadLoginIdentity(dunlin),
    agent: await loadLoginIdentity(agent),
    unknown: await loadLoginIdentity(switched.idSource.userId()),
  }).toEqual({
    local: { provider: "local", handle: "plover" },
    boundBeforeTheSwitch: { provider: "sso", issuer: IDP, subject: "sub-heron" },
    boundAfterTheSwitch: { provider: "sso", issuer: OTHER_IDP, subject: "sub-egret" },
    boundUnverified: { provider: "sso", subject: "sub-dunlin" },
    agent: null,
    unknown: null,
  });
});

test("a recorded account matches by id first, then by login identity under the account's own issuer, and each miss names its reason", async () => {
  using held = await freshHeldDb();
  let lineage: Lineage;
  let caller: UserId;
  let ssoCaller: UserId;
  let other: UserId;
  let agent: UserId;
  let agentHandle: string;
  {
    await using first = await rootVerifying(held, IDP);
    caller = (await first.actor({ handle: handleSchema.parse("Curlew") })).id;
    ssoCaller = (await first.actor({ handle: handleSchema.parse("heron"), externalId: HERON })).id;
    other = (await first.actor({ handle: handleSchema.parse("dunlin") })).id;
    agent = present(await first.app.sessions.provisionAgentPrincipal(caller));
    agentHandle = present(await first.app.sessions.loadUserById(agent)).handle;
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
  }
  let unverifiedCaller: UserId;
  {
    await using unverified = await rootVerifying(held, null, lineage);
    unverifiedCaller = (await unverified.actor({ handle: handleSchema.parse("egret"), externalId: EGRET })).id;
    lineage = { ownerId: unverified.ownerId, clock: unverified.clock, ids: unverified.ids };
  }
  // The box now verifies another provider; every match below runs there.
  await using switched = await rootVerifying(held, OTHER_IDP, lineage);
  const unheld = switched.idSource.userId();
  const login = (handle: string): LoginIdentity => ({ provider: "local", handle: handleSchema.parse(handle) });
  const match = (userId: UserId, recorded: RecordedAccount): Promise<RecordedAccountMatch> => switched.app.sessions.matchRecordedAccount(userId, recorded);

  expect({
    sameIdNoIdentity: await match(caller, { userId: caller, identity: null }),
    sameIdOtherIdentity: await match(caller, { userId: caller, identity: login("dunlin") }),
    newIdSameHandle: await match(caller, { userId: unheld, identity: login("Curlew") }),
    newIdCaseVariant: await match(caller, { userId: unheld, identity: login("curlew") }),
    newIdNoIdentity: await match(caller, { userId: unheld, identity: null }),
    newIdOtherHandle: await match(caller, { userId: unheld, identity: login("dunlin") }),
    localCallerSsoFile: await match(caller, { userId: unheld, identity: sso(externalIdSchema.parse("Curlew"), IDP) }),
    ssoCallerLocalFile: await match(ssoCaller, { userId: unheld, identity: login("heron") }),
    subjectUnderTheAccountsIssuer: await match(ssoCaller, { userId: unheld, identity: sso(HERON, IDP) }),
    subjectUnderTheBoxsNewIssuer: await match(ssoCaller, { userId: unheld, identity: sso(HERON, OTHER_IDP) }),
    subjectWithNoIssuer: await match(ssoCaller, { userId: unheld, identity: sso(HERON) }),
    unverifiedCallerIssuedFile: await match(unverifiedCaller, { userId: unheld, identity: sso(EGRET, OTHER_IDP) }),
    unverifiedCallerUnverifiedFile: await match(unverifiedCaller, { userId: unheld, identity: sso(EGRET) }),
    otherSubject: await match(ssoCaller, { userId: unheld, identity: sso(EGRET, IDP) }),
    heldIdCallerHandle: await match(caller, { userId: other, identity: login("Curlew") }),
    heldAgentIdCallerHandle: await match(caller, { userId: agent, identity: login("Curlew") }),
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
    subjectUnderTheAccountsIssuer: { match: true },
    subjectUnderTheBoxsNewIssuer: { match: false, refusal: "other-issuer" },
    subjectWithNoIssuer: { match: true },
    unverifiedCallerIssuedFile: { match: false, refusal: "issuer-unknown" },
    unverifiedCallerUnverifiedFile: { match: false, refusal: "issuer-unknown" },
    otherSubject: { match: false, refusal: "other-identity" },
    heldIdCallerHandle: { match: false, refusal: "id-held" },
    heldAgentIdCallerHandle: { match: false, refusal: "id-held" },
    agentByItsHandle: { match: false, refusal: "other-identity" },
  });
});
