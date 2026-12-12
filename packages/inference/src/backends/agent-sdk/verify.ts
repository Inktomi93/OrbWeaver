// The init-frame shape guard, the SDK error classifiers and the finish-reason table of the agent-sdk wire.
// They speak the SDK's private vocabulary (`SDKAssistantMessageError` codes, `SDKResultError` subtypes, the init frame),
// so they live in this backend (D8), not in the SDK-free `backends/http` and `backends/wire`. They map onto the SDK-free
// `ProviderErrorKind` vocabulary so the runner builds one `ProviderError` surface for every caller.

import type { SDKAssistantMessage, SDKAssistantMessageError, SDKResultError, TerminalReason } from "@anthropic-ai/claude-agent-sdk";
import type { NormalizedFinishReason } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { ownText } from "#contract";
import { ANTHROPIC_STOP_WORDS } from "#src/contract/chat.ts";
import type { ProviderErrorClass } from "#src/contract/errors.ts";
import { ProviderError } from "#src/contract/errors.ts";
import { initFrameMissingMessage } from "./wire-read-copy.ts";

/**
 * The init-frame shape guard. The SDK's `system/init` frame carries the `session_id` every later resume lookup is keyed
 * by, plus `apiKeySource` (the subscription-versus-key canary). If an SDK release drops or renames either, every later
 * `session_id`-keyed lookup would silently corrupt, so the first turn refuses as a non-retryable malformed message instead.
 */
export function assertInitFrameShape(message: unknown): void {
  const init = isPlainObject(message) ? message : {};
  if (typeof init["session_id"] !== "string" || init["session_id"].length === 0) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${initFrameMissingMessage("session_id")}` });
  }
  if (typeof init["apiKeySource"] !== "string") {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${initFrameMissingMessage("apiKeySource")}` });
  }
}

/**
 * Classify an SDK assistant-error code → the normalized vocab. Exhaustive (no `default`) so a new SDK
 * error code is a `tsc` error here, not a silent collapse to "server". `overloaded` is transient capacity
 * pressure; `max_output_tokens` is not retryable: a resend runs under the same cap and re-buys the same cut, as on every wire.
 */
export function classifyAssistantError(code: SDKAssistantMessageError): ProviderErrorClass {
  switch (code) {
    case "authentication_failed":
    case "oauth_org_not_allowed":
      return { kind: "auth_failed", retryable: false };
    // A held account or a pending verification blocks the ACCOUNT, not the token: `auth_failed` would strike
    // out a key that works again once the account clears, so these ride the account-state kind.
    case "account_on_hold":
    case "verification_required":
    case "billing_error":
      return { kind: "billing", retryable: false };
    // A Bedrock/Vertex credential fault: the spawn authenticates with the stored setup token, which is not
    // the credential that failed, so this must not strike it out.
    case "cloud_credential_error":
      return { kind: "unknown", retryable: false };
    case "rate_limit":
      return { kind: "rate_limit", retryable: true };
    case "invalid_request":
      return { kind: "invalid", retryable: false };
    case "model_not_found":
      return { kind: "model_unavailable", retryable: false };
    case "max_output_tokens":
      return { kind: "max_output", retryable: false };
    case "server_error":
    case "overloaded":
      return { kind: "server", retryable: true };
    case "unknown":
      return { kind: "unknown", retryable: false };
    default:
      return assertNeverClassification(code);
  }
}

/**
 * Is the runtime's own retry of this failure futile, so the turn ends at once? A failure no resend of ours cures is
 * futile for the runtime too, except a capped output: the runtime's retry of that call lowers the cap, which ours never
 * does.
 */
export function runtimeRetryIsFutile(code: SDKAssistantMessageError): boolean {
  return code !== "max_output_tokens" && !classifyAssistantError(code).retryable;
}

/**
 * Classify an SDK error-RESULT subtype → the normalized vocab. Exhaustive over
 * `SDKResultError["subtype"]`. `error_max_turns` maps to `aborted` (a tool loop hit its ceiling — not a
 * server fault and not worth retrying as-is).
 */
export function classifyResultSubtype(subtype: SDKResultError["subtype"]): ProviderErrorClass {
  switch (subtype) {
    case "error_during_execution":
      return { kind: "server", retryable: true };
    case "error_max_turns":
      return { kind: "aborted", retryable: false };
    case "error_max_budget_usd":
      return { kind: "billing", retryable: false };
    case "error_max_structured_output_retries":
      return { kind: "invalid", retryable: false };
    default:
      return assertNeverClassification(subtype);
  }
}

type StopReason = NonNullable<SDKAssistantMessage["message"]["stop_reason"]>;

