// ONE chat turn on the openai-compat wire's `/responses` protocol (`CHAT_APIS` member "responses";
// `apis.ts` records the revival ruling). The transport is `@ai-sdk/openai`'s `.responses()` model — the
// SDK folds the Responses SSE events into the SAME V4 stream parts every other wire emits, so the shared
// prompt builder, drain, and result mapper ride here unchanged. What differs is spelled here: stateless
// sends (`store: false`: a prior reasoning item rides back as its encrypted content where the turns planner asks the
// vendor for it, never as an id the vendor kept), effort as `reasoning.effort`, and the structured plan's strict
// flag made explicit (`strictJsonSchema` defaults TRUE SDK-side, and strict grammar rejects optional
// properties, so a plan that did not ask for strict must not get it).
//
// Deliberately absent vs `chat.ts`: the explicit cache-marker placement and beta route (implicit prompt caching needs
// no markers — `cached_tokens` rides the terminal usage), assistant prefill and the template kwargs (no local server
// serves this route), and every sampler the route's carriage (`plan/sampling.ts`) does not put in the body — the SDK's
// Responses body models no `top_k`/`min_p`/`logit_bias` arm, so each such knob rides a loud `sampling_knob_dropped`.

import type { OpenAILanguageModelResponsesOptions } from "@ai-sdk/openai";
import type { LanguageModelV4CallOptions, LanguageModelV4Prompt, SharedV4ProviderOptions } from "@ai-sdk/provider";
import type { RequestIds } from "@orb/contracts/chat";
import type { ResolvedWarning, ResponseCache } from "@orb/contracts/inference";
import { DEFAULT_ATTACHMENT_QUALITY, PROMPT_CACHE_LONG_TTL } from "@orb/contracts/inference";
import type { ChatResult, RateLimitSnapshot, ResolvedChatKnobs, ResolvedSampling, ResponsesChatRequest } from "#contract";
import { generationOf, generationReadOf, ProviderError, replayCensusOf } from "#contract";
import type { ComposedTurn, ComposeRefusal, ResponsesReasoningSpelling } from "#src/contract/compose.ts";
import { REPLAY_DROP_FIELD } from "#src/contract/compose.ts";
import type { ModelCall, OpenAiCompatChatDeps } from "#src/contract/openai-backend.ts";
import type { StructuredPlan } from "#src/contract/structured.ts";
import type { StreamDrain, WirePlan } from "#src/contract/v4.ts";
import { ENCRYPTED_REASONING_INCLUDE, INVALID_ENCRYPTED_CONTENT_CODE, PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import { resolveCachePolicy } from "#src/plan/cache.ts";
import { composeRefusalError, composeTurn } from "#src/plan/compose.ts";
import { structuredChatResult } from "#src/plan/reply.ts";
import { spellSampling } from "#src/plan/sampling.ts";
import { NO_CHAT_BODY, replayDrop } from "#src/plan/turns.ts";
import { badRequestCodeOf, forbiddenAsRefusal, providerErrorFromHttp, refusalWords, withSchemaRejection } from "../http/error-classify.ts";
import { observeChatResult } from "../http/generation-observation.ts";
import { turnAbortSignal } from "../http/idle-timeout.ts";
import { createLiveEvents } from "../http/live-events.ts";
import { providerLogger } from "../http/provider-log.ts";
import { rateLimitCanaryEvent, rateLimitFromHeaders } from "../http/rate-limit-headers.ts";
import { requestIdsFromHeaders } from "../http/request-ids.ts";
import type { ImplicitPromptCacheFields } from "../http/response-cache.ts";
import {
  breakpointKeepsLong,
  cachePolicyContextOf,
  implicitPromptCacheFields,
  responseCacheOf,
  responseReplaySupportedFor,
  speaksResponseReplay,
} from "../http/response-cache.ts";
import { runWithPreCommitRetry } from "../http/retry.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { emitTurnSpanEvents } from "../http/turn-span.ts";
import { plannedOptions, standardSampling } from "../v4/options.ts";
import { buildWirePlan, replayedPlan, withImagePartOptions, withoutEncryptedReasoning, withPartBreakpoints } from "../v4/prompt.ts";
import { cutCallWarnings, emitTurnReceipts, reportedCostOf, sdkWarnings, toChatResult } from "../v4/result.ts";
import { drainStream } from "../v4/stream.ts";
import { effortWordOf } from "../wire/applied-effort.ts";
import { explicitCachePlan, placeExplicitCacheMarkers } from "../wire/cache-control.ts";
import { CHAT_REQUEST_WITNESS, requestFieldWarnings } from "../wire/chat-request-witness.ts";
import { contextCompressionBody } from "../wire/context-compression.ts";
import type { LogprobTap } from "../wire/logprobs.ts";
import { logprobTap } from "../wire/logprobs.ts";
import { ownServerRefusals } from "../wire/own-server-refusals.ts";
import { upstreamRoutingBody } from "../wire/upstream-routing.ts";
import { VENDOR_METADATA_WITNESS } from "../wire/vendor-metadata-witness.ts";
import { responsesModelFor } from "./model.ts";
import type { RawTap } from "./raw-tap.ts";
import { foldTap, responsesTap } from "./raw-tap.ts";
import { spelledServerRefusal } from "./server-refusals.ts";
import { servicePricedStandard } from "./service-tier.ts";
import { resolveWordBias } from "./tokens.ts";

/** What the Responses option builder reads: the composed knobs, the samplers the planned options carry, the structured
 *  plan, and the composed reasoning word (`plan/reasoning.ts`). */
interface ResponsesTurn {
  readonly knobs: ResolvedChatKnobs;
  readonly sampling: ResolvedSampling;
  readonly structured: StructuredPlan;
  readonly reasoning: ResponsesReasoningSpelling;
  /** One tool call at a time: the tools planner chose it (`plan/tools.ts`). */
  readonly parallelOff: boolean;
  /** Ask for this turn's reasoning items encrypted: the turns planner chose it (`plan/turns.ts`). */
  readonly requestEncryptedReasoning: boolean;
}

/** The prompt a turn sends: the built one, or the one without its encrypted reasoning items after the vendor refused them. */
interface SentPrompt {
  prompt: LanguageModelV4Prompt;
}

// OpenAI answers 400 `invalid_encrypted_content` to an encrypted reasoning item it cannot read, and would answer every
// later turn of the chat the same way, so under the witness rule the request goes once more without the items and the
// drop is named. Any other failure reaches the retry policy as it came, and so does a second refusal, because the
// stripped prompt carries no item to take out. It is kept, so a later redial never sends the refused items again.
async function sentWithoutRefusedReasoning<T>(
  sent: SentPrompt,
  send: (prompt: LanguageModelV4Prompt) => Promise<T>,
  onStrip: (items: number) => void,
): Promise<T> {
  try {
    return await send(sent.prompt);
  } catch (err) {
    const stripped = badRequestCodeOf(err) === INVALID_ENCRYPTED_CONTENT_CODE ? withoutEncryptedReasoning(sent.prompt) : null;
    if (stripped === null || stripped.items === 0) {
      throw err;
    }
    sent.prompt = stripped.prompt;
    onStrip(stripped.items);
    return await send(stripped.prompt);
  }
}

/** The turn's V4 call options, built ONCE (no mandatory-reasoning replay on this route, so every attempt
 *  sends the same body): modeled samplers, the effort word, the plan's tools/format, and the Responses
 *  knobs the SDK only reads through `providerOptions.openai` — `systemMessageMode: "system"` is
 *  load-bearing (an off-catalog model resolves it to `undefined`, which makes the SDK's converter THROW
 *  on any system row), `store: false` keeps the send stateless, and `strictJsonSchema` carries the PLAN's
 *  strictness because the SDK default (`true`) would hand every schema to the grammar compiler the plan
 *  declined. */
function responsesOptions(turn: ResponsesTurn, promptCache: ImplicitPromptCacheFields): Omit<LanguageModelV4CallOptions, "prompt" | "abortSignal"> {
  const { knobs, sampling, structured } = turn;
  const effort = turn.reasoning.word;
  const strict = structured.responseFormat?.vehicle === "response-format" ? structured.responseFormat.strict : undefined;
  const providerOptions: SharedV4ProviderOptions = {
    [PROVIDER_OPTIONS_KEY.openai]: {
      systemMessageMode: "system",
      store: false,
      ...(turn.parallelOff ? ({ parallelToolCalls: false } satisfies Partial<OpenAILanguageModelResponsesOptions>) : {}),
      ...(turn.requestEncryptedReasoning ? ({ include: [ENCRYPTED_REASONING_INCLUDE] } satisfies Partial<OpenAILanguageModelResponsesOptions>) : {}),
      ...(strict !== undefined ? ({ strictJsonSchema: strict } satisfies Partial<OpenAILanguageModelResponsesOptions>) : {}),
      ...(knobs.verbosity !== undefined ? ({ textVerbosity: knobs.verbosity } satisfies Partial<OpenAILanguageModelResponsesOptions>) : {}),
      // The prompt-cache controls, on the same gates the chat body applies (`implicitPromptCacheFields`): the
      // SDK spells these three as `prompt_cache_key`/`prompt_cache_options`/`prompt_cache_retention`, written
      // from `promptCacheKey`/`promptCacheOptions`/`promptCacheRetention` (`@ai-sdk/openai@4.0.130`).
      ...(promptCache.key === null ? {} : ({ promptCacheKey: promptCache.key } satisfies Partial<OpenAILanguageModelResponsesOptions>)),
      ...(promptCache.breakpoint === null ? {} : ({ promptCacheOptions: promptCache.breakpoint } satisfies Partial<OpenAILanguageModelResponsesOptions>)),
      ...(promptCache.retention === null ? {} : ({ promptCacheRetention: promptCache.retention } satisfies Partial<OpenAILanguageModelResponsesOptions>)),
    } satisfies OpenAILanguageModelResponsesOptions,
  };
  return {
    ...standardSampling(sampling, knobs.maxOutputTokens),
    ...(effort !== undefined ? { reasoning: effort } : {}),
    ...plannedOptions(structured),
    providerOptions,
  };
}

/** The Responses spelling of an app-placed breakpoint (https://developers.openai.com/api/docs/guides/prompt-caching). */
const EXPLICIT_BREAKPOINT = { mode: "explicit" } as const;

/** One `/responses` turn as compose plans it, beside the cache policy and the prompt layout its ask read. */
interface ResponsesTurnPlan {
  readonly policy: ReturnType<typeof resolveCachePolicy>;
  readonly plan: WirePlan;
  readonly composed: ComposedTurn<"responses"> | ComposeRefusal;
}

/** Compose a `/responses` turn without sending it. The runner sends this plan, and the route selector composes the
 *  same plan to decide whether this route carries the turn, so both read one ask. */
export function planResponsesTurn(req: ResponsesChatRequest): ResponsesTurnPlan {
  const { connection } = req;
  const generation = generationOf(connection, `${connection.providerId} responses (${connection.model})`);
  // The same policy resolve the chat runner performs (`chat.ts`), so implicit caching is gated identically on
  // both protocols of this wire. An OpenRouter-dialect row takes OpenRouter's response replay here as on chat.
  const policy = resolveCachePolicy({
    context: cachePolicyContextOf(connection, responseReplaySupportedFor(connection)),
    generation: generationReadOf(connection),
    preset: req.params.responseCache,
    request: req.responseCache,
    requestedDepth: req.cacheBreakpointDepth,
    requestedRoleHandling: req.params.advanced?.roleHandling,
  });
  // A marker plan splits the system prompt, as chat does, so the static half stays a row of its own for the marker.
  const plan = buildWirePlan({ systemPrompt: req.systemPrompt, history: req.history, splitSystem: policy.plan.prefix.action === "markers" });
  const composed = composeTurn("responses", connection, generation, {
    routeOffer: req.routeOffer,
    params: req.params,
    posture: req.posture,
    terminalToolsAttached: req.terminalToolsAttached,
    formats: req.responseFormat === undefined ? undefined : [req.responseFormat],
    withheld: req.withheld,
    tools: req.tools,
    toolChoice: req.toolChoice,
    endsOnAssistant: plan.endsOnAssistant,
    replayItems: replayCensusOf(req.history),
    prefillReasoning: req.prefillReasoning,
    cache: policy,
  });
  return { policy, plan: replayedPlan(plan, composed), composed };
}

/** Runs one `/responses` turn (the api-narrowed arm this file serves). */
export async function runOpenAiCompatResponsesTurn(req: ResponsesChatRequest, deps: OpenAiCompatChatDeps): Promise<ChatResult> {
  const { connection } = req;
  const label = `${connection.providerId} responses (${connection.model})`;
  const generation = generationOf(connection, label);
  const planned = planResponsesTurn(req);
  if (!planned.composed.ok) {
    throw composeRefusalError(planned.composed, connection, label);
  }
  const { policy, plan } = planned;
  const composed = planned.composed;
  const promptCache = implicitPromptCacheFields(policy.plan, generation, req.chatId, "responses");
  const { knobs, structured } = composed;
  const warnings: ResolvedWarning[] = [
    ...composed.warnings,
    ...ownServerRefusals(connection),
    ...requestFieldWarnings(req, CHAT_REQUEST_WITNESS["openai-compat"].responses),
  ];
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  const startedAt = deps.now();
  let firstDeltaAt: number | undefined;
  const attempt: {
    rateLimit: RateLimitSnapshot | null;
    requestIds: RequestIds | null;
    tap: RawTap | undefined;
    logprobs: LogprobTap | undefined;
    responseCache: ResponseCache | undefined;
  } = {
    rateLimit: null,
    requestIds: null,
    tap: undefined,
    logprobs: undefined,
    responseCache: undefined,
  };
  const secrets = resolvedScrubSet(connection);
  // The same detail gate as the chat body (`chat.ts`): a model the curated row says honours `detail` gets it on each
  // image, through the SDK's part option (`@ai-sdk/openai@4.0.130` Responses converter, `input_image.detail`).
  const detailed =
    generation.image?.detail === true
      ? withImagePartOptions(plan.prompt, PROVIDER_OPTIONS_KEY.openai, {
          imageDetail: req.attachmentQuality?.imageDetail ?? DEFAULT_ATTACHMENT_QUALITY.imageDetail,
        })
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
  const prompt = withPartBreakpoints(detailed, PROVIDER_OPTIONS_KEY.openai, new Set(placed.patches.keys()), { promptCacheBreakpoint: EXPLICIT_BREAKPOINT });
  const breakpointsPlaced = placed.systemBlocks + placed.historyDepths.length;
  if (plan.toolResultErrorDropped) {
    warnings.push({ code: "tool_result_error_dropped", message: "tool-result isError ignored: the OpenAI-shaped chat wire has no tool-result error field" });
  }
  const forbiddenIsNotCredentialVerdict = connection.features.forbiddenIsNotCredentialVerdict === true;
  const classify = (err: unknown): ProviderError => {
    // Same rule as the chat-completions runner: an error the stream drain already typed (a frame's status)
    // meets the same 403 rule as one from before the stream.
    if (err instanceof ProviderError) {
      return forbiddenAsRefusal({ error: err, classified: err, label, secrets, forbiddenIsNotCredentialVerdict });
    }
    const classified = withSchemaRejection(providerErrorFromHttp(err, label, { secrets, wire: connection.wire, now: deps.now }), err, {
      log,
      model: connection.model,
      mode: structured.mode,
      secrets,
    });
    return (
      spelledServerRefusal({ connection, error: err, classified, label, carriesTools: req.tools !== undefined }) ??
      forbiddenAsRefusal({ error: err, classified, label, secrets, forbiddenIsNotCredentialVerdict })
    );
  };

  const sampling = await resolveWordBias({ sampling: knobs.sampling, connection, lexicon: deps.tokens, warnings, signal: req.signal });
  const spelled = spellSampling(composed.sampling, { sampling, thinking: composed.reasoning.resolved.enabled }, warnings);
  const turnKnobs: ResponsesTurn = {
    knobs,
    sampling: spelled.options,
    structured,
    reasoning: composed.reasoning.spelling,
    parallelOff: composed.tools.parallelOff,
    requestEncryptedReasoning: composed.itemReplay.requestEncryptedReasoning,
  };
  const baseOptions = responsesOptions(turnKnobs, promptCache);
  const onDelta = req.onDelta;
  const call: ModelCall = {
    connection,
    deps: deps.transport,
    label,
    api: req.api,
    plan,
    chatBody: NO_CHAT_BODY,
    foldSameRole: false,
    replyImages: knobs.replyImages,
    warnings,
    // The knobs the SDK does not model, the server's own sampler envelope among them, as the plan spelled them.
    extraBody: { ...spelled.body, ...upstreamRoutingBody(connection, req.chatId), ...contextCompressionBody(connection, knobs) },
    cachePolicy: policy.plan,
    ...(req.chatId !== undefined ? { chatId: req.chatId } : {}),
    ...(req.buddyStep !== undefined ? { buddyStep: req.buddyStep } : {}),
    turnId: knobs.turnId,
  };

  // The idle window is PER ATTEMPT (a pre-commit retry redials): the same discipline as `chat.ts`.
  const live = createLiveEvents(req.onEvent, deps.now);
  const sent: SentPrompt = { prompt };
  const onStrip = (items: number): void => {
    warnings.push(
      replayDrop(
        connection.route,
        REPLAY_DROP_FIELD.encryptedReasoning,
        `encrypted reasoning items: ${items} the vendor refused as ${INVALID_ENCRYPTED_CONTENT_CODE}, so the request went again without them`,
      ),
    );
  };
  const streamOnce = async (markCommitted: () => void): Promise<StreamDrain> => {
    const idle = turnAbortSignal(req.signal, connection.features.requestTimeoutMs, deps.scheduleTimeout);
    const model = responsesModelFor(call, effortWordOf(baseOptions.reasoning) ?? undefined, knobs.logprobs);
    // Per attempt: a redial must not inherit the first attempt's words.
    const tap = responsesTap();
    attempt.tap = tap;
    const logprobs = logprobTap("responses", knobs.logprobs);
    attempt.logprobs = logprobs;
    let first = true;
    const commit = (): void => {
      if (first) {
        first = false;
        firstDeltaAt = deps.now();
      }
      markCommitted();
    };
    try {
      const { stream, response } = await sentWithoutRefusedReasoning(
        sent,
        async (attempted) => await model.doStream({ ...baseOptions, includeRawChunks: true, prompt: attempted, abortSignal: idle.signal }),
        onStrip,
      );
      attempt.rateLimit = rateLimitFromHeaders(response?.headers, deps.now());
      attempt.requestIds = requestIdsFromHeaders(response?.headers);
      attempt.responseCache = speaksResponseReplay(connection) ? responseCacheOf(response?.headers, secrets) : undefined;
      live.onResponse();
      return await drainStream(stream, {
        label,
        // The SDK hands a chunk's `error` object as the part's payload; it carries `message` like a refusal body.
        errorWords: (payload) => refusalWords({ error: payload }, secrets),
        onRaw: (raw) => {
          tap.onRaw(raw);
          logprobs.onRaw(raw);
        },
        claimsText: tap.claimsText,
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
    route: connection.route,
    providerMetadataKey: PROVIDER_OPTIONS_KEY.openai,
    metadataFields: VENDOR_METADATA_WITNESS.openaiResponses,
    warnings,
    log,
    logged: deps.loggedWitnesses,
  });
  warnings.push(...sdkWarnings(drain.warnings), ...cutCallWarnings(drain, composed.chosen, label));
  warnings.push(...servicePricedStandard(attempt.tap?.serviceTier(), connection));
  const folded = toChatResult(drain, {
    model: connection.model,
    wire: connection.wire,
    route: connection.route,
    connectionId: connection.connectionId,
    providerMetadataKey: PROVIDER_OPTIONS_KEY.openai,
    generation,
    maxOutputTokens: knobs.maxOutputTokens,
    startedAt,
    firstDeltaAt,
    now: finishedAt,
    measuredCost: reportedCostOf(drain.usage?.raw),
    responseCache: attempt.responseCache,
    pricing: connection.features.pricing,
    // A `12h` breakpoint's writes bill at the price's long-write rate.
    cacheWriteTtl: breakpointKeepsLong(promptCache) ? PROMPT_CACHE_LONG_TTL : composed.cache.prefix.ttl,
    // The Responses envelope's own id (`resp_…`/vendor form) — opaque provenance on the row, same as `gen-…`.
    generationId: drain.responseId ?? null,
    // What the built options carried — what was asked, read off the body that went out, never recomputed.
    appliedEffort: effortWordOf(baseOptions.reasoning),
    rateLimit: attempt.rateLimit,
    requestIds: attempt.requestIds,
    warnings,
    logprobs: attempt.logprobs?.tokens(),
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
