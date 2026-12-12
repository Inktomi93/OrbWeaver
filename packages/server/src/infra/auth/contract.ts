// The cross-mode auth contract. auth/ is the sealed, db-free VERIFICATION executor: it turns a request's
// headers into a pre-row ResolvedIdentity — it does NOT resolve a userId, derive a role, upsert, or mint
// a Principal (those are domain/sessions + entry/auth/seam.ts). Reaches down only — never @orb/db, never a domain.

import type { AuthFallback, AuthMode, ResolvedIdentity } from "@orb/contracts/identity";
import type { createLocalJWKSet, createRemoteJWKSet } from "jose";
// `authorizationCodeGrant` is imported TYPE-ONLY (it is named solely in a `typeof` position for
// {@link OidcCodeGrant}) so this contract module stays value-free and pulls no library code into a type import.
import type { authorizationCodeGrant, Configuration } from "openid-client";
import type { Env } from "#foundation/env/record";
import type { Logger } from "#foundation/observability";

/** Parsed auth config, passed explicitly so unit tests can vary mode/fallback without re-parsing env. */
export interface AuthConfig {
  mode: AuthMode;
  fallback: AuthFallback;
  defaultHandle: string;
  verifyForwardJwt: boolean;
  forwardUserHeader?: string;
  forwardGroupsHeader?: string;
  forwardUidHeader?: string;
  forwardEmailHeader?: string;
  /** Mandatory source gate for the unsigned path: empty means fail-closed. */
  forwardTrustedProxies: readonly string[];
  /** `AUTH_FALLBACK_TRUSTED_PEERS` — the opt-in CIDR ranges admitted to the un-credentialed owner fallback IN
   *  ADDITION to loopback (docs/law/container-deployment-security.md; the rule, the hazard and the boot
   *  warning live in `foundation/env/fallback-peers.ts`). EMPTY IS THE DEFAULT and is byte-identical to the
   *  loopback-only gate. Distinct from `forwardTrustedProxies`, which gates who may
   *  ASSERT an identity in a header; this one gates who IS the owner without asserting anything. */
  fallbackTrustedPeers: readonly string[];
  jwtIssuer?: string;
  jwtAudience?: string;
}

/** The injected OIDC issuer-discovery round-trip (`openid-client`'s `discovery()` with the issuer,
 *  client id and secret, at the composition root; a deterministic fake in tests). The single-flight cache that
 *  consumes it is `./oidc-discovery.ts`; the type homes here because a domain-internal shape belongs in the
 *  slice's `contract/`, not beside its one consumer. */
export type OidcDiscover = () => Promise<Configuration>;

/** One OIDC PKCE/state transaction, minted at authorize and consumed single-use at the callback. */
export interface OidcTransaction {
  state: string;
  codeVerifier: string;
  nonce: string;
  redirectUri: string;
  createdAt: number;
  /** D259 — the peppered hash of the signup invite the login carried (`?invite=`), or null. Never the raw token. */
  inviteTokenHash: string | null;
}

/**
 * The one-time owner claim code: minted at boot while the owner is unclaimed, written to the owner claim file, and
 * presented once on an OIDC login. Its verifier lives in process memory only, so a restart mints a fresh code and
 * forgets every login it held.
 */
export interface OwnerClaimCode {
  /** Mint a fresh code, retiring the live one and every login it held. Returns the code for the owner claim file. */
  readonly issue: () => string;
  /** Tie an OIDC login's `state` to the live code when `presented` is that code. */
  readonly hold: (state: string, presented: string) => boolean;
  /** True when this `state` held the live code. A true answer spends the code, for every held login. */
  readonly redeem: (state: string) => boolean;
}

// consume is atomic + single-use — a replayed state finds nothing the second time.
export interface OidcTransactionStore {
  consume: (state: string) => Promise<OidcTransaction | null>;
}

/** What a SUCCESSFUL code→token exchange yields, narrowed to the two values the OIDC callback
 *  actually consumes. Deliberately NOT openid-client's `TokenEndpointResponse`: the access/refresh tokens
 *  are the RP's business with the IdP and nothing above this seam may reach them, so they do not cross it. */
export interface OidcVerifiedTokens {
  /** The VERIFIED ID-token claims (`tokens.claims()`), or `undefined` when the response carried no ID
   *  token. Still untrusted DATA — every field is shape-checked by `identityFromClaims` before use. */
  readonly claims: { readonly [claim: string]: unknown } | undefined;
  /** The RAW verified ID token, carried to `sessions.create`, which seals it at rest. It is a
   *  SECRET: never logged, never put in a response body, never held past the mint. */
  readonly idToken: string | null;
}

