// ONE chat turn on the openai-compat wire's `/responses` protocol (`CHAT_APIS` member "responses";
// `apis.ts` records the revival ruling). The transport is `@ai-sdk/openai`'s `.responses()` model — the
// SDK folds the Responses SSE events into the SAME V4 stream parts every other wire emits, so the shared
// prompt builder, drain, and result mapper ride here unchanged. What differs is spelled here: stateless
// sends (`store: false` — replay works without item ids: reasoning items replay
// with id, without id, and omitted alike), effort as `reasoning.effort`, and the structured plan's strict
// flag made explicit (`strictJsonSchema` defaults TRUE SDK-side, and strict grammar rejects optional
// properties, so a plan that did not ask for strict must not get it).
//
// Deliberately absent vs `chat.ts`: the openrouter transports (no OR row serves `/responses` today), the
// explicit cache-marker placement and beta route (implicit prompt caching needs no markers —
// `cached_tokens` rides the terminal usage), assistant prefill and the template kwargs (no local server
// serves this route), and the unmodelled sampler knobs — the Responses body models no `top_k`/`min_p`/
// `logit_bias` arm, so each rides a loud `sampling_knob_dropped`.

import type { LanguageModelV4CallOptions, SharedV4ProviderOptions } from "@ai-sdk/provider";
import type { ResolvedWarning, ResponseCache } from "@orb/contracts/inference";
import { BODY_SAMPLER_KNOBS, DEFAULT_ATTACHMENT_QUALITY } from "@orb/contracts/inference";
import type { ChatResult, RateLimitSnapshot, ResolvedChatKnobs, ResolvedSampling, ResponsesChatRequest } from "#contract";
import { generationOf, ProviderError, prefillSeedDrop } from "#contract";
import type { ModelCall, OpenAiCompatChatDeps } from "#src/contract/openai-backend.ts";
import type { StructuredPlan } from "#src/contract/structured.ts";
import type { StreamDrain } from "#src/contract/v4.ts";
import { resolveCachePolicy } from "#src/plan/cache.ts";
import { structuredChatResult } from "#src/plan/reply.ts";
import { resolveChat, templateThinkingFor } from "#src/plan/request.ts";
import { requireStructuredPlan } from "#src/plan/structured.ts";
import { forbiddenAsRefusal, providerErrorFromHttp, refusalWords, withSchemaRejection } from "../http/error-classify.ts";
import { observeChatResult } from "../http/generation-observation.ts";
import { turnAbortSignal } from "../http/idle-timeout.ts";
import { createLiveEvents } from "../http/live-events.ts";
import { providerLogger } from "../http/provider-log.ts";
import { rateLimitCanaryEvent, rateLimitFromHeaders } from "../http/rate-limit-headers.ts";
import type { ImplicitPromptCacheFields } from "../http/response-cache.ts";
import { cachePolicyContextOf, implicitPromptCacheFields, responseCacheOf, responseReplaySupportedFor } from "../http/response-cache.ts";
import { runWithPreCommitRetry } from "../http/retry.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { emitTurnSpanEvents } from "../http/turn-span.ts";
import { plannedOptions, standardSampling } from "../v4/options.ts";
import { buildWirePlan, withImagePartOptions, withPartBreakpoints } from "../v4/prompt.ts";
import { emitTurnReceipts, measuredCostOf, sdkWarnings, toChatResult } from "../v4/result.ts";
import { drainStream } from "../v4/stream.ts";
import { effortWordOf } from "../wire/applied-effort.ts";
import { explicitCachePlan, placeExplicitCacheMarkers } from "../wire/cache-control.ts";
import { CHAT_REQUEST_WITNESS, requestFieldWarnings } from "../wire/chat-request-witness.ts";
import { responsesModelFor } from "./model.ts";
import type { RawTap } from "./raw-tap.ts";
import { foldTap, responsesTap } from "./raw-tap.ts";
import { compatibleReasoning } from "./reasoning.ts";
import { v4Sampling } from "./sampling.ts";
import { resolveWordBias } from "./tokens.ts";

/** The SDK names this provider `openai` with no overridable `name` (`openai.responses`), so both the
 *  `providerOptions` bag and the vendor metadata it returns are filed under this key. */
const OPENAI_KEY = "openai";

/** What the Responses option builder reads: the resolved knobs, the word-biased sampling, the structured plan,
 *  and rule 5b's template-thinking state (a folded turn's mount is off on a row whose switch IS the effort
 *  word — a model that thinks answers the mount call-only and the beat loses its prose). */
interface ResponsesTurn {
  readonly knobs: ResolvedChatKnobs;
  readonly sampling: ResolvedSampling;
  readonly structured: StructuredPlan;
  readonly templateThinking: boolean | undefined;
}

