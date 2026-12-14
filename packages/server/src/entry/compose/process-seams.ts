// The one home of the real process seams: timers, monotonic clock, PRNGs, ids, nonce, the physical network, the root logger and this
// process's parsed env record, which carries the machine's container posture and name. Every non-test root passes these; the root never defaults one. Exempt: observability's
// `middleware.ts` and `debug/bug-report.ts` read `performance.now` (measurements).

import { randomInt, randomUUID } from "node:crypto";
import { createIdSource } from "@orb/kit/ids";
import { authModeSource, childProcessEnv, env, envFilePath, hostEnvAllowlist, ownerFallbackExported } from "#foundation/env";
import { createLogger, createObservabilityRings } from "#foundation/observability";
import { systemConnector, systemFetch, systemResolver } from "#infra/network";
import { systemTimers } from "#infra/timers";
import type { ServicesDeps } from "../contract/services.ts";

/** The seams {@link createServices} requires instead of reading the ambient process. */
export type ProcessSeams = Pick<
  ServicesDeps,
  | "timers"
  | "monotonicNow"
  | "random"
  | "randomInt"
  | "idSource"
  | "newOpaqueId"
  | "serverInstanceId"
  | "buildConnector"
  | "networkExecution"
  | "env"
  | "hostEnvAllowlist"
  | "childProcessEnv"
  | "authModeSource"
  | "ownerFallbackExported"
  | "envFilePath"
  | "logger"
  | "rings"
>;

/** The real process seams for a production or script composition; a test root supplies seeded ones instead. */
export function createProcessSeams(): ProcessSeams {
  const idSource = createIdSource();
  const rings = createObservabilityRings();
  return {
    timers: systemTimers,
    monotonicNow: () => performance.now(),
    random: Math.random,
    randomInt: (max) => randomInt(max),
    idSource,
    newOpaqueId: randomUUID,
    serverInstanceId: idSource.uuid(),
    buildConnector: systemConnector,
    networkExecution: { fetch: systemFetch, resolver: systemResolver },
    env,
    hostEnvAllowlist,
    childProcessEnv,
    authModeSource: authModeSource(),
    ownerFallbackExported: ownerFallbackExported(),
    envFilePath: envFilePath(),
    logger: createLogger(env.LOG_LEVEL, rings.logs),
    rings,
  };
}