// Each stop and terminal reason the SDK reports as the reason a turn records: the Messages API's stop words from their
// one table, then the runtime's terminal reasons. Total over both unions, so a reason the SDK adds fails `tsc` here.
const AGENT_SDK_FINISH_REASON = {
  ...ANTHROPIC_STOP_WORDS,
  compaction: "other",
  completed: "stop",
  ["prompt_too_long"]: "length",
  ["budget_exhausted"]: "length",
  ["blocking_limit"]: "other",
  ["rapid_refill_breaker"]: "other",
  ["image_error"]: "other",
  ["model_error"]: "other",
  ["api_error"]: "other",
  ["malformed_tool_use_exhausted"]: "other",
  ["aborted_streaming"]: "other",
  ["aborted_tools"]: "other",
  ["stop_hook_prevented"]: "other",
  ["hook_stopped"]: "other",
  ["tool_deferred"]: "other",
  ["max_turns"]: "other",
  ["background_requested"]: "other",
  ["structured_output_retry_exhausted"]: "other",
  ["tool_deferred_unavailable"]: "other",
  ["turn_setup_failed"]: "other",
} as const satisfies Readonly<Record<StopReason | TerminalReason, NormalizedFinishReason>>;

function isAgentSdkReason(raw: string): raw is keyof typeof AGENT_SDK_FINISH_REASON {
  return Object.hasOwn(AGENT_SDK_FINISH_REASON, raw);
}

/** The reason a turn records from the raw stop or terminal reason, `null` when the SDK reported neither. The result
 *  frame types its `stop_reason` as a plain string, so a word outside both unions records `other` beside the raw one. */
export function agentSdkFinishReasonOf(raw: string | null): NormalizedFinishReason | null {
  if (raw === null || raw === "") {
    return null;
  }
  return isAgentSdkReason(raw) ? AGENT_SDK_FINISH_REASON[raw] : "other";
}

/**
 * Classify an SDK loop-level `TerminalReason` → the normalized vocab. Exhaustive over the `TerminalReason` union, so a
 * new member is a `tsc` error. Unlike `classifyResultSubtype`, the terminal reason distinguishes the ban-risk,
 * context-overflow and input-error causes an error result otherwise flattens, so `buildResultError` prefers it to the
 * subtype, and the reasons {@link namesFlattenedCause} names outrank the assistant code and the status too.
 * `blocking_limit` is a hard block (non-retryable: retrying courts a ban); `rapid_refill_breaker` is a transient
 * breaker (retry after backoff). Both keep `kind:"rate_limit"`; the member rides `terminalReason` and `detail`, so a
 * consumer tells them apart without a new error kind.
 */
export function classifyTerminalReason(reason: TerminalReason): ProviderErrorClass {
  switch (reason) {
    case "blocking_limit":
      return { kind: "rate_limit", retryable: false };
    case "rapid_refill_breaker":
      return { kind: "rate_limit", retryable: true };
    case "prompt_too_long":
      return { kind: "context_overflow", retryable: false };
    case "image_error":
      return { kind: "invalid", retryable: false };
    // Deferral requested against a runtime/config that can't honor it — a retry won't make the feature
    // exist, so it classifies with the input errors, not the aborts (unlike `tool_deferred`, a clean stop).
    case "tool_deferred_unavailable":
      return { kind: "invalid", retryable: false };
    case "model_error":
      return { kind: "server", retryable: true };
    // Upstream API fault / pre-turn setup (spawn) fault / the model exhausting the runtime's own
    // malformed-tool-use retries — all transient generation-side faults, same treatment as `model_error`.
    case "api_error":
    case "turn_setup_failed":
    case "malformed_tool_use_exhausted":
      return { kind: "server", retryable: true };
    // The caller-imposed spend ceiling — mirrors `error_max_budget_usd` (classifyResultSubtype): a
    // retry burns budget again, never auto-retry into spend.
    case "budget_exhausted":
      return { kind: "billing", retryable: false };
    // Mirrors `error_max_structured_output_retries`: the schema/output contract can't be met as-given.
    case "structured_output_retry_exhausted":
      return { kind: "invalid", retryable: false };
    case "aborted_streaming":
    case "aborted_tools":
    case "stop_hook_prevented":
    case "hook_stopped":
    case "tool_deferred":
    case "max_turns":
    case "background_requested":
      return { kind: "aborted", retryable: false };
    case "completed":
      // A `completed` terminal reason on the ERROR path is contradictory — treat conservatively as a
      // transient server fault (it never reaches the success return, which handles the normal completion).
      return { kind: "server", retryable: true };
    default:
      return assertNeverClassification(reason);
  }
}

// The terminal reasons that name a cause the assistant code and the HTTP status flatten: a block that a retry courts a
// ban on, a breaker, and a prompt over the window (an `invalid_request` code or a 400 to the frames before them).
const FLATTENED_CAUSES: ReadonlySet<TerminalReason> = new Set<TerminalReason>(["blocking_limit", "rapid_refill_breaker", "prompt_too_long"]);

/** Does this terminal reason name a cause the failed turn's assistant code and status flatten? Such a reason classifies
 *  the turn whatever those say. */
export function namesFlattenedCause(reason: TerminalReason): boolean {
  return FLATTENED_CAUSES.has(reason);
}

// Compile-time exhaustiveness guard — a new SDK union member makes `value` non-`never` (a `tsc` error).
// Falls back to the conservative non-retryable "unknown" if ever reached at runtime.
function assertNeverClassification(_value: never): ProviderErrorClass {
  return { kind: "unknown", retryable: false };
}
