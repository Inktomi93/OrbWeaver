// One probe connection per route. Sonnet-5 everywhere: it is priced below Opus and its cache minimum
// is well under the fixture's prefix. Keys are the main `.env`'s `*_PROBE_KEY` family.

import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import type { CacheRoute, RouteRefusal, RouteSpec } from "../contract/types.ts";
import { CACHE_ROUTES } from "../contract/types.ts";

/** A route with no credential: a required one cannot measure (ERROR), an optional one is SKIPPED. */
export function missingCredential(spec: RouteSpec): RouteRefusal {
  const reason = `no ${spec.providerId} credential: set ${spec.credentialEnv} in the environment or the main checkout's .env`;
  return spec.required ? { verdict: "ERROR", reason } : { verdict: "SKIPPED", reason: `${reason}, or keep a ${spec.providerId} credential in the stage DB` };
}

export const ROUTE_SPECS: Readonly<Record<CacheRoute, RouteSpec>> = {
  direct: {
    providerId: "anthropic",
    model: "claude-sonnet-5",
    credentialEnv: "ANTHROPIC_PROBE_KEY",
    required: true,
    runByDefault: true,
    knownFailures: {},
  },
  openrouter: {
    providerId: OPENROUTER_PROVIDER_ID,
    model: "anthropic/claude-sonnet-5",
    credentialEnv: "OPENROUTER_PROBE_KEY",
    required: true,
    runByDefault: true,
    knownFailures: {},
  },
  // The API-key row of the agent-sdk wire: the same bundled runtime and request shape as the subscription row, billed
  // to the probe key instead of the owner's subscription. Opt-in, because each turn spawns the runtime.
  "agent-sdk": {
    providerId: "claude-api",
    model: "claude-sonnet-5",
    credentialEnv: "ANTHROPIC_PROBE_KEY",
    required: true,
    runByDefault: false,
    knownFailures: {},
  },
};

/** The routes a run with no `--routes` covers. */
export const DEFAULT_ROUTES: readonly CacheRoute[] = CACHE_ROUTES.filter((route) => ROUTE_SPECS[route].runByDefault);
