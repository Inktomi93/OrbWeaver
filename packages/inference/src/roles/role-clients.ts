// Each callable folds its binding at call time; a re-point governs the next call without invalidation.
// The executor owns execution authority and strike-out; resolved(task) keeps the unavailable projection.

import type { Principal } from "@orb/contracts/identity";
import type { BindingActor, Task, UnavailableCause } from "@orb/contracts/inference";
import { canFund } from "@orb/contracts/inference";
import { rolePresetParamsOf } from "@orb/contracts/preset";
import type { EmbedResult, RerankResult, SummarizeResult } from "@orb/contracts/providers";
import type { RerankCallOptions, RerankDocument, RerankQuery, RoleClientTask, SummarizeInput } from "@orb/contracts/role-clients";
import type { ScrubbedText } from "#contract";
import { ownText } from "#contract";
import type { ProviderExecutor } from "../contract/backend.ts";
import { ProviderError } from "../contract/errors.ts";
import type { ResolvedEmbedKnobs } from "../contract/resolve.ts";
import type { Resolved } from "../contract/resolved.ts";
import type { EmbedRequest, RoleClientsWithSignal, StructuredCallOptions, SummarizeCallOptions, TaskSampling } from "../contract/roles.ts";
import type { BindRoleClients, InferenceLog } from "../contract/runtime.ts";
import type { ResolverContext } from "../contract/task-resolution.ts";
import { NoConnectionError, resolveEmbed, resolveTask } from "../resolve/index.ts";

// The caller's options onto the backend request. The role surface speaks `maxOutputTokens` (the posture
// vocabulary); the backend request keeps `maxTokens`, so this is the one place the name changes.
function samplerFields(opts: SummarizeCallOptions): TaskSampling {
  const { maxOutputTokens, ...rest } = rolePresetParamsOf(opts);
  return { ...rest, ...(maxOutputTokens !== undefined ? { maxTokens: maxOutputTokens } : {}) };
}

/** The log message an embed knob the model cannot honour is written under, one entry per dropped knob. */
export const EMBED_KNOB_DROPPED_LOG = "inference: embed knob dropped";

// What the user is told per availability cause — a mapped Record, so a new `UNAVAILABLE_CAUSES` member fails
// `tsc` here.
const REFUSAL_TEXT: Record<UnavailableCause, (task: Task) => ScrubbedText> = {
  "no-connection": (task) => ownText`no ${task} connection is bound for this user — bind one in Connections`,
  "key-rejected": (task) => ownText`the provider rejected the key on the connection bound for "${task}" — replace it in Saved keys, or pick another connection`,
  "key-revoked-unreachable": (task) =>
    ownText`the key on the connection bound for "${task}" was paused when its server stopped responding — once it answers, clear revoked in Saved keys`,
  "key-revoked-by-user": (task) => ownText`you revoked the key on the connection bound for "${task}" — clear revoked or replace it in Saved keys`,
  "endpoint-unreachable": (task) => ownText`the connection bound for "${task}" is unreachable right now`,
  "runtime-missing": (task) => ownText`the connection bound for "${task}" needs the Claude runtime, which is not installed on this server`,
  "background-refused": (task) => ownText`the connection bound for "${task}" does not allow background work — enable it in Connections`,
  "requirement-unmet": (task) => ownText`the model bound for "${task}" cannot do this task — pick another in Connections`,
  unavailable: (task) => ownText`the connection bound for "${task}" uses a backend this server does not run`,
  "model-load-failed": (task) => ownText`the built-in model bound for "${task}" failed to load on this server — the next call retries it`,
};

/** The refusal for a task that cannot run, named by its availability cause. One home, so a caller that learns
 *  the cause from the availability verdict tells the user the same thing the role call does. */
export function unavailableRefusal(task: Task, cause: UnavailableCause): NoConnectionError {
  return new NoConnectionError(REFUSAL_TEXT[cause](task));
}

// The embed request off the fold's knobs — each optional knob spread only when set (`exactOptionalPropertyTypes`).
function embedRequestOf(conn: Resolved<"embed">, input: string | readonly string[], knobs: ResolvedEmbedKnobs, signal: AbortSignal): EmbedRequest {
  return {
    connection: conn,
    input,
    signal,
    ...(knobs.dimensions !== undefined ? { dimensions: knobs.dimensions } : {}),
    ...(knobs.inputType !== undefined ? { inputType: knobs.inputType } : {}),
    ...(knobs.instruction !== undefined ? { instruction: knobs.instruction } : {}),
  };
}

export function createRoleClientsFor(args: {
  readonly ctx: ResolverContext;
  readonly executor: ProviderExecutor;
  readonly log: InferenceLog;
}): BindRoleClients {
  const { ctx, executor, log } = args;

  return (funder: Principal, actor?: BindingActor): RoleClientsWithSignal => {
    const live = async <T extends RoleClientTask>(task: T, signal: AbortSignal): Promise<Resolved<T>> => {
      const { resolved } = await resolveTask(ctx, { task, principal: funder, signal, reach: "full", ...(actor !== undefined ? { actor } : {}) });
      // The owner's per-row consent to unattended spend: a background task on a row that withholds it runs
      // nothing, and reads as the same "nothing ran" class as no binding (the callers' existing degrade).
      if (!canFund(resolved, task)) {
        throw unavailableRefusal(task, "background-refused");
      }
      return resolved;
    };

    return {
      embed: async (input, opts): Promise<EmbedResult> => {
        const conn = await live("embed", opts.signal);
        if (conn.capability.kind !== "embedding") {
          throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`the embed binding resolved to a non-embedding model` });
        }
        const knobs = resolveEmbed({ inputType: opts.inputType, instruction: opts.instruction }, conn.capability.embedding);
        for (const warning of knobs.warnings) {
          log.warn({ code: warning.code, message: warning.message }, EMBED_KNOB_DROPPED_LOG);
        }
        return executor.embed(embedRequestOf(conn, input, knobs, opts.signal));
      },
      rerank: async (query: RerankQuery, documents: RerankDocument[], opts: RerankCallOptions<AbortSignal>): Promise<RerankResult> => {
        const conn = await live("rerank", opts.signal);
        return executor.rerank({
          connection: conn,
          query,
          documents,
          ...(opts.instruction !== undefined ? { instruction: opts.instruction } : {}),
          signal: opts.signal,
        });
      },
      summarize: async (inputs: readonly SummarizeInput[], opts: SummarizeCallOptions): Promise<SummarizeResult> => {
        const conn = await live("summarize", opts.signal);
        return executor.summarize({
          connection: conn,
          inputs,
          onObservedResult: opts.onObservedResult,
          slopAllowNames: opts.slopAllowNames,
          words: opts.words,
          signal: opts.signal,
          ...samplerFields(opts),
        });
      },
      structured: async (inputs: readonly SummarizeInput[], opts: StructuredCallOptions): Promise<SummarizeResult> => {
        const conn = await live("structured", opts.signal);
        return executor.structured({
          connection: conn,
          inputs,
          responseFormat: opts.responseFormat,
          onObservedResult: opts.onObservedResult,
          slopAllowNames: opts.slopAllowNames,
          words: opts.words,
          signal: opts.signal,
          ...samplerFields(opts),
        });
      },
      resolved: async <T extends RoleClientTask>(task: T, signal: AbortSignal): Promise<Resolved<T> | null> => {
        try {
          return await live(task, signal);
        } catch (err) {
          if (err instanceof NoConnectionError) {
            return null;
          }
          throw err;
        }
      },
    };
  };
}
