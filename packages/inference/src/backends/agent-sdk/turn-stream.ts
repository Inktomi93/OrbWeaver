// The SDK message stream → `ChatResult` reducer. It is isolated from the spawn so it is unit-testable with a hand-built
// stream. It speaks the SAME record as every other wire: usage through the normalized core, `finishReason`
// through the shared fold, and the agent-sdk-only facts (the 5m/1h cache split, warm-spare, the SDK session id)
// under `providerMetadata[<providerId>]`. Cost on a subscription is `estimated` — the SDK's `costUSD` is what
// the turn WOULD have billed at API prices; no invoice exists.
//
// OUTPUT CAP: a reply that reaches `CLAUDE_CODE_MAX_OUTPUT_TOKENS` is continued by the bundled runtime a fixed number
// of times (the runtime's own recovery limit, which no env or option changes), each call re-reading the prompt. A reply that ends inside those calls completes normally, longer than the cap; one that
// does not fails the turn, and the reducer returns the text the calls wrote (none, when the cap went to thinking) as a
// truncated reply, like every other wire. Either way the turn carries `outputCapReached`, because the reply ran past the requested cap.

import type { SDKAssistantMessageError, SDKMessage, SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ReportedContextFill } from "@orb/contracts/chat";
import type { ChatUsage } from "@orb/contracts/inference";
import { reasoningUsageOf, unpricedCost } from "@orb/contracts/inference";
import { secondsToMs } from "@orb/kit/time";
import type { z } from "zod";
import { classifyHttpStatus, quotedText, scrubbedText } from "#backends/http";
import type { WitnessBook, WitnessKind } from "#backends/wire";
import { agentSdkVariantMetadata } from "#backends/wire";
import type {
  AgentSdkSessionId,
  AgentSdkSessionTotals,
  ANTHROPIC_STOP_WORDS,
  ChatEvent,
  ChatResult,
  ProviderScrubSet,
  RateLimitSnapshot,
  ReportedServedModel,
  ScrubbedText,
  ToolCallInput,
} from "#contract";
import { agentSdkSessionIdSchema, ownText, ProviderError, retryRefused, STREAM_TRUNCATED_REASON } from "#contract";
import type { AgentSdkTerminalReason } from "#src/contract/agent-sdk-native.ts";
import { UNRECOGNIZED_SDK_VALUE } from "#src/contract/agent-sdk-native.ts";
import { assertNever } from "#src/contract/errors.ts";
import type { AgentSdkApiKeySource, AgentSdkLog, TurnStreamContext } from "./contract.ts";
import { agentSdkApiKeySourceSchema, agentSdkTerminalReasonSchema } from "./contract.ts";
import { isTerminalToolCall, toTerminalCall } from "./terminal-tools.ts";
import { futileRetryMessage, TURN_CANCELLED_MESSAGE, turnFailedLabel } from "./turn-failure-copy.ts";
import {
  agentSdkFinishReasonOf,
  classifyAssistantError,
  classifyResultSubtype,
  classifyTerminalReason,
  namesFlattenedCause,
  runtimeRetryIsFutile,
} from "./verify.ts";
import { assertSdkMessageRead, isReadSystemFrame, unmodelledFrameType, unmodelledSystemSubtype } from "./wire-read.ts";

const ANTHROPIC_PREFIX_RE = /^anthropic\//u;

const OUTPUT_CAP_ERROR: SDKAssistantMessageError = "max_output_tokens";
// The Messages API's own stop word for a capped reply, a key of the one stop-word table, which maps it to `length`.
const OUTPUT_CAP_STOP_REASON = "max_tokens" satisfies keyof typeof ANTHROPIC_STOP_WORDS;

/** Reduce an SDK message stream into a `ChatResult`; throws `ProviderError` on any failure result. A stream
 *  that ends without a `result` frame is a TRUNCATED turn and a retryable provider fault. */
