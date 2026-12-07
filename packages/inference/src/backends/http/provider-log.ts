// The shared `provider.*` structured-log sink. Every call emits ONE line tagged `provider: true` plus a
// per-call wire/provider + event string, so the whole provider trail is greppable. Logs are metadata only —
// never prompt/RP/system-prompt content. A FACTORY over the injected `InferenceLog` (no `getLog()` global:
// the package never imports the server's logger).

import type { ProviderId, ResolvedWarning } from "@orb/contracts/inference";
import type { ProviderLogger } from "#src/contract/http.ts";
import type { InferenceLog } from "#src/contract/runtime.ts";

/** The event an embed backend emits when it shortens an input to the engine's window; the one spelling both backends and their suites use. */
export const EMBED_CLAMPED_EVENT = "provider.embed-clamped";
/** The turn's two receipt events — the one spelling the emitters below and the suites that pin the receipts use. */
export const PROVIDER_SAMPLING_EVENT = "provider.sampling";
export const PROVIDER_CAPABILITY_EVENT = "provider.capability";
/** A delta key or output item type no table names: the turn went on and the route and key are logged once. */
export const PROVIDER_UNMODELLED_EVENT = "provider.unmodelled";
/** A warning a task with no warnings channel collected (embed, rerank, image embed): the log is its one witness. */
export const PROVIDER_TASK_WARNING_EVENT = "provider.task-warning";
/** The explicit-cache placement line; the turn span's event shares this name deliberately (`turn-span.ts`). */
export const PROVIDER_CACHE_EVENT = "provider.cache";
/** The system block a route asked to cache could not be marked, because the per-turn half is joined into the same row. */
export const PROVIDER_CACHE_SYSTEM_DYNAMIC_EVENT = "provider.cache_system_dynamic";

/** Log each distinct warning a channel-less task's sends collected; a batched task repeats one per send, so it logs once. */
export function logTaskWarnings(log: ProviderLogger, model: string, warnings: readonly ResolvedWarning[]): void {
  const seen = new Set<string>();
  for (const warning of warnings) {
    if (!seen.has(warning.message)) {
      seen.add(warning.message);
      log.emit("warn", PROVIDER_TASK_WARNING_EVENT, { model, code: warning.code, message: warning.message });
    }
  }
}

/** Bind the sink to one wire/provider pair — every line the backend emits carries both. */
export function providerLogger(log: InferenceLog, wire: string, providerId: ProviderId): ProviderLogger {
  const emit: ProviderLogger["emit"] = (level, event, fields = {}) => {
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
      emit(entry.ok ? "info" : "warn", `provider.${entry.task}-item`, {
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
  };
}
