---
kind: adr
status: active
updated: 2026-11-29
---

# Forward-header keys and claims come from the operator

## Context

The forward-header signed path skips the trusted-proxy peer gate, so whatever verifies a token decides who signs in, the owner included. A key source a request can name lets the caller sign any identity. One identity provider also signs tokens for several applications with one key set, so a valid signature alone does not say the token was meant for this application.

## Decision

The signed path trusts only the operator's env. `FORWARD_AUTH_JWKS`, an https URL or a JWKS literal, is the only key source. The server reads no key, key set or key URL from a request, and `ForwardJwtVerifyArgs` has no key field. With `FORWARD_AUTH_JWKS` set under `AUTH_MODE=forward-header` and `FORWARD_AUTH_VERIFY_JWT` on, `FORWARD_AUTH_JWT_ISSUER` and `FORWARD_AUTH_JWT_AUDIENCE` are required, and `refineEnv` in `packages/server/src/foundation/env/record/index.ts` refuses the boot without them. Every token must match both and carry an `exp` claim. `jwtVerifyOrNull` in `packages/server/src/infra/auth/jwks.ts` is the one verification site. The `FORWARD_AUTH_JWKS` URL's host joins `envEgressAllowlist` at that URL's port only, because the operator named that URL and no other port on its host.

A box with `FORWARD_AUTH_JWKS` set and `FORWARD_AUTH_VERIFY_JWT` on signs in by token only. A request that presents an identity without a JWT is refused whatever its peer, and a request that presents none stays absent. The trusted-proxy list also serves the forwarded client-address reads, and a proxy route that skips forward-auth passes a client's own identity headers through, so an unsigned identity on that box is never the proxy's word. Every subject such a box stores is the token issuer's (D362). `resolveForwardHeader` in `packages/server/src/infra/auth/modes/forward-header.ts` holds this.

## Consequences

An operator on the signed path sets three env lines. A deployment with verification off changes nothing. A proxy whose token has no `aud` or no `exp` cannot use the signed path; it uses the trusted-proxy path, with `FORWARD_AUTH_VERIFY_JWT=false` if it still sends `X-authentik-jwt`, because a forwarded JWT that fails verification is refused and never falls through. A key removed at the provider stays trusted until the key cache ages out. A failed key fetch refuses sign-ins until the provider answers. A deployment that sets a key source and also routes some requests without the JWT through the trusted proxy loses those sign-ins; it picks one path.

## Alternatives rejected

A per-request key header with a host allowlist: an allowlist cannot narrow the path on an allowed host, and the caller still picks the keys. Issuer and audience as optional settings: an unset value admits every application on the provider, and making them required later is a second breaking upgrade. Audience alone: a provider in per-application issuer mode separates by issuer, and one in global issuer mode separates by audience, so both are needed.