/**
 * The injected OIDC authorization-code exchange (`openid-client`'s `authorizationCodeGrant`, wired
 * at the composition root; a deterministic fake in tests). The adapter that performs it is
 * `./oidc-exchange.ts`; the type homes here beside {@link OidcDiscover} because a slice-internal shape
 * belongs in the slice's contract, not beside its one consumer.
 *
 * THE WHOLE TRANSACTION IS THE THIRD PARAMETER, not three loose check values. `pkceCodeVerifier`,
 * `expectedNonce` and `expectedState` are the code-injection / replay / CSRF defences of the code flow,
 * and a call site that assembled them by hand could silently omit one and still type-check. Passing the
 * consumed {@link OidcTransaction} makes that omission unconstructible: there is exactly one place that
 * maps a transaction onto the grant's checks, and it is the adapter.
 *
 * IT THROWS, AND THAT IS THE CONTRACT. A replayed/expired code, an issuer/audience/nonce/state mismatch,
 * a malformed token, or a transient IdP fault all reject — the route's fail-closed handler converts the
 * throw into a sanitized error code and mints no session. An implementation that swallowed a failure into
 * a resolved value would move the fail-closed decision out of the route that owns it.
 */
export type OidcExchange = (config: Configuration, callbackUrl: URL, tx: OidcTransaction) => Promise<OidcVerifiedTokens>;

/** The raw `openid-client` grant `createOidcExchange` closes over. Named as a type so the ONE value
 *  binding to the library lives at the composition root (`entry/http/oidc.ts`) and the adapter's
 *  transaction→checks mapping is provable without an IdP — the same shape `createOidcConfigCache(discover)`
 *  already uses for discovery. */
export type OidcCodeGrant = typeof authorizationCodeGrant;

export interface ForwardJwtClaims extends Pick<ResolvedIdentity, "externalId" | "groups" | "email"> {
  handle: ResolvedIdentity["handle"] | undefined;
}

// SECURITY: no key input. The verifier holds the operator's key source, so a request can name no key, set or URL.
export interface ForwardJwtVerifyArgs {
  jwt: string;
  issuer: string;
  audience: string;
}

// Returns null on any signature/shape failure (fail-closed).
export interface ForwardJwtVerifier {
  verify: (args: ForwardJwtVerifyArgs) => Promise<ForwardJwtClaims | null>;
}

/** Db-dependent VERIFICATION steps, injected at entry/auth/seam.ts. All optional — each absent dep makes
 *  its layer inert. No upsertUser/determineRole/validateCookie here — those are resolution-tier reads. */
export interface ResolveDeps {
  verifyForwardJwt?: ForwardJwtVerifier;
  /** Raw TCP peer socket address — never a spoofable X-Forwarded-For/X-Real-IP header. TWO gates read it:
   *  the forward-header unsigned trusted-proxy gate (`modes/forward-header.ts`) and the
   *  LOOPBACK gate on the un-credentialed owner fallback (`ownerFallbackAllowed`, `dispatch.ts`). Absent
   *  means BOTH fail closed. */
  peerIp?: string;
  config: AuthConfig;
  /** Emits the `owner_fallback_relayed` security line for a refused relayed request. The composition root
   *  injects the per-peer throttled one (`createRelayedFallbackNotice`); absent, every refusal logs. */
  relayedFallbackNotice?: RelayedFallbackNotice;
  /** The relay registry's names (`createRelayHostRegistry`). The forward-header path refuses every identity on a
   *  request whose Host is one of them. Absent means no relay runs in this process. */
  relayHosts?: AllowedHostsReader;
  /** The root's logger the resolution's security lines fall back to outside a request. */
  log: Logger;
}

/** Reports one relayed request refused the owner fallback, keyed by its raw TCP peer. */
export type RelayedFallbackNotice = (peerIp: string | undefined) => void;

/** Reports one session minted over plain http for a public client, keyed by the resolved client address. */
export type PublicHttpMintNotice = (clientIp: string | null) => void;

/** Reports one request refused by the Host allowlist, keyed by the canonical refused host. */
export type HostNotAllowedNotice = (host: string) => void;

/** The names the Host allowlist admits beyond the always-allowed ones, read on every request. */
export type AllowedHostsReader = () => readonly string[];

/** The relay host registry's write side: the injected op the relay controller receives, and no other caller. Every
 *  name is exact and canonical: `add` refuses a suffix, a wildcard, a port or a scheme with a `DomainOperationError`
 *  and returns the canonical name it admitted. `clear` runs when the relay stops. The one writer is
 *  `domain/share`'s relay controller, built once at `entry/lifecycle.ts`. */
export interface RelayHostWriter {
  readonly add: (host: string) => string;
  readonly remove: (host: string) => void;
  readonly clear: () => void;
}

/** The server-owned relay host set (`createRelayHostRegistry`): the composition root hands `hosts` to the Host
 *  allowlist and `writer` to the relay controller. */
export interface RelayHostRegistry {
  readonly hosts: AllowedHostsReader;
  readonly writer: RelayHostWriter;
}

/** An auth cookie's name (the session or the OIDC binding) and the `Set-Cookie` attributes that name requires. */
export interface SessionCookie {
  readonly name: string;
  readonly attrs: string;
}