export async function consumeTurnStream(
  stream: AsyncIterable<SDKMessage>,
  ctx: TurnStreamContext,
  log: AgentSdkLog,
  witness: WitnessBook,
): Promise<ChatResult> {
  const acc = new TurnAccumulator(ctx, log, witness);
  let streamFailure: unknown;
  try {
    for await (const message of stream) {
      assertSdkMessageRead(message);
      if (typeof message.session_id === "string" && message.session_id.length > 0) {
        acc.observeSessionId(agentSdkSessionIdSchema.parse(message.session_id));
      }
      dispatch(acc, message);
    }
  } catch (error) {
    streamFailure = error;
  }

  if (acc.sawTerminalFrame && ctx.onObservedResult !== undefined) {
    const captured: Promise<void> = ctx.onObservedResult(acc.snapshot());
    await captured;
  }
  if (streamFailure !== undefined) {
    return finishTurnWithError(acc, streamFailure);
  }
  if (!acc.sawTerminalFrame && ctx.signal.aborted) {
    return finishTurnWithError(acc, new ProviderError({ kind: "aborted", retryable: false, message: ownText`${TURN_CANCELLED_MESSAGE}`, model: ctx.model }));
  }
  if (!acc.sawTerminalFrame) {
    return finishTurnWithError(
      acc,
      new ProviderError({
        kind: "truncated",
        retryable: true,
        message: ownText`agent-sdk: the message stream ended without a result frame (truncated turn)`,
        model: ctx.model,
        terminalReason: STREAM_TRUNCATED_REASON,
        ...(acc.errorSessionId !== undefined ? { sessionId: acc.errorSessionId } : {}),
      }),
    );
  }
  // A structured turn's payload is the `structured_output` frame; the prose beside it is never read as the payload.
  if (ctx.expectsStructured && acc.structuredOutput === undefined) {
    return finishTurnWithError(
      acc,
      new ProviderError({
        kind: "invalid",
        retryable: false,
        message: ownText`agent-sdk: the turn asked for structured output and produced no structured_output frame`,
        model: ctx.model,
      }),
    );
  }
  return acc.finish();
}

async function finishTurnWithError(acc: TurnAccumulator, error: unknown): Promise<never> {
  await acc.ctx.settleExecution?.();
  return acc.finishWithError(error);
}

function dispatch(acc: TurnAccumulator, message: SDKMessage): void {
  switch (message.type) {
    case "assistant":
      handleAssistant(acc, message);
      break;
    case "system":
      handleSystem(acc, message);
      break;
    case "rate_limit_event":
      handleRateLimitEvent(acc, message);
      break;
    case "auth_status":
      handleAuthStatus(acc, message);
      break;
    case "result":
      handleResult(acc, message);
      break;
    case "stream_event":
      handleStreamEvent(acc, message);
      break;
    case "user":
    case "tool_progress":
    case "tool_use_summary":
    case "prompt_suggestion":
    case "conversation_reset":
      acc.log.debug({ messageType: message.type }, "agent-sdk: unhandled sdk message type");
      break;
    default:
      // The declared union is exhausted above, so this is a type a newer runtime sends.
      acc.witness.add(SYSTEM_FRAME_KIND, unmodelledFrameType(message));
      break;
  }
}

type Narrow<K extends SDKMessage["type"]> = Extract<SDKMessage, { type: K }>;

// The normalized-core half the `result` frame fills. ABSENCE IS NULL, NEVER ZERO on the billed axes.
interface UsageAcc {
  tokensIn: number | null;
  tokensOut: number | null;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  costUsd: number | null;
}

// The agent-sdk-only facts that ride `providerMetadata[<providerId>]`.
interface SdkMetadata {
  cacheCreation5mTokens: number | null;
  cacheCreation1hTokens: number | null;
  webSearchRequests: number;
  warmSpareClaimed: boolean | null;
  sdkSessionId: AgentSdkSessionId | null;
  apiKeySource: AgentSdkApiKeySource | null;
  servedModel: ScrubbedText | null;
}

// Owns all turn-local state; `finish()`/`finishWithError()` are the only exits.
class TurnAccumulator {
  reply = "";
  structuredOutput: unknown;
  reasoning = "";
  sessionId: AgentSdkSessionId | null = null;
  stopReason: string | null = null;
  terminalReason: AgentSdkTerminalReason | null = null;
  private terminalFrames = 0;
  ttftMs: number | null = null;
  durationApiMs: number | null = null;
  apiErrorStatus: number | null = null;
  numTurns = 0;
  rateLimit: RateLimitSnapshot | null = null;
  // The model the init frame says the runtime runs this request as.
  runtimeModel: string | null = null;
  reasoningTokens: number | null = null;
  redactedThinkingBlocks = 0;
  // A model call stopped on the output cap, so the runtime continued the reply (see the file header).
  outputCapReached = false;
  // The context the turn's last model call held once it answered, and the model that made it.
  lastCall: { readonly tokens: number; readonly model: string } | null = null;
  // `lastCall` against the window the runtime states for its model; null when either is missing.
  contextFill: ReportedContextFill | null = null;
  // The result frame's usage, whole: what no typed field reads rides the sidecar's `raw`.
  resultUsage: SDKResultMessage["usage"] | null = null;
  lastRetryError: SDKAssistantMessageError | undefined;
  // The code on the runtime's synthetic API-error assistant frame, and the upstream request id it names.
  assistantError: SDKAssistantMessageError | undefined;
  requestId: ScrubbedText | undefined;
  // The operator label of a failed result, for the `provider.error` line (the message carries runtime text).
  failureLabel: ScrubbedText | undefined;
  readonly terminalToolCalls: ToolCallInput[] = [];
  readonly events: ChatEvent[] = [];
  readonly usageAcc: UsageAcc = {
    tokensIn: null,
    tokensOut: null,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    contextWindow: null,
    maxOutputTokens: null,
    costUsd: null,
  };
  readonly meta: SdkMetadata = {
    cacheCreation5mTokens: null,
    cacheCreation1hTokens: null,
    webSearchRequests: 0,
    warmSpareClaimed: null,
    sdkSessionId: null,
    apiKeySource: null,
    servedModel: null,
  };
  readonly startedAt: number;
  readonly ctx: TurnStreamContext;
  readonly log: AgentSdkLog;
  // What the runtime sent that no table names; the runner folds it into the turn's warnings.
  readonly witness: WitnessBook;

