// The per-turn observability vocabulary a chat backend emits besides the reply text + final usage. Metadata
// only, never RP content. SDK-decoupled: status/limit fields are plain string/number, never an
// `@anthropic-ai/claude-agent-sdk` or `@ai-sdk/*` type — each backend maps its events at its boundary.

import type { ModelId } from "@orb/kit/ids";
import { z } from "zod";
import type { ScrubbedText, ScrubbedWarning } from "./scrubbed.ts";

const COMPACTION_TRIGGERS = ["manual", "auto"] as const;
export const compactionTriggerSchema = z.enum(COMPACTION_TRIGGERS);
const COMPACT_RESULTS = ["success", "failed"] as const;
export const compactResultSchema = z.enum(COMPACT_RESULTS);

const RATE_LIMIT_STATUSES = ["allowed", "allowed_warning", "rejected"] as const;
type RateLimitStatus = (typeof RATE_LIMIT_STATUSES)[number];
export const rateLimitStatusSchema = z.enum(RATE_LIMIT_STATUSES);

const SDK_ACTIVITY_STATUSES = ["compacting", "requesting"] as const;
export const sdkActivityStatusSchema = z.enum(SDK_ACTIVITY_STATUSES);
const ACTIVITY_STATUSES = [...SDK_ACTIVITY_STATUSES, "unknown"] as const;

/** The ban-risk canary surfaced loudly on the subscription path. Its words are what a server or the runtime said, so
 *  they arrive scrubbed: the snapshot rides the turn record and the `provider.rate_limit` log line. */
export interface RateLimitSnapshot {
  readonly status: RateLimitStatus;
  readonly rateLimitType: ScrubbedText | undefined;
  readonly resetsAt: number | undefined;
  readonly utilization: number | undefined;
  readonly isUsingOverage: boolean | undefined;
  readonly surpassedThreshold: number | undefined;
  readonly overageStatus: RateLimitStatus | undefined;
  readonly overageResetsAt: number | undefined;
  readonly overageDisabledReason: ScrubbedText | undefined;
  readonly errorCode: ScrubbedText | undefined;
}

/** The refusal a wire lands on the turn record, in one shape for every wire. */
export type RefusalEvent = Extract<ChatEvent, { readonly kind: "refusal" }>;

export type ChatEvent =
  | {
      readonly kind: "compaction";
      readonly at: number;
      readonly trigger: (typeof COMPACTION_TRIGGERS)[number];
      readonly preTokens: number;
      readonly postTokens: number | undefined;
      readonly durationMs: number | undefined;
      readonly preserved: boolean;
    }
  | {
      readonly kind: "api_retry";
      readonly at: number;
      readonly attempt: number;
      readonly maxRetries: number;
      readonly retryDelayMs: number;
      readonly errorStatus: number | null;
    }
  | ({ readonly kind: "rate_limit"; readonly at: number } & Pick<RateLimitSnapshot, "status" | "rateLimitType" | "resetsAt" | "utilization" | "isUsingOverage">)
  | {
      readonly kind: "status";
      readonly at: number;
      readonly status: (typeof ACTIVITY_STATUSES)[number];
      readonly compactResult: (typeof COMPACT_RESULTS)[number] | undefined;
    }
  | {
      readonly kind: "auth_status";
      readonly at: number;
      readonly isAuthenticating: boolean;
      readonly error: ScrubbedText | undefined;
    }
  | {
      // Silent-downgrade detection: the backend billed a different model than requested.
      readonly kind: "model_downgrade";
      readonly at: number;
      readonly requested: ModelId;
      readonly billed: readonly ScrubbedText[];
    }
  | ({ readonly kind: "warning"; readonly at: number } & ScrubbedWarning)
  | {
      // `category` is an open vocab; `explanation` is unstable human prose — display only, never parse.
      readonly kind: "refusal";
      readonly at: number;
      readonly model: ScrubbedText;
      readonly category: ScrubbedText | null;
      readonly explanation: ScrubbedText | null;
      readonly retried: boolean;
      readonly fallbackModel: ScrubbedText | null;
    }
  | {
      // A tool-less chat turn must report none: a non-empty list means a tool leaked past the discipline. A security
      // signal, never silent.
      readonly kind: "permission_leak";
      readonly at: number;
      readonly toolNames: readonly ScrubbedText[];
    };

/** Every {@link ChatEvent} besides `warning`: what a turn reports beyond its resolve and wire drops. */
export type ChatRunnerEvent = Exclude<ChatEvent, { readonly kind: "warning" }>;