/** The turn's V4 call options, built ONCE (no mandatory-reasoning replay on this route, so every attempt
 *  sends the same body): modeled samplers, the effort word, the plan's tools/format, and the Responses
 *  knobs the SDK only reads through `providerOptions.openai` — `systemMessageMode: "system"` is
 *  load-bearing (an off-catalog model resolves it to `undefined`, which makes the SDK's converter THROW
 *  on any system row), `store: false` keeps the send stateless, and `strictJsonSchema` carries the PLAN's
 *  strictness because the SDK default (`true`) would hand every schema to the grammar compiler the plan
 *  declined. */
function responsesOptions(
  req: ResponsesChatRequest,
  turn: ResponsesTurn,
  promptCache: ImplicitPromptCacheFields,
  warnings: ResolvedWarning[],
): Omit<LanguageModelV4CallOptions, "prompt" | "abortSignal"> {
  const { connection } = req;
  const { knobs, sampling, structured } = turn;
  const { word: effort, body: budget } = compatibleReasoning(connection.features, knobs.reasoning, turn.templateThinking, warnings);
  // The row's thinking-budget field has no Responses body arm.
  for (const field of Object.keys(budget)) {
    warnings.push({
      code: "sampling_knob_dropped",
      knob: "thinkingBudgetTokens",
      message: `thinkingBudgetTokens ignored: the /responses route has no ${field} field`,
    });
  }
  // The Responses body the SDK builds carries exactly two samplers (in `@ai-sdk/openai` 4.0.99's
  // responses `prepareRequest`: `temperature`, `top_p`, plus `max_output_tokens`); `stopSequences`,
  // `seed` and the penalties ride the V4 options and the SDK itself warns each off the body, which lands on
  // the sampling receipt through `sdkWarnings`. Every knob the chat wire spells in its body (`topK` among
  // them) and the stage order have no home at all here, so each drops under its own name.
  for (const knob of BODY_SAMPLER_KNOBS) {
    if (sampling[knob] !== undefined) {
      warnings.push({ code: "sampling_knob_dropped", knob, message: `${knob} ignored: the /responses route carries no such sampler field` });
    }
  }
  if (sampling.samplerOrder !== undefined) {
    warnings.push({ code: "sampling_knob_dropped", knob: "samplerOrder", message: "samplerOrder ignored: the /responses route carries no sampler order" });
  }
  const strict = structured.responseFormat?.vehicle === "response-format" ? structured.responseFormat.strict : undefined;
  const providerOptions: SharedV4ProviderOptions = {
    [OPENAI_KEY]: {
      systemMessageMode: "system",
      store: false,
      ...(strict !== undefined ? { strictJsonSchema: strict } : {}),
      ...(knobs.verbosity !== undefined ? { textVerbosity: knobs.verbosity } : {}),
      // The prompt-cache controls, on the same gates the chat body applies (`implicitPromptCacheFields`): the
      // SDK spells these three as `prompt_cache_key`/`prompt_cache_options`/`prompt_cache_retention`, written
      // from `promptCacheKey`/`promptCacheOptions`/`promptCacheRetention` (`@ai-sdk/openai@4.0.99`).
      ...(promptCache.key === null ? {} : { promptCacheKey: promptCache.key }),
      ...(promptCache.breakpoint === null ? {} : { promptCacheOptions: promptCache.breakpoint }),
      ...(promptCache.retention === null ? {} : { promptCacheRetention: promptCache.retention }),
    },
  };
  return {
    ...standardSampling(v4Sampling(sampling), knobs.maxOutputTokens),
    ...(effort !== undefined ? { reasoning: effort } : {}),
    ...plannedOptions(structured),
    providerOptions,
  };
}

/** The Responses spelling of an app-placed breakpoint (https://developers.openai.com/api/docs/guides/prompt-caching). */
const EXPLICIT_BREAKPOINT = { mode: "explicit" } as const;

