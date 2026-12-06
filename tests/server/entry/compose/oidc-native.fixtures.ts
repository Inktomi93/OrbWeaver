// A real HTTP root behind a scripted OIDC issuer, and the cookie and token-endpoint helpers its suites share.

import { SESSION_COOKIE_NAMES } from "@orb/contracts/identity";
import { CSRF_EXEMPT_ROUTES } from "@orb/server/entry/auth";
import { authModeHarnessOptions } from "@orb/testkit/node/auth";
import type { ServerHarnessOptions, ServerTestHarness, UnclaimedServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { createNativeIssuer } from "@orb/testkit/node/helpers";
import { NATIVE_OIDC_SETTINGS as SETTINGS } from "@orb/testkit/node/helpers";
import type { JWTPayload } from "jose";
import { vi } from "vitest";

// biome-ignore lint/style/useNamingConvention: preferred_username is the issuer's actual configured OIDC claim.
export const MEMBER = { sub: "native-member-subject", preferred_username: "oidc-member" } satisfies JWTPayload;
/** The back-channel logout route, read from the production exemption table. */
export const BACKCHANNEL_LOGOUT_PATH = CSRF_EXEMPT_ROUTES.oidcBackchannelLogout.path;
export { OIDC_BACKCHANNEL_LOGOUT_EVENT as LOGOUT_EVENT, OIDC_LOGOUT_TOKEN_FIELD as LOGOUT_TOKEN_PARAM } from "@orb/contracts/identity";

export type HttpRoot = Pick<ServerTestHarness, "http" | "db">;
export type Issuer = Awaited<ReturnType<typeof createNativeIssuer>>;

export function rootFor(
  issuer: Issuer,
  oidc: Partial<NonNullable<ServerHarnessOptions["oidc"]>> = {},
  edges: Pick<ServerHarnessOptions, "clock" | "timers" | "db" | "rolePolicyConfig" | "ids"> = {},
): Promise<UnclaimedServerTestHarness> {
  const wiring = authModeHarnessOptions("oidc", issuer);
  return createServerHarness({
    ...edges,
    ...wiring,
    ownerId: null,
    oidc: { ...SETTINGS, ...oidc },
  });
}

export const ID_TOKEN_SECRET = "callback-thrown-secret-must-not-reflect";

export const SESSION_COOKIE_PATTERN = new RegExp(
  `^(?:${Object.values(SESSION_COOKIE_NAMES)
    .map((name) => RegExp.escape(name))
    .join("|")})=`,
  "u",
);

export const BINDING_COOKIE_PATTERN = /^(?:__Host-)?orb_oidc_state(?:_insecure)?=/u;

export function scriptTokenEndpoint(issuer: Issuer, answer: (native: () => Promise<Response>) => Promise<Response>): void {
  const execute = issuer.fetch;
  vi.spyOn(issuer, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    return new URL(request.url).pathname === "/token" ? await answer(() => execute(request)) : await execute(request);
  });
}

export function writes(response: Response, pattern: RegExp): string[] {
  return response.headers.getSetCookie().filter((line) => pattern.test(line));
}
