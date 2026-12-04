// Native Google uses the shared funnel, prompt, stream reducer and pre-commit retry boundary.

import type { JSONObject } from "@ai-sdk/provider";
import type { ResolvedWarning } from "@orb/contracts/inference";
import { acceptsAssistantPrefill } from "@orb/contracts/inference";
import type { ChatResult, GoogleBackendDeps, GoogleChatRequest, RateLimitSnapshot } from "#contract";
import { generationOf, ProviderError, prefillSeedDrop } from "#contract";
import type { WitnessLog } from "#src/contract/http.ts";
import { structuredChatResult } from "#src/plan/reply.ts";
import { resolveChat } from "#src/plan/request.ts";
import { requireStructuredPlan } from "#src/plan/structured.ts";
import { providerErrorFromHttp, withSchemaRejection } from "../http/error-classify.ts";
import { observeChatResult } from "../http/generation-observation.ts";
import { turnAbortSignal } from "../http/idle-timeout.ts";
import { createLiveEvents } from "../http/live-events.ts";
import { providerLogger } from "../http/provider-log.ts";
import { rateLimitFromHeaders } from "../http/rate-limit-headers.ts";
import { runWithPreCommitRetry } from "../http/retry.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { emitTurnSpanEvents } from "../http/turn-span.ts";
import { plannedOptions } from "../v4/options.ts";
import { buildWirePlan } from "../v4/prompt.ts";
import { emitTurnReceipts, measuredCostOf, sdkWarnings, toChatResult } from "../v4/result.ts";
import { drainStream, filteredFinish } from "../v4/stream.ts";
import { effortWordOf } from "../wire/applied-effort.ts";
import { CHAT_REQUEST_WITNESS, requestFieldWarnings } from "../wire/chat-request-witness.ts";
import { foldWitnesses, hasAnswer, witnessBook } from "../wire/unmodelled-witness.ts";
import { witnessUnmodelledGoogleParts } from "./frames.ts";
import { GOOGLE_KEY, googleModelId, googleProviderFor } from "./model.ts";
import { googleOptions, googleToolAsk } from "./options.ts";
import { googleRefusalOf } from "./refusal.ts";
import { googleServedModelOf, googleTokenDetailsOf, googleTokenUsageOf } from "./usage.ts";