/** Runs one `/responses` turn (the api-narrowed arm this file serves). */
export async function runOpenAiCompatResponsesTurn(req: ResponsesChatRequest, deps: OpenAiCompatChatDeps): Promise<ChatResult> {
  const { connection } = req;
  const label = `${connection.providerId} responses (${connection.model})`;
  const generation = generationOf(connection, label);
  const knobs = resolveChat(req.params, generation, { posture: req.posture, wire: connection.wire });
  const warnings: ResolvedWarning[] = [...knobs.warnings, ...requestFieldWarnings(req, CHAT_REQUEST_WITNESS["openai-compat"].responses)];
  // The same policy resolve the chat runner performs (`chat.ts`), so implicit caching is gated identically on
  // both protocols of this wire. An OpenRouter-dialect row takes OpenRouter's response replay here as on chat.
  const policy = resolveCachePolicy({
    context: cachePolicyContextOf(connection, responseReplaySupportedFor(connection)),
    generation,
    preset: req.params.responseCache,
    request: req.responseCache,
    requestedDepth: req.cacheBreakpointDepth,
    requestedRoleHandling: req.params.advanced?.roleHandling,
  });
  warnings.push(...policy.warnings);
  const promptCache = implicitPromptCacheFields(policy.plan, generation, req.chatId);
  if (req.prefillReasoning !== undefined) {
    // This route models no forced continuation (a trailing assistant input item reads continue-LIKE but may
    // restart — `docs/law/deepseek-api-surface.md`), so an authored chain of thought has no row to ride.
    warnings.push(prefillSeedDrop("the /responses protocol", connection.model));
  }
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  const startedAt = deps.now();
  let firstDeltaAt: number | undefined;
  const attempt: { rateLimit: RateLimitSnapshot | null; tap: RawTap | undefined; responseCache: ResponseCache | undefined } = {
    rateLimit: null,
    tap: undefined,
    responseCache: undefined,
  };
  const secrets = resolvedScrubSet(connection);
  const plan = buildWirePlan({ systemPrompt: req.systemPrompt, history: req.history });
  // The same detail gate as the chat body (`chat.ts`): a model the curated row says honours `detail` gets it on each
  // image, through the SDK's part option (`@ai-sdk/openai@4.0.99` Responses converter, `input_image.detail`).
  const detailed =
    generation.image?.detail === true
      ? withImagePartOptions(plan.prompt, OPENAI_KEY, { imageDetail: req.attachmentQuality?.imageDetail ?? DEFAULT_ATTACHMENT_QUALITY.imageDetail })
      : plan.prompt;
  // The shared placer the chat body uses picks the rows; the Responses converter spells each as an explicit
  // `prompt_cache_breakpoint` on that row's last content block. An explicit-mode request with none caches nothing.
  const placed = placeExplicitCacheMarkers({
    plan: explicitCachePlan(policy.plan),
    rows: plan.rows,
    staticSystem: req.systemPrompt.static.trim(),
    generation,
    log,
  });
  const prompt = withPartBreakpoints(detailed, OPENAI_KEY, new Set(placed.patches.keys()), { promptCacheBreakpoint: EXPLICIT_BREAKPOINT });
  const breakpointsPlaced = placed.systemBlocks + placed.historyDepths.length;
  if (plan.toolResultErrorDropped) {
    warnings.push({ code: "tool_result_error_dropped", message: "tool-result isError ignored: the OpenAI-shaped chat wire has no tool-result error field" });
  }
  const structured = requireStructuredPlan(
    connection,
    {
      formats: req.responseFormat === undefined ? undefined : [req.responseFormat],
      tools: req.tools,
      toolChoice: req.toolChoice,
      reasoningOff: knobs.reasoning.offChosen === true,
    },
    label,
  );
  warnings.push(...structured.downgrades);
  const forbiddenIsNotCredentialVerdict = connection.features.forbiddenIsNotCredentialVerdict === true;
  const classify = (err: unknown): ProviderError => {
    // Same rule as the chat-completions runner: an error the stream drain already typed (a frame's status)
    // meets the same 403 rule as one from before the stream.
    if (err instanceof ProviderError) {
      return forbiddenAsRefusal({ error: err, classified: err, label, secrets, forbiddenIsNotCredentialVerdict });
    }
    const classified = withSchemaRejection(providerErrorFromHttp(err, label, secrets, deps.now), err, {
      log,
      model: connection.model,
      mode: structured.mode,
      secrets,
    });
    return forbiddenAsRefusal({ error: err, classified, label, secrets, forbiddenIsNotCredentialVerdict });
  };

  const sampling = await resolveWordBias({ sampling: knobs.sampling, connection, lexicon: deps.tokens, warnings, signal: req.signal });
  const turnKnobs: ResponsesTurn = {
    knobs,
    sampling,
    structured,
    templateThinking: templateThinkingFor(req.params, generation, req.terminalToolsAttached === true, req.posture),
  };
  const baseOptions = responsesOptions(req, turnKnobs, promptCache, warnings);
  const onDelta = req.onDelta;
  const call: ModelCall = {
    connection,
    deps: deps.transport,
    label,
    api: req.api,
    plan,
    prefillAllowed: false,
    templateThinking: undefined,
    templatePreserveReasoning: undefined,
    foldSameRole: false,
    replyImages: knobs.replyImages,
    warnings,
    cachePolicy: policy.plan,
    ...(req.chatId !== undefined ? { chatId: req.chatId } : {}),
    ...(req.buddyStep !== undefined ? { buddyStep: req.buddyStep } : {}),
  };

  // The idle window is PER ATTEMPT (a pre-commit retry redials): the same discipline as `chat.ts`.
  const live = createLiveEvents(req.onEvent, deps.now);
  const streamOnce = async (markCommitted: () => void): Promise<StreamDrain> => {
    const idle = turnAbortSignal(req.signal, connection.features.requestTimeoutMs, deps.scheduleTimeout);
    const model = responsesModelFor(call, effortWordOf(baseOptions.reasoning) ?? undefined);
    // Per attempt: a redial must not inherit the first attempt's words.
    const tap = responsesTap();
    attempt.tap = tap;
    let first = true;
    const commit = (): void => {
      if (first) {
        first = false;
        firstDeltaAt = deps.now();
      }
      markCommitted();
    };
    try {
      const { stream, response } = await model.doStream({ ...baseOptions, includeRawChunks: true, prompt, abortSignal: idle.signal });
      attempt.rateLimit = rateLimitFromHeaders(response?.headers, deps.now());
      attempt.responseCache = connection.dialect === "openrouter" ? responseCacheOf(response?.headers, secrets) : undefined;
      live.onResponse();
      return await drainStream(stream, {
        label,
        // The SDK hands a chunk's `error` object as the part's payload; it carries `message` like a refusal body.
        errorWords: (payload) => refusalWords({ error: payload }, secrets),
        onRaw: tap.onRaw,
        onPart: idle.reset,
        onText: (text): void => {
          commit();
          onDelta?.({ kind: "text", text });
        },
        onReasoning: (text): void => {
          commit();
          onDelta?.({ kind: "reasoning", text });
        },
      });
    } finally {
      idle.dispose();
    }
  };

  // The typed-failure boundary, same ruling as `chat.ts`: the raw error feeds the retry policy, the
  // consumer only ever sees `ProviderError`.
  const drained = await runWithPreCommitRetry(streamOnce, classify, {
    scheduleTimeout: deps.scheduleTimeout,
    signal: req.signal,
    now: deps.now,
    random: deps.random,
    onRetry: live.onRetry,
    ...(deps.addSpanEvent !== undefined ? { addSpanEvent: deps.addSpanEvent } : {}),
  }).catch((err: unknown): never => {
    throw classify(err);
  });
  const finishedAt = deps.now();
  // The vendor's refusal rides frames the SDK's chunk union drops, and an output item type no table names is witnessed here.
  const { drain, events: refusals } = foldTap({
    tap: attempt.tap,
    drained,
    model: connection.model,
    at: finishedAt,
    label,
    route: `${connection.providerId} ${req.api}`,
    warnings,
    log,
    logged: deps.loggedWitnesses,
  });
  warnings.push(...sdkWarnings(drain.warnings));
  const folded = toChatResult(drain, {
    model: connection.model,
    providerId: connection.providerId,
    providerMetadataKey: OPENAI_KEY,
    generation,
    maxOutputTokens: knobs.maxOutputTokens,
    startedAt,
    firstDeltaAt,
    now: finishedAt,
    measuredCost: measuredCostOf(drain.providerMetadata, drain.usage?.raw),
    responseCache: attempt.responseCache,
    pricing: connection.features.pricing,
    // The Responses envelope's own id (`resp_…`/vendor form) — opaque provenance on the row, same as `gen-…`.
    generationId: drain.responseId ?? null,
    // What the built options carried — what was asked, read off the body that went out, never recomputed.
    appliedEffort: effortWordOf(baseOptions.reasoning),
    rateLimit: attempt.rateLimit,
    warnings,
  });
  const canary = rateLimitCanaryEvent(attempt.rateLimit, finishedAt);
  await observeChatResult(req, folded);
  const extra = [...refusals, ...(canary === null ? [] : [canary])];
  const turn: ChatResult = structuredChatResult(extra.length === 0 ? folded : { ...folded, events: [...folded.events, ...extra] }, structured);
  if (attempt.rateLimit !== null) {
    log.emit(attempt.rateLimit.status === "allowed" ? "debug" : "warn", "provider.rate_limit", { turnId: knobs.turnId, ...attempt.rateLimit });
  }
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
    ...(knobs.verbosity !== undefined ? { sentVerbosity: knobs.verbosity } : {}),
    cache: { breakpointsPlaced, breakpointOffsets: placed.historyDepths },
  });
  emitTurnSpanEvents({
    addSpanEvent: deps.addSpanEvent,
    turnId: knobs.turnId,
    model: connection.model,
    startedAt,
    firstDeltaAt,
    turn,
    cache: { breakpointsPlaced, readTokens: turn.usage.cacheReadTokens, writeTokens: turn.usage.cacheWriteTokens },
  });
  return live.settle(turn);
}
