// A login's SSO subject is the pair of its id and the identity provider that verified it. Provisioning stores the pair
// and matches by the pair, so a box that moves to another provider never signs a new provider's subject into an old
// account, and a proxy-asserted uid never becomes a verified subject of the same text.
import type { ResolvedIdentity } from "@orb/contracts/identity";
import { externalIdSchema, handleSchema } from "@orb/contracts/identity";
import type { ExternalId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";

const HERON = externalIdSchema.parse("sub-heron");
const IDP = "https://idp.example/";
const OTHER_IDP = "https://other-idp.example/";

function login(
  root: ServerTestHarness,
  externalId: ExternalId,
  externalIssuer: string | null,
  handle: string,
): ReturnType<ServerTestHarness["app"]["sessions"]["provisionIdentity"]> {
  const identity: ResolvedIdentity = { externalId, externalIssuer, handle: handleSchema.parse(handle), groups: [], email: null };
  return root.app.sessions.provisionIdentity(identity, { ownerClaimProven: false });
}

async function accountOf(root: ServerTestHarness, result: Awaited<ReturnType<typeof login>>): Promise<unknown> {
  if (result.outcome !== "provisioned") {
    return result;
  }
  return { identity: await root.app.sessions.loadLoginIdentity(result.userId), handle: (await root.app.sessions.loadUserById(result.userId))?.handle };
}

test("a subject is stored with its issuer, and the same pair finds the same account again through an IdP rename", async () => {
  await using root = await createServerHarness();
  const first = await login(root, HERON, IDP, "heron");
  const renamed = await login(root, HERON, IDP, "heron-renamed");

  expect({ sameAccount: first.outcome === "provisioned" && renamed.outcome === "provisioned" && renamed.userId === first.userId }).toEqual({
    sameAccount: true,
  });
  expect(await accountOf(root, renamed)).toEqual({ identity: { provider: "sso", issuer: IDP, subject: "sub-heron" }, handle: "heron-renamed" });
});

test("the same subject id from another issuer signs into no account, by subject or by handle, and its own issuer still does", async () => {
  await using root = await createServerHarness();
  const heron = await login(root, HERON, IDP, "heron");

  const sameHandle = await login(root, HERON, OTHER_IDP, "heron");
  const otherHandle = await login(root, HERON, OTHER_IDP, "heron-elsewhere");
  const ownIssuer = await login(root, HERON, IDP, "heron");

  expect({ sameHandle, otherHandle }).toEqual({ sameHandle: { outcome: "denied" }, otherHandle: { outcome: "denied", reason: "account-exists" } });
  expect({ sameAccount: heron.outcome === "provisioned" && ownIssuer.outcome === "provisioned" && ownIssuer.userId === heron.userId }).toEqual({
    sameAccount: true,
  });
  expect(await accountOf(root, ownIssuer)).toEqual({ identity: { provider: "sso", issuer: IDP, subject: "sub-heron" }, handle: "heron" });
});

test("a subject no provider verified never becomes a verified subject of the same id", async () => {
  await using root = await createServerHarness();
  const asserted = await login(root, HERON, null, "heron");

  const verified = await login(root, HERON, IDP, "heron");
  const assertedAgain = await login(root, HERON, null, "heron");

  expect(verified).toEqual({ outcome: "denied" });
  expect({ sameAccount: asserted.outcome === "provisioned" && assertedAgain.outcome === "provisioned" && assertedAgain.userId === asserted.userId }).toEqual({
    sameAccount: true,
  });
  expect(await accountOf(root, assertedAgain)).toEqual({ identity: { provider: "sso", subject: "sub-heron" }, handle: "heron" });
});