  constructor(ctx: TurnStreamContext, log: AgentSdkLog, witness: WitnessBook) {
    this.ctx = ctx;
    this.log = log;
    this.witness = witness;
    this.startedAt = ctx.now();
  }

  private buildUsage(): ReportedServedModel<ChatUsage> {
    return {
      model: this.ctx.model,
      servedModel: this.meta.servedModel,
      tokenDetails: null,
      ...this.usageAcc,
      // The runtime's `thinking_tokens` frame states its own guess, never a count the API billed.
      ...reasoningUsageOf(this.reasoningTokens, "estimated"),
      // A subscription's SDK-computed price is notional — no invoice exists.
      ...(this.usageAcc.costUsd === null
        ? unpricedCost("sdk-unreported")
        : { costUsd: this.usageAcc.costUsd, costDetails: null, costProvenance: "estimated" as const }),
    };
  }

  markTerminalFrame(): void {
    this.terminalFrames += 1;
  }

  get sawTerminalFrame(): boolean {
    return this.terminalFrames > 0;
  }

  observeSessionId(id: AgentSdkSessionId): void {
    const firstSighting = this.sessionId === null;
    this.sessionId = id;
    this.meta.sdkSessionId = id;
    if (firstSighting) {
      this.ctx.onSessionId?.(id);
    }
  }

  emit(event: ChatEvent): void {
    this.events.push(event);
    this.ctx.onEvent?.(event);
  }

  private logTurn(ok: boolean): void {
    this.log.turn({
      ...(this.ctx.turnId !== undefined ? { turnId: this.ctx.turnId } : {}),
      ...(this.ctx.chatId !== undefined ? { chatId: this.ctx.chatId } : {}),
      ...(this.sessionId !== null ? { sessionId: this.sessionId } : {}),
      ...(this.meta.apiKeySource !== null ? { apiKeySource: this.meta.apiKeySource } : {}),
      requestedModel: this.ctx.model,
      ...(this.meta.servedModel !== null ? { servedModel: this.meta.servedModel } : {}),
      ...(this.ctx.disposition !== undefined ? { disposition: this.ctx.disposition } : {}),
      terminalReason: this.terminalReason,
      numTurns: this.numTurns,
      durationMs: this.ctx.now() - this.startedAt,
      ttftMs: this.ttftMs,
      ok,
      ...(this.contextFill !== null ? { contextUsage: this.contextFill } : {}),
      usage: {
        ...(this.usageAcc.tokensIn !== null ? { tokensIn: this.usageAcc.tokensIn } : {}),
        ...(this.usageAcc.tokensOut !== null ? { tokensOut: this.usageAcc.tokensOut } : {}),
        reasoningTokens: this.reasoningTokens,
        cacheReadTokens: this.usageAcc.cacheReadTokens,
        cacheWriteTokens: this.usageAcc.cacheWriteTokens,
        ...(this.usageAcc.costUsd !== null ? { costUsd: this.usageAcc.costUsd } : {}),
      },
    });
  }

  finish(): ChatResult {
    this.logTurn(true);
    return this.snapshot();
  }

  // The turn as the runtime answered it. A structured turn's reply is its `structured_output` payload, never the prose
  // beside it; the runner folds that payload against the plan as every wire folds its reply.
  snapshot(): ChatResult {
    const toolCalls = this.ctx.captureTerminalTools === true ? this.terminalToolCalls : undefined;
    // The subscription's own facts, narrowed to the closed per-wire sidecar the variant stores
    // (`packages/inference/src/backends/wire/provider-metadata.ts`). `apiKeySource` stays OUT of the record on purpose:
    // it is a turn-LOG canary (sub vs key) with no meaning on a stored generation.
    const providerMetadata = agentSdkVariantMetadata({
      cacheCreation5mTokens: this.meta.cacheCreation5mTokens,
      cacheCreation1hTokens: this.meta.cacheCreation1hTokens,
      webSearchRequests: this.meta.webSearchRequests,
      warmSpareClaimed: this.meta.warmSpareClaimed,
      sdkSessionId: this.meta.sdkSessionId,
      servedModel: this.meta.servedModel,
      durationApiMs: this.durationApiMs,
      numTurns: this.numTurns,
      outputCapReached: this.outputCapReached,
      contextFill: this.contextFill,
      resultUsage: this.resultUsage,
    });
    return {
      reply: this.ctx.expectsStructured && this.structuredOutput !== undefined ? JSON.stringify(this.structuredOutput) : this.reply.trim(),
      ...(toolCalls !== undefined ? { toolCalls } : {}),
      reasoning: this.reasoning,
      reasoningRedacted: this.redactedThinkingBlocks > 0,
      stopReason: this.stopReason,
      terminalReason: this.terminalReason,
      // Surfaced calls are the finish signal on every wire (`language-model/result.ts`), whatever word the runtime stopped on.
      finishReason: toolCalls !== undefined && toolCalls.length > 0 ? "tool" : agentSdkFinishReasonOf(this.stopReason ?? this.terminalReason),
      ttftMs: this.ttftMs,
      durationApiMs: this.durationApiMs,
      apiErrorStatus: this.apiErrorStatus,
      numTurns: this.numTurns,
      generationId: null,
      appliedEffort: this.ctx.appliedEffort,
      usage: this.buildUsage(),
      providerMetadata,
      events: this.events,
      rateLimit: this.rateLimit,
      // The SDK subprocess hands back no HTTP response, so no header names a request.
      requestIds: null,
    };
  }