function isJsonObject(value: unknown): value is JSONObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function runGoogleChat(req: GoogleChatRequest, deps: GoogleBackendDeps, logged: WitnessLog): Promise<ChatResult> {
  const { connection } = req;
  const label = `${connection.providerId} chat (${connection.model})`;
  const generation = generationOf(connection, label);
  const knobs = resolveChat(req.params, generation, { posture: req.posture, wire: connection.wire });
  const warnings: ResolvedWarning[] = [
    ...knobs.warnings,
    ...(req.prefillReasoning === undefined ? [] : [prefillSeedDrop("the google wire", connection.model)]),
    ...requestFieldWarnings(req, CHAT_REQUEST_WITNESS["google-generative-ai"]["google-generative-ai"]),
  ];
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  const startedAt = deps.now();
  let firstDeltaAt: number | undefined;
  const nativeIdentity: { servedModel: string | null } = { servedModel: null };
  const response: { rateLimit: RateLimitSnapshot | null } = { rateLimit: null };
  // A pre-commit retry redials, so each attempt reads into its own book and the last one is the turn's.
  const attempt = { book: witnessBook() };
  const plan = buildWirePlan({ systemPrompt: req.systemPrompt, history: req.history, includeAssistantMedia: true });
  if (plan.endsOnAssistant && !acceptsAssistantPrefill(generation)) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: assistant prefill is unsupported` });
  }
  const structured = requireStructuredPlan(
    connection,
    { formats: req.responseFormat === undefined ? undefined : [req.responseFormat], ...googleToolAsk(req, generation, warnings) },
    label,
  );
  warnings.push(...structured.downgrades);
  const options = { ...googleOptions(req, knobs, generation, warnings), ...plannedOptions(structured) };
  const secrets = resolvedScrubSet(connection);
  const classify = (err: unknown): ProviderError =>
    err instanceof ProviderError
      ? err
      : withSchemaRejection(providerErrorFromHttp(err, label, secrets, deps.now), err, { log, model: connection.model, mode: structured.mode, secrets });
  const live = createLiveEvents(req.onEvent, deps.now);
  const drain = await runWithPreCommitRetry(
    async (markCommitted) => {
      const idle = turnAbortSignal(req.signal, connection.features.requestTimeoutMs, deps.scheduleTimeout);
      const commit = (): void => {
        firstDeltaAt ??= deps.now();
        markCommitted();
      };
      const onDelta = req.onDelta;
      attempt.book = witnessBook();
      const { book } = attempt;
      try {
        const model = googleProviderFor({ connection, deps, label, api: req.api, chatId: req.chatId, buddyStep: req.buddyStep, turnId: knobs.turnId }).chat(
          googleModelId(connection.model),
        );
        const result = await model.doStream({ ...options, includeRawChunks: true, prompt: plan.prompt, abortSignal: idle.signal });
        response.rateLimit = rateLimitFromHeaders(result.response?.headers, deps.now());
        live.onResponse();
        return await drainStream(result.stream, {
          label,
          onRaw: (raw) => {
            witnessUnmodelledGoogleParts(raw, book);
            nativeIdentity.servedModel = googleServedModelOf(raw) ?? nativeIdentity.servedModel;
          },
          onPart: idle.reset,
          onText: (text) => {
            commit();
            onDelta?.({ kind: "text", text });
          },
          onReasoning: (text) => {
            commit();
            onDelta?.({ kind: "reasoning", text });
          },
          onImage: commit,
        });
      } finally {
        idle.dispose();
      }
    },
    classify,
    {
      signal: req.signal,
      now: deps.now,
      scheduleTimeout: deps.scheduleTimeout,
      random: deps.random,
      onRetry: live.onRetry,
      ...(deps.addSpanEvent === undefined ? {} : { addSpanEvent: deps.addSpanEvent }),
    },
  ).catch((err: unknown): never => {
    throw classify(err);
  });
  warnings.push(...sdkWarnings(drain.warnings));
  const thinking = options.providerOptions?.[GOOGLE_KEY]?.["thinkingConfig"];
  let appliedEffort: ChatResult["appliedEffort"] = null;
  if (isJsonObject(thinking)) {
    appliedEffort = thinking["thinkingBudget"] === 0 ? "none" : effortWordOf(thinking["thinkingLevel"]);
  }
  const refusal = googleRefusalOf(drain, connection.model, deps.now());
  foldWitnesses({
    report: attempt.book.report(),
    answered: refusal !== null || hasAnswer(drain),
    label,
    route: `${connection.providerId} ${req.api}`,
    warnings,
    log,
    logged,
  });
  const folded = toChatResult(refusal === null ? drain : filteredFinish(drain), {
    model: connection.model,
    providerId: connection.providerId,
    providerMetadataKey: GOOGLE_KEY,
    generation,
    maxOutputTokens: knobs.maxOutputTokens,
    startedAt,
    firstDeltaAt,
    now: deps.now(),
    measuredCost: measuredCostOf(drain.providerMetadata, drain.usage?.raw),
    pricing: connection.features.pricing,
    generationId: drain.responseId ?? null,
    appliedEffort,
    rateLimit: response.rateLimit,
    warnings,
    tokenUsage: googleTokenUsageOf(drain.usage?.raw),
    servedModel: nativeIdentity.servedModel,
    tokenDetails: googleTokenDetailsOf(drain.usage?.raw),
  });
  await observeChatResult(req, folded);
  const turn: ChatResult = structuredChatResult(refusal === null ? folded : { ...folded, events: [...folded.events, refusal] }, structured);
  emitTurnReceipts({
    log,
    knobs,
    generation,
    api: req.api,
    providerId: connection.providerId,
    requestedModel: connection.model,
    requestedParams: { ...req.params },
    usage: turn.usage,
    warnings,
  });
  emitTurnSpanEvents({
    addSpanEvent: deps.addSpanEvent,
    turnId: knobs.turnId,
    model: connection.model,
    startedAt,
    firstDeltaAt,
    turn,
    cache: { breakpointsPlaced: 0, readTokens: turn.usage.cacheReadTokens, writeTokens: turn.usage.cacheWriteTokens },
  });
  return live.settle(turn);
}