/** A presented identity the resolver refused (a gate, a parse or a verification failed). Terminal: `resolve` answers
 *  anonymous and never consults the owner fallback, which applies only when no identity was presented (`null`). */
export interface IdentityRefused {
  readonly refused: true;
}

export type ModeResolver = (headers: Headers, config: AuthConfig, deps: ResolveDeps) => Promise<ResolvedIdentity | IdentityRefused | null>;

/** Verification-tier output: the pre-row identity plus its `via` signal. Carries no userId/role — the
 *  seam resolves the row and mints the Principal from this. Infra never resolves a cookie (the seam does
 *  via sessions.validate), so infra only yields "header" or "fallback" — "cookie" is the seam's own via. */
export interface IdentityResolution {
  identity: ResolvedIdentity | null;
  via: "header" | "fallback";
}

/** The configured OIDC client reads the same validated startup settings as production lifecycle. */
export type OidcSettings = Pick<
  Env,
  | "OIDC_ISSUER"
  | "OIDC_CLIENT_ID"
  | "OIDC_CLIENT_SECRET"
  | "OIDC_REDIRECT_URIS"
  | "OIDC_SCOPES"
  | "OIDC_USERNAME_CLAIM"
  | "OIDC_UID_CLAIM"
  | "OIDC_GROUPS_CLAIM"
  | "OIDC_EMAIL_CLAIM"
  | "OIDC_GROUPS_SEPARATOR"
  | "OIDC_SIGNUP"
  | "OIDC_REQUIRE_APPROVAL"
  | "OIDC_BACKCHANNEL_LOGOUT"
>;

export type JwksKeySet = ReturnType<typeof createLocalJWKSet> | ReturnType<typeof createRemoteJWKSet>;

/** The issuer key reader back-channel logout uses; physical HTTP belongs to its injected graph transport. */
export interface JwksReader extends Disposable {
  readonly jwksFor: (jwksUri: string) => JwksKeySet | null;
}

/** The forward-header key set one graph holds from its operator source; null once that graph is disposed. */
export interface OperatorKeys extends Disposable {
  readonly keys: () => JwksKeySet | null;
}

/** The subject a validated `logout_token` names — `sub` (the stable external id we key sessions on) and/or
 *  `sid`. At least one is non-null (§2.4). We revoke by `sub`; `sid` alone is validated but unactionable
 *  (we do not store a per-session IdP sid). */
export interface LogoutTokenSubject {
  readonly sub: string | null;
  readonly sid: string | null;
}

/** A validated `logout_token`: its subject, plus the `jti` and `exp` the replay record keys and bounds on. */
export interface VerifiedLogoutToken extends LogoutTokenSubject {
  readonly tokenId: string;
  /** The token's `exp`, in epoch milliseconds. */
  readonly expiresAt: number;
}

export interface BackchannelVerifyArgs {
  readonly logoutToken: string;
  /** The issuer JWKS — an HTTPS URL or JSON literal admitted by the graph's {@link JwksReader}. */
  readonly jwks: string;
  readonly issuer: string;
  readonly audience: string;
}

/**
 * @remarks `verify` refuses a token whose id `accept` recorded and whose `exp` has not passed (OIDC BCL §2.6).
 * The route calls `accept` only after the revoke lands, so a failed revoke leaves the token deliverable again.
 */
export interface BackchannelLogoutVerifier {
  readonly verify: (args: BackchannelVerifyArgs) => Promise<VerifiedLogoutToken | null>;
  readonly accept: (token: VerifiedLogoutToken) => void;
}

/** The local-password hashing seam; constructed at entry/ with the SESSION_SECRET pepper and injected
 *  into the login route + admin user verbs. */
export interface PasswordHasher {
  /** Hash a cleartext password into the self-contained `scrypt$salt$hash` form. Throws if too short. */
  hash: (plain: string) => Promise<string>;
  /** Constant-time verify of a cleartext password against a stored value. false (never throws) for a
   *  null/empty/malformed stored value or any mismatch — so a nullable `passwordHash` passes straight
   *  in and an SSO-only (null-hash) row simply fails to log in. */
  verify: (plain: string, stored: string | null | undefined) => Promise<boolean>;
  /** A well-formed hash in this hasher's own format that no password matches; verifying against it burns the
   *  same KDF time as a real row, so a missing account is not a timing oracle. */
  readonly dummyHash: string;
}

/** The request facts the decision reads. `forwardedHost` counts only when `peer` is a trusted hop. */
export interface HostFacts {
  /** The `Host` header, absent on HTTP/2 and on an in-process request. */
  readonly hostHeader: string | undefined;
  /** The authority of the request URL, which the node adapter builds from `Host` or the absolute request line. */
  readonly urlHost: string;
  readonly forwardedHost: string | undefined;
  /** The raw TCP peer; read only when `forwardedHost` is present. */
  readonly peer: () => string | undefined;
  readonly trustedProxies: readonly string[];
}