  finishWithError(error: unknown): never {
    throw this.logAndBuildError(error);
  }

  private logAndBuildError(error: unknown): ProviderError {
    const perr = this.toProviderError(error);
    this.logTurn(false);
    // A spawn death, a transport fault, and the message stream ending with no result frame are one class: the child
    // died mid-turn, and its last stderr words are the diagnosis.
    const spawnDeath = perr.kind === "server" || perr.kind === "unknown" || perr.kind === "truncated";
    const tail = spawnDeath ? this.ctx.stderrTail?.() : undefined;
    this.log.error(perr, {
      // The child's own lines, quoted whole (they span lines) and scrubbed of the credential it ran under.
      ...(tail !== undefined && tail.length > 0 ? { stderrTail: quotedText(tail, this.ctx.secrets) } : {}),
      ...(this.failureLabel !== undefined ? { label: this.failureLabel } : {}),
    });
    return perr;
  }

  get errorSessionId(): AgentSdkSessionId | undefined {
    return this.sessionId ?? undefined;
  }

  private toProviderError(error: unknown): ProviderError {
    if (error instanceof ProviderError) {
      return error;
    }
    const sessionId = this.errorSessionId;
    const safe = this.ctx.safeErrorMessage(error);
    return new ProviderError({
      ...this.ctx.failureClassOf(error),
      message: safe,
      model: this.ctx.model,
      ...(sessionId !== undefined ? { sessionId } : {}),
      cause: this.ctx.safeCause(error),
    });
  }
}

// The context a model call held once it answered: its prompt, cached parts included, and its reply. The parameter is
// optional because the wire read admits a frame that carries no call usage (`wire-read.ts`).
function lastCallOf(usage: Narrow<"assistant">["message"]["usage"] | undefined, model: string): TurnAccumulator["lastCall"] {
  if (usage === undefined) {
    return null;
  }
  return { tokens: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + usage.output_tokens, model };
}

function handleAssistant(acc: TurnAccumulator, message: Narrow<"assistant">): void {
  acc.stopReason = message.message.stop_reason ?? acc.stopReason;
  // The code belongs to the model call this frame reports: a later clean frame clears an earlier leg's code,
  // so only the synthetic error frame that immediately precedes a failed result can classify it.
  acc.assistantError = message.error;
  acc.requestId = message.request_id === undefined ? acc.requestId : scrubbedText(message.request_id, acc.ctx.secrets);
  // A frame carrying an error code is the runtime's synthetic failure notice, not model output.
  const synthetic = message.error !== undefined;
  if (!synthetic) {
    acc.lastCall = lastCallOf(message.message.usage, message.message.model);
  }
  for (const block of message.message.content) {
    if (block.type === "text" && !synthetic) {
      acc.reply += block.text;
    } else if (block.type === "tool_use") {
      captureTerminalCall(acc, block);
    } else if (block.type === "thinking") {
      acc.reasoning += block.thinking;
    } else if (block.type === "redacted_thinking") {
      acc.redactedThinkingBlocks += 1;
    }
  }
}

function captureTerminalCall(acc: TurnAccumulator, block: { readonly id: string; readonly name: string; readonly input: unknown }): void {
  if (acc.ctx.captureTerminalTools !== true) {
    return;
  }
  const call = toTerminalCall(block);
  if (call !== null) {
    acc.terminalToolCalls.push(call);
  }
}

// A word the runtime reports, as the member its closed vocabulary names. A word this SDK release does not name reads as
// `UNRECOGNIZED_SDK_VALUE`, and its raw spelling goes to the warn line so a newer runtime's vocabulary is seen.
function reportedMember<Member extends string>(acc: TurnAccumulator, field: "apiKeySource" | "terminalReason", raw: string, schema: z.ZodType<Member>): Member {
  const member = schema.parse(raw);
  if (member === UNRECOGNIZED_SDK_VALUE && raw !== UNRECOGNIZED_SDK_VALUE) {
    acc.log.warn({ field, reported: scrubbedText(raw, acc.ctx.secrets) }, "agent-sdk: the runtime reported a word this SDK release does not name");
  }
  return member;
}

