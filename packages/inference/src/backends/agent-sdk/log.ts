// agent-sdk `provider.*` event lines over the shared `providerLogger` sink. Doctrine: logs are METADATA only —
// never prompt/RP/system-prompt content. Bound ONCE per backend (`createAgentSdkLog`) — no global logger.

import type { ProviderId } from "@orb/contracts/inference";
import {
  PROVIDER_COMPACTION_EVENT,
  PROVIDER_DRIFT_EVENT,
  PROVIDER_ERROR_EVENT,
  PROVIDER_LEAK_EVENT,
  PROVIDER_RATE_LIMIT_EVENT,
  PROVIDER_REFUSAL_EVENT,
  PROVIDER_RETRY_EVENT,
  PROVIDER_SESSION_EVENT,
  PROVIDER_TERMINAL_TOOLS_EVENT,
  PROVIDER_TURN_EVENT,
  providerLogger,
} from "#backends/http";
import type { InferenceLog } from "#src/contract/runtime.ts";
import type { AgentSdkLog } from "./contract.ts";
import { AGENT_SDK_WIRE } from "./contract.ts";

export function createAgentSdkLog(log: InferenceLog, providerId: ProviderId): AgentSdkLog {
  const base = providerLogger(log, AGENT_SDK_WIRE, providerId);
  return {
    base,
    turn: (entry) => base.emit("info", PROVIDER_TURN_EVENT, { ...entry }),
    session: (entry) => base.emit("debug", PROVIDER_SESSION_EVENT, { ...entry }),
    error: (err, extra) =>
      base.emit("error", PROVIDER_ERROR_EVENT, {
        ...err.toLog(),
        ...(extra?.stderrTail !== undefined ? { stderrTail: extra.stderrTail } : {}),
        ...(extra?.label !== undefined ? { label: extra.label } : {}),
      }),
    rateLimit: (banRisk, fields) => base.emit(banRisk ? "warn" : "debug", PROVIDER_RATE_LIMIT_EVENT, fields),
    retry: (fields) => base.emit("warn", PROVIDER_RETRY_EVENT, fields),
    drift: (entry) => base.emit("warn", PROVIDER_DRIFT_EVENT, { ...entry }),
    refusal: (entry) => base.emit("warn", PROVIDER_REFUSAL_EVENT, { ...entry }),
    leak: (entry) => base.emit("error", PROVIDER_LEAK_EVENT, { ...entry }),
    terminalTools: (entry) => base.emit(entry.mounted ? "debug" : "warn", PROVIDER_TERMINAL_TOOLS_EVENT, { ...entry }),
    compaction: (fields) => base.emit("warn", PROVIDER_COMPACTION_EVENT, fields),
    info: (fields, message) => log.info({ wire: AGENT_SDK_WIRE, providerId, ...fields }, message),
    warn: (fields, message) => log.warn({ wire: AGENT_SDK_WIRE, providerId, ...fields }, message),
    debug: (fields, message) => log.debug({ wire: AGENT_SDK_WIRE, providerId, ...fields }, message),
  };
}
