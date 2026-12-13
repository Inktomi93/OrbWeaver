// Native logout verification is assembled by the real OIDC composition owner, not a private infra import.
// @subject packages/server/src/infra/auth/backchannel.ts
import { OIDC_BACKCHANNEL_LOGOUT_EVENT as BACKCHANNEL_EVENT } from "@orb/contracts/identity";
import { MS_PER_SECOND } from "@orb/kit/time";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { test as base, expect } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { configureOidc, createServerHarness } from "@orb/testkit/node/composed";
import { CLIENT_ID, createNativeIssuer, ISSUER, NATIVE_OIDC_SETTINGS } from "@orb/testkit/node/helpers";

const SUBJECT = "authentik|alice";
const KEY_URL = new URL("jwks", ISSUER).href;

type Issuer = Awaited<ReturnType<typeof createNativeIssuer>>;
type ConfiguredOidc = Awaited<ReturnType<typeof configureOidc>>;
type Verifier = NonNullable<ConfiguredOidc["backchannelLogout"]>;
type Claims = Parameters<Issuer["logoutToken"]>[0];

const test = base.extend<{ issuer: Issuer; root: ServerTestHarness; verifier: Verifier }>({
  issuer: async ({}, use) => {
    await use(await createNativeIssuer());
  },
  root: async ({ issuer }, use) => {
    await using root = await createServerHarness({
      networkExecution: {
        resolver: (hostname) =>
          hostname === new URL(ISSUER).hostname ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error("unscripted OIDC address resolution")),
        fetch: issuer.fetch,
      },
    });
    await use(root);
  },
  verifier: async ({ root }, use) => {
    await using oidc = await configureOidc(root, NATIVE_OIDC_SETTINGS);
    if (oidc.backchannelLogout === undefined) {
      throw new Error("the actual configured OIDC owner omitted enabled logout verification");
    }
    await use(oidc.backchannelLogout);
  },
});

function token(issuer: Issuer, claims: Claims = {}, omittedClaims: readonly string[] = []): Promise<string> {
  return issuer.logoutToken({ sub: SUBJECT, events: { [BACKCHANNEL_EVENT]: {} }, ...claims }, omittedClaims);
}

const TOKEN_ID = "logout-token-id";
const EXPIRES_AT_SECONDS = 4_102_444_800;

test("a valid logout token returns the actual sub, token id and expiry", async ({ issuer, verifier }) => {
  const logoutToken = await token(issuer, { jti: TOKEN_ID, exp: EXPIRES_AT_SECONDS });
  expect(await verifier.verify({ logoutToken, jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID })).toEqual({
    sub: SUBJECT,
    sid: null,
    tokenId: TOKEN_ID,
    expiresAt: EXPIRES_AT_SECONDS * MS_PER_SECOND,
  });
});

test("a sid-only token validates separately from the route's supported revocation subjects", async ({ issuer, verifier }) => {
  const logoutToken = await token(issuer, { sid: "sess-1", jti: TOKEN_ID, exp: EXPIRES_AT_SECONDS }, ["sub"]);
  expect(await verifier.verify({ logoutToken, jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID })).toEqual({
    sub: null,
    sid: "sess-1",
    tokenId: TOKEN_ID,
    expiresAt: EXPIRES_AT_SECONDS * MS_PER_SECOND,
  });
});

test("an accepted token id is refused on its next delivery, and an unaccepted one stays verifiable", async ({ issuer, verifier }) => {
  const args = { logoutToken: await token(issuer), jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID };
  const first = await verifier.verify(args);
  expect(await verifier.verify(args)).toEqual(first);
  if (first === null) {
    throw new Error("the issuer's own logout token did not verify");
  }
  verifier.accept(first);
  expect(await verifier.verify(args)).toBeNull();
});

test("a wrong-issuer logout token returns null", async ({ issuer, verifier }) => {
  expect(
    await verifier.verify({ logoutToken: await token(issuer, { iss: "https://evil.example" }), jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID }),
  ).toBeNull();
});

test("a wrong-audience logout token returns null", async ({ issuer, verifier }) => {
  expect(
    await verifier.verify({ logoutToken: await token(issuer, { aud: "some-other-client" }), jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID }),
  ).toBeNull();
});

test("a logout token signed by a different key returns null", async ({ verifier }) => {
  const other = await createNativeIssuer();
  expect(await verifier.verify({ logoutToken: await token(other), jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID })).toBeNull();
});

test("a logout token missing the backchannel event returns null", async ({ issuer, verifier }) => {
  expect(await verifier.verify({ logoutToken: await token(issuer, {}, ["events"]), jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID })).toBeNull();
});

test("a logout token carrying a nonce is refused as an ID-token replay", async ({ issuer, verifier }) => {
  expect(await verifier.verify({ logoutToken: await token(issuer, { nonce: "n-123" }), jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID })).toBeNull();
});

test("a logout token with neither sub nor sid returns null", async ({ issuer, verifier }) => {
  expect(await verifier.verify({ logoutToken: await token(issuer, {}, ["sub"]), jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID })).toBeNull();
});

test("a logout token missing iat returns null", async ({ issuer, verifier }) => {
  expect(await verifier.verify({ logoutToken: await token(issuer, {}, ["iat"]), jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID })).toBeNull();
});

test("a garbage logout token returns null without throwing", async ({ verifier }) => {
  expect(await verifier.verify({ logoutToken: "not.a.jwt", jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID })).toBeNull();
});

test("an unbuildable logout JWKS returns null", async ({ issuer, verifier }) => {
  expect(await verifier.verify({ logoutToken: await token(issuer), jwks: "{not json", issuer: ISSUER, audience: CLIENT_ID })).toBeNull();
});

test.for(["jti", "exp"])("a native logout token deliberately missing required %s returns null", async (claim, { issuer, verifier }) => {
  expect(await verifier.verify({ logoutToken: await token(issuer, {}, [claim]), jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID })).toBeNull();
});

// A key set the issuer cannot serve says nothing about the token, so it is a fault for the route, not a refusal.
test("an unreachable logout key set rejects the verify instead of refusing the token", async ({ issuer }) => {
  const unreachable = new Error("the issuer's key endpoint is unreachable");
  await using root = await createServerHarness({
    networkExecution: {
      resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]),
      fetch: (input, init) =>
        new URL(input instanceof Request ? input.url : input).href === KEY_URL ? Promise.reject(unreachable) : issuer.fetch(input, init),
    },
  });
  await using oidc = await configureOidc(root, NATIVE_OIDC_SETTINGS);
  const verify = oidc.backchannelLogout?.verify({ logoutToken: await token(issuer), jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID });
  await expect(verify).rejects.toThrow(/unreachable/u);
  // Control: the same token against a key set the issuer serves verifies.
  await using served = await createServerHarness({ networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]), fetch: issuer.fetch } });
  await using servedOidc = await configureOidc(served, NATIVE_OIDC_SETTINGS);
  expect(await servedOidc.backchannelLogout?.verify({ logoutToken: await token(issuer), jwks: KEY_URL, issuer: ISSUER, audience: CLIENT_ID })).toMatchObject({
    sub: SUBJECT,
    sid: null,
  });
});