const SYSTEM_FRAME_KIND = "frame type" satisfies WitnessKind;

function handleSystem(acc: TurnAccumulator, message: Narrow<"system">): void {
  if (!isReadSystemFrame(message)) {
    // A subtype the table names as ignored passes in silence; one it does not name is a newer runtime's, and is witnessed.
    const unmodelled = unmodelledSystemSubtype(message);
    if (unmodelled !== undefined) {
      acc.witness.add(SYSTEM_FRAME_KIND, `system.${unmodelled}`);
    }
    return;
  }
  switch (message.subtype) {
    case "compact_boundary":
      handleCompactBoundary(acc, message);
      return;
    case "api_retry":
      handleApiRetry(acc, message);
      return;
    case "status":
      handleStatus(acc, message);
      return;
    case "thinking_tokens":
      acc.reasoningTokens = message.estimated_tokens;
      return;
    case "model_refusal_fallback":
    case "model_refusal_no_fallback":
      handleRefusal(acc, message);
      return;
    case "init":
      acc.meta.apiKeySource = reportedMember(acc, "apiKeySource", message.apiKeySource, agentSdkApiKeySourceSchema);
      acc.meta.servedModel = scrubbedText(message.model, acc.ctx.secrets);
      acc.runtimeModel = message.model;
      return;
    default:
      assertNever(message, ownText`handleSystem`);
  }
}

function handleRefusal(
  acc: TurnAccumulator,
  message: (Narrow<"system"> & { subtype: "model_refusal_fallback" }) | (Narrow<"system"> & { subtype: "model_refusal_no_fallback" }),
): void {
  const retried = message.subtype === "model_refusal_fallback";
  const category =
    message.api_refusal_category === undefined || message.api_refusal_category === null ? null : scrubbedText(message.api_refusal_category, acc.ctx.secrets);
  const explanation = message.api_refusal_explanation ?? null;
  const fallbackModel = retried ? message.fallback_model : null;
  acc.emit({
    kind: "refusal",
    at: acc.ctx.now(),
    model: scrubbedText(message.original_model, acc.ctx.secrets),
    category,
    explanation: explanation === null ? null : quotedText(explanation, acc.ctx.secrets),
    retried,
    fallbackModel: fallbackModel === null ? null : scrubbedText(fallbackModel, acc.ctx.secrets),
  });
  acc.log.refusal({ category, retried });
}

function handleCompactBoundary(acc: TurnAccumulator, message: Narrow<"system"> & { subtype: "compact_boundary" }): void {
  const meta = message.compact_metadata;
  acc.emit({
    kind: "compaction",
    at: acc.ctx.now(),
    trigger: meta.trigger,
    preTokens: meta.pre_tokens,
    postTokens: meta.post_tokens,
    durationMs: meta.duration_ms,
    preserved: meta.preserved_messages !== undefined || meta.preserved_segment !== undefined,
  });
  acc.log.info({ trigger: meta.trigger, preTokens: meta.pre_tokens, postTokens: meta.post_tokens }, "agent-sdk: context compacted");
}

function handleApiRetry(acc: TurnAccumulator, message: Narrow<"system"> & { subtype: "api_retry" }): void {
  acc.lastRetryError = message.error;
  acc.emit({
    kind: "api_retry",
    at: acc.ctx.now(),
    attempt: message.attempt,
    maxRetries: message.max_retries,
    retryDelayMs: message.retry_delay_ms,
    errorStatus: message.error_status,
  });
  const cls = classifyAssistantError(message.error);
  acc.log.retry({
    attempt: message.attempt,
    maxRetries: message.max_retries,
    errorStatus: message.error_status,
    sdkError: message.error,
    kind: cls.kind,
    authFailure: cls.kind === "auth_failed",
  });
  // Fail-fast: the runtime sometimes retries a non-retryable failure with exponential backoff.
  if (runtimeRetryIsFutile(message.error)) {
    throw new ProviderError({
      ...retryRefused(cls),
      message: ownText`${futileRetryMessage(cls.kind)}`,
      model: acc.ctx.model,
      detail: ownText`${message.error}`,
      ...(acc.errorSessionId !== undefined ? { sessionId: acc.errorSessionId } : {}),
      ...(typeof message.error_status === "number" ? { apiErrorStatus: message.error_status } : {}),
    });
  }
}

function handleStatus(acc: TurnAccumulator, message: Narrow<"system"> & { subtype: "status" }): void {
  acc.emit({ kind: "status", at: acc.ctx.now(), status: message.status ?? "unknown", compactResult: message.compact_result });
  if (message.compact_result === "failed") {
    acc.log.compaction({ compactError: message.compact_error === undefined ? undefined : scrubbedText(message.compact_error, acc.ctx.secrets) });
  }
}

