// The shared `provider.*` structured-log sink. Every call emits ONE line tagged `provider: true` plus a
// per-call wire/provider + event string, so the whole provider trail is greppable. Logs are metadata only —
// never prompt/RP/system-prompt content. A FACTORY over the injected `InferenceLog` (no `getLog()` global:
// the package never imports the server's logger).

import type { ProviderId, Wire } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import type { ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import type { RateLimitSnapshot } from "#src/contract/events.ts";
import type { ProviderLogger } from "#src/contract/http.ts";
import type { InferenceLog } from "#src/contract/runtime.ts";

/** A warning a side-generation item's turn raised: side generation has no warnings channel, so the log is its witness. */
export const PROVIDER_RESOLVE_WARNING_EVENT = ownText`provider.resolve-warning`;
// A rate-limit snapshot logs quietly while the vendor allows the call, and as a warning once it warns or refuses. A
// switch, because the statuses are snake_case and an object keyed by them fights `useNamingConvention`.
function rateLimitLevel(status: RateLimitSnapshot["status"]): Parameters<ProviderLogger["emit"]>[0] {
  switch (status) {
    case "allowed":
      return "debug";
    case "allowed_warning":
    case "rejected":
      return "warn";
    default:
      return assertNeverStatus(status);
  }
}

function assertNeverStatus(status: never): never {
  throw new Error(`rateLimitLevel: unhandled rate-limit status ${JSON.stringify(status)}`);
}

/** The turn's two receipt events — the one spelling the emitters below and the suites that pin the receipts use. */
export const PROVIDER_SAMPLING_EVENT = ownText`provider.sampling`;
export const PROVIDER_CAPABILITY_EVENT = ownText`provider.capability`;
/** A delta key or output item type no table names: the turn went on and the route and key are logged once. */
export const PROVIDER_UNMODELLED_EVENT = ownText`provider.unmodelled`;
/** A warning a task with no warnings channel collected (embed, rerank, image embed): the log is its one witness. */
export const PROVIDER_TASK_WARNING_EVENT = ownText`provider.task-warning`;
/** The explicit-cache placement line; the turn span's event shares this name deliberately (`turn-span.ts`). */
export const PROVIDER_CACHE_EVENT = ownText`provider.cache`;
/** The system block a route asked to cache could not be marked, because the per-turn half is joined into the same row. */
export const PROVIDER_CACHE_SYSTEM_DYNAMIC_EVENT = ownText`provider.cache_system_dynamic`;

/** The turn span's timeline events (`turn-span.ts`) and the retry loop's (`retry.ts`). */
export const PROVIDER_FIRST_DELTA_EVENT = ownText`provider.first_delta`;
export const PROVIDER_FINISH_EVENT = ownText`provider.finish`;
export const PROVIDER_RETRY_EVENT = ownText`provider.retry`;
export const PROVIDER_RETRY_ABANDONED_EVENT = ownText`provider.retry.abandoned`;
/** A vendor's schema refusal the classifier mapped to a typed violation, and one it could not map. */
export const PROVIDER_SCHEMA_REJECTED_EVENT = ownText`provider.schema_rejected`;
export const PROVIDER_SCHEMA_REJECTION_UNMAPPED_EVENT = ownText`provider.schema_rejection_unmapped`;
/** The rate-limit headers a response carried, on every wire that reads them. */
export const PROVIDER_RATE_LIMIT_EVENT = ownText`provider.rate_limit`;
/** Thinking the Anthropic API dropped from a turn under the block binding. */
export const PROVIDER_THINKING_DROPPED_EVENT = ownText`provider.thinking_dropped`;
/** The requested cache breakpoint depth is deeper than the conversation, so nothing was placed. */
export const PROVIDER_CACHE_DEPTH_UNREACHABLE_EVENT = ownText`provider.cache_depth_unreachable`;
/** The agent-sdk wire's own lines (`packages/inference/src/backends/agent-sdk/log.ts`). */
export const PROVIDER_TURN_EVENT = ownText`provider.turn`;
export const PROVIDER_SESSION_EVENT = ownText`provider.session`;
export const PROVIDER_ERROR_EVENT = ownText`provider.error`;
export const PROVIDER_DRIFT_EVENT = ownText`provider.drift`;
export const PROVIDER_REFUSAL_EVENT = ownText`provider.refusal`;
export const PROVIDER_LEAK_EVENT = ownText`provider.leak`;
export const PROVIDER_TERMINAL_TOOLS_EVENT = ownText`provider.terminal_tools`;
export const PROVIDER_COMPACTION_EVENT = ownText`provider.compaction`;

/** Log each distinct warning a channel-less task's sends collected; a batched task repeats one per send, so it logs once. */
export function logTaskWarnings(log: ProviderLogger, model: ModelId, warnings: readonly ScrubbedWarning[]): void {
  const seen = new Set<string>();
  for (const warning of warnings) {
    if (!seen.has(warning.message)) {
      seen.add(warning.message);
      log.emit("warn", PROVIDER_TASK_WARNING_EVENT, { model, code: warning.code, message: warning.message });
    }
  }
}

/** Bind the sink to one wire/provider pair — every line the backend emits carries both. */
export function providerLogger(log: InferenceLog, wire: Wire, providerId: ProviderId): ProviderLogger {
  const emit: ProviderLogger["emit"] = (level, event, fields) => {
    log[level]({ provider: true, wire, providerId, event, ...fields }, event);
  };
  return {
    emit,
    cache: (entry) => emit("info", PROVIDER_CACHE_EVENT, { ...entry }),
    sampling: (entry) =>
      emit("debug", PROVIDER_SAMPLING_EVENT, {
        turnId: entry.turnId,
        requested: entry.requested,
        applied: entry.applied,
        dropped: entry.dropped.map(({ knob, reason }) => ({ knob, reason })),
      }),
    capability: (entry) =>
      emit("debug", PROVIDER_CAPABILITY_EVENT, {
        turnId: entry.turnId,
        api: entry.api,
        providerId: entry.providerId,
        requestedModel: entry.requestedModel,
        ...(entry.servedModel !== undefined ? { servedModel: entry.servedModel } : {}),
        turns: entry.turns,
        droppedWarnings: entry.droppedWarnings.map(({ code, message }) => ({ code, message })),
      }),
    summarizeItem: (entry) =>
      // The event name carries the task so a grep filters cleanly: `provider.summarize-item` vs `provider.structured-item`.
      emit(entry.ok ? "info" : "warn", ownText`provider.${entry.task}-item`, {
        task: entry.task,
        model: entry.model,
        index: entry.index,
        durationMs: entry.durationMs,
        ok: entry.ok,
        tokensIn: entry.tokensIn,
        tokensOut: entry.tokensOut,
        finishReason: entry.finishReason,
        hasResponseFormat: entry.hasResponseFormat,
        ...(entry.errorKind !== undefined ? { errorKind: entry.errorKind } : {}),
      }),
    rateLimit: (turnId, snapshot) => emit(rateLimitLevel(snapshot.status), PROVIDER_RATE_LIMIT_EVENT, { turnId, ...snapshot }),
  };
}