function handleRateLimitEvent(acc: TurnAccumulator, message: Narrow<"rate_limit_event">): void {
  const info = message.rate_limit_info;
  const resetsAtMs = secondsToMs(info.resetsAt);
  const overageResetsAtMs = secondsToMs(info.overageResetsAt);
  const isUsingOverage = info.isUsingOverage;
  const said = (text: string | undefined): ScrubbedText | undefined => (text === undefined ? undefined : scrubbedText(text, acc.ctx.secrets));
  const rateLimitType = said(info.rateLimitType);
  const overageDisabledReason = said(info.overageDisabledReason);
  const errorCode = said(info.errorCode);
  acc.rateLimit = {
    status: info.status,
    rateLimitType,
    resetsAt: resetsAtMs,
    utilization: info.utilization,
    isUsingOverage,
    surpassedThreshold: info.surpassedThreshold,
    overageStatus: info.overageStatus,
    overageResetsAt: overageResetsAtMs,
    overageDisabledReason,
    errorCode,
  };
  acc.emit({
    kind: "rate_limit",
    at: acc.ctx.now(),
    status: info.status,
    rateLimitType,
    resetsAt: resetsAtMs,
    utilization: info.utilization,
    isUsingOverage,
  });
  const banRisk = !(info.status === "allowed" && isUsingOverage !== true);
  acc.log.rateLimit(banRisk, {
    status: info.status,
    rateLimitType,
    resetsAt: resetsAtMs,
    utilization: info.utilization,
    isUsingOverage: isUsingOverage ?? false,
    overageStatus: info.overageStatus,
    overageDisabledReason,
    errorCode,
  });
}

// The runtime's auth error is its own prose about the credential, and the event is spilled to disk with the turn's
// outcome, so it is scrubbed of the credential like every other runtime text this runner keeps.
function handleAuthStatus(acc: TurnAccumulator, message: Narrow<"auth_status">): void {
  const error = message.error === undefined ? undefined : scrubbedText(message.error, acc.ctx.secrets);
  acc.emit({ kind: "auth_status", at: acc.ctx.now(), isAuthenticating: message.isAuthenticating, error });
  acc.log.warn({ isAuthenticating: message.isAuthenticating, authError: error }, "agent-sdk: auth status change");
}

// Tokens come from the result's `usage`, never from `modelUsage`: a resumed session's `modelUsage` continues
// from the totals its transcript saved, so on every turn after the first it reports the whole session. `usage` covers only this turn's main loop, which is every call a tool-less orb turn makes.
// `input_tokens` is the UNCACHED part only; the normalized `tokensIn` is the whole prompt, as on every wire.
// A crash or startup-error result can carry an empty `usage`, so it is read through a Partial view: an absent
// billed count stays null, an absent cache count is 0.
function accumulateTurnTokens(acc: TurnAccumulator, usage: Partial<Narrow<"result">["usage"]>): void {
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  acc.usageAcc.tokensIn = usage.input_tokens === undefined ? null : usage.input_tokens + cacheRead + cacheWrite;
  acc.usageAcc.tokensOut = usage.output_tokens ?? null;
  acc.usageAcc.cacheReadTokens = cacheRead;
  acc.usageAcc.cacheWriteTokens = cacheWrite;
}

function accumulateUsage(acc: TurnAccumulator, message: Narrow<"result">): void {
  accumulateTurnTokens(acc, message.usage);
  acc.resultUsage = message.usage;
  // The fill is the last call's own usage: `modelUsage` sums the session on a resumed turn, so only its window is read.
  const window = acc.lastCall === null ? undefined : message.modelUsage[acc.lastCall.model]?.contextWindow;
  acc.contextFill = acc.lastCall === null || window === undefined || window <= 0 ? null : { used: acc.lastCall.tokens, window };
  for (const modelUsage of Object.values(message.modelUsage)) {
    acc.usageAcc.costUsd = (acc.usageAcc.costUsd ?? 0) + modelUsage.costUSD;
    acc.meta.webSearchRequests += modelUsage.webSearchRequests;
    acc.usageAcc.contextWindow = acc.ctx.resolvedContextWindow ?? Math.max(acc.usageAcc.contextWindow ?? 0, modelUsage.contextWindow);
    acc.usageAcc.maxOutputTokens = acc.ctx.resolvedMaxOutputTokens ?? Math.max(acc.usageAcc.maxOutputTokens ?? 0, modelUsage.maxOutputTokens);
  }
  // `costUSD` and `webSearchRequests` have no per-turn field: on a resumed turn they continue from the totals the
  // transcript saved, so this turn's own spend is the difference. An unreadable saved total leaves it unrecorded.
  const saved = acc.ctx.savedTotals;
  if (saved === null) {
    acc.usageAcc.costUsd = null;
  } else {
    acc.usageAcc.costUsd = acc.usageAcc.costUsd === null ? null : acc.usageAcc.costUsd - saved.costUsd;
    acc.meta.webSearchRequests -= saved.webSearchRequests;
  }
  // The SDK types `usage.cache_creation` as required, but it's absent when no prompt-cache write occurred —
  // read through a Partial view so the absence is a typed fact, not a dead guard.
  const usage: Partial<Narrow<"result">["usage"]> = message.usage;
  const cacheCreation = usage.cache_creation;
  if (cacheCreation !== undefined) {
    acc.meta.cacheCreation5mTokens = cacheCreation.ephemeral_5m_input_tokens;
    acc.meta.cacheCreation1hTokens = cacheCreation.ephemeral_1h_input_tokens;
  }
}

// A downgrade is a model THIS turn billed other than the one the runtime ran the request as. `modelUsage` continues a
// resumed session's saved totals, so a model counts only when its counters grew past them; with the saved totals
// unreadable the turn's own billing is unknowable and nothing is claimed. The init frame names the id the runtime
// resolved the request to: the connection's own id stays an alias when the model catalog was cold at resolve time.
function detectModelDowngrade(acc: TurnAccumulator, message: Narrow<"result">): void {
  const billed = billedThisTurn(message.modelUsage, acc.ctx.savedTotals);
  if (billed === null) {
    return;
  }
  const canonicalize = (m: string): string => m.replace(ANTHROPIC_PREFIX_RE, "");
  const requestedCanon = canonicalize(acc.runtimeModel ?? acc.ctx.model);
  const unexpected = billed.filter((m) => canonicalize(m) !== requestedCanon);
  if (unexpected.length > 0) {
    const shown = billed.map((model) => scrubbedText(model, acc.ctx.secrets));
    acc.meta.servedModel = shown.length === 1 ? (shown[0] ?? null) : null;
    acc.log.drift({ requested: acc.ctx.model, billed: shown });
    acc.emit({ kind: "model_downgrade", at: acc.ctx.now(), requested: acc.ctx.model, billed: shown });
  }
}

// A saved entry without token counts is compared by cost alone, so an unchanged notional cost reads as not billed:
// a missed downgrade, never a false one.
function billedThisTurn(modelUsage: Narrow<"result">["modelUsage"], saved: AgentSdkSessionTotals | null): string[] | null {
  if (saved === null) {
    return null;
  }
  return Object.entries(modelUsage)
    .filter(([model, usage]) => {
      const before = saved.models[model];
      return (
        before === undefined ||
        usage.costUSD > before.costUsd ||
        (before.inputTokens !== undefined && usage.inputTokens > before.inputTokens) ||
        (before.outputTokens !== undefined && usage.outputTokens > before.outputTokens)
      );
    })
    .map(([model]) => model);
}

// Firewall tripwire: with the tool-less config, permission_denials must be empty (a terminal tool's denial is
// the MECHANISM, not a leak, and is exempted).
function checkPermissionDenials(acc: TurnAccumulator, message: Narrow<"result">): void {
  // Typed required by the SDK, absent on the wire for a tool-less turn — same Partial view as `usage`.
  const result: Partial<Pick<Narrow<"result">, "permission_denials">> = message;
  const denials = result.permission_denials;
  if (denials === undefined || denials.length === 0) {
    return;
  }
  const toolNames = denials.map((d) => d.tool_name).filter((name) => !isTerminalToolCall(name));
  if (toolNames.length === 0) {
    return;
  }
  const shown = toolNames.map((name) => scrubbedText(name, acc.ctx.secrets));
  acc.emit({ kind: "permission_leak", at: acc.ctx.now(), toolNames: shown });
  acc.log.leak({ model: acc.ctx.model, toolNames: shown });
}

function handleResult(acc: TurnAccumulator, message: Narrow<"result">): void {
  acc.markTerminalFrame();
  acc.numTurns = message.num_turns;
  acc.terminalReason =
    message.terminal_reason === undefined ? null : reportedMember(acc, "terminalReason", message.terminal_reason, agentSdkTerminalReasonSchema);
  acc.stopReason = message.stop_reason ?? acc.stopReason;
  accumulateUsage(acc, message);
  detectModelDowngrade(acc, message);
  checkPermissionDenials(acc, message);
  if (message.subtype === "success") {
    acc.structuredOutput = message.structured_output;
    acc.ttftMs = message.ttft_ms ?? null;
    acc.durationApiMs = message.duration_api_ms;
    acc.apiErrorStatus = message.api_error_status ?? null;
    acc.meta.warmSpareClaimed = message.warm_spare_claimed ?? null;
    if (!message.is_error) {
      return;
    }
    if (acc.assistantError === OUTPUT_CAP_ERROR) {
      // The reply reached the cap and the runtime gave up continuing it: keep what it wrote, truncated. A cap spent
      // inside thinking wrote no text, and that is a length reply too.
      acc.outputCapReached = true;
      acc.stopReason = OUTPUT_CAP_STOP_REASON;
      return;
    }
  }
  throw buildResultError(acc, message);
}

// Classify a failed turn, most specific evidence first. A `success` result flagged `is_error` is the runtime's
// synthetic API-error turn (a model its CLI version cannot serve, a model that does not exist): the assistant
// frame before it names the SDK error code, and the result carries the upstream HTTP status. `unknown` is the
// code the runtime stamps when it has no better word, so the status outranks it. A terminal reason that names a cause
// those flatten (a ban-risk block, a prompt over the window) outranks them all.
function classifyResult(
  acc: TurnAccumulator,
  message: Narrow<"result">,
): { readonly classified: ReturnType<typeof classifyAssistantError>; readonly detail: ScrubbedText } {
  if (message.terminal_reason !== undefined && namesFlattenedCause(message.terminal_reason)) {
    return { classified: classifyTerminalReason(message.terminal_reason), detail: ownText`${message.terminal_reason}` };
  }
  const rateLimited = acc.rateLimit?.status === "rejected" || acc.lastRetryError === "rate_limit";
  const specific: SDKAssistantMessageError | undefined = rateLimited ? "rate_limit" : (acc.assistantError ?? acc.lastRetryError);
  if (specific !== undefined && specific !== "unknown") {
    return { classified: classifyAssistantError(specific), detail: ownText`${specific}` };
  }
  const status = message.subtype === "success" ? message.api_error_status : undefined;
  if (typeof status === "number") {
    // The SDK result reports the status alone; no upstream body reaches it.
    return { classified: classifyHttpStatus(status), detail: ownText`http_${status}` };
  }
  if (message.terminal_reason !== undefined) {
    return { classified: classifyTerminalReason(message.terminal_reason), detail: ownText`${message.terminal_reason}` };
  }
  if (message.subtype === "success") {
    return { classified: { kind: "server", retryable: true }, detail: ownText`is_error` };
  }
  return { classified: classifyResultSubtype(message.subtype), detail: ownText`${message.subtype}` };
}

// The runtime's own words for the failure: the error result's `errors`, or the flagged success's `result`
// text. `invalid` carries its message to the user, so this explains a rejected model — and, being upstream
// prose, it is scrubbed of this spawn's credential literals and then sanitized, in that order
// (`packages/server/src/transport/trpc/error-mapping.ts`). The same message reaches the auth_failed
// revoke audit row.
function failureText(message: Narrow<"result">, secrets: ProviderScrubSet): ScrubbedText {
  const parts = message.subtype === "success" ? [message.result] : message.errors;
  return scrubbedText(parts.filter((part) => part.length > 0).join("; "), secrets);
}

function buildResultError(acc: TurnAccumulator, message: Narrow<"result">): ProviderError {
  const { classified, detail } = classifyResult(acc, message);
  const status = message.subtype === "success" ? message.api_error_status : undefined;
  // The label is operator vocabulary: it rides the `provider.error` log line, never the user's message.
  const label = scrubbedText(turnFailedLabel(message.subtype === "success" ? detail : message.subtype), acc.ctx.secrets);
  acc.failureLabel = label;
  const text = failureText(message, acc.ctx.secrets);
  return new ProviderError({
    ...classified,
    message: text.length > 0 ? text : label,
    model: acc.ctx.model,
    detail,
    ...(acc.errorSessionId !== undefined ? { sessionId: acc.errorSessionId } : {}),
    ...(message.terminal_reason !== undefined ? { terminalReason: message.terminal_reason } : {}),
    ...(typeof status === "number" ? { apiErrorStatus: status } : {}),
    ...(acc.requestId !== undefined ? { requestId: acc.requestId } : {}),
    ...(classified.kind === "rate_limit" && acc.rateLimit?.resetsAt !== undefined ? { resetsAt: acc.rateLimit.resetsAt } : {}),
  });
}

function handleStreamEvent(acc: TurnAccumulator, message: Narrow<"stream_event">): void {
  const raw = message.event;
  // The assistant frames carry no stop reason while streaming; a leg's own stop arrives on its `message_delta`.
  if (raw.type === "message_delta" && raw.delta.stop_reason === OUTPUT_CAP_STOP_REASON) {
    acc.outputCapReached = true;
    return;
  }
  if (raw.type !== "content_block_delta") {
    return;
  }
  const delta = raw.delta;
  const { onDelta } = acc.ctx;
  if (onDelta === undefined) {
    return;
  }
  if (delta.type === "text_delta") {
    onDelta({ kind: "text", text: delta.text });
    return;
  }
  if (delta.type === "thinking_delta") {
    // Stream-time only — handleAssistant is the canonical accumulation source.
    onDelta({ kind: "reasoning", text: delta.thinking });
  }
}
