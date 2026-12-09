// Native Google uses the composed plan (`plan/compose.ts`), the shared prompt, stream reducer and pre-commit retry
// boundary.

import type { RequestIds } from "@orb/contracts/chat";
import type { ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import {
  cachePolicyContextOf,
  createLiveEvents,
  emitTurnSpanEvents,
  observeChatResult,
  providerErrorFromHttp,
  providerLogger,
  rateLimitFromHeaders,
  requestIdsFromHeaders,
  resolvedScrubSet,
  runWithPreCommitRetry,
  turnAbortSignal,
  withSchemaRejection,
} from "#backends/http";
import type { WirePlan } from "#backends/language-model";
import {
  buildWirePlan,
  cutCallWarnings,
  drainStream,
  emitTurnReceipts,
  filteredFinish,
  replayedPlan,
  reportedCostOf,
  sdkWarnings,
  toChatResult,
} from "#backends/language-model";
import {
  CHAT_REQUEST_WITNESS,
  effortWordOf,
  foldWitnesses,
  hasOutcome,
  logprobTap,
  ownServerRefusals,
  requestFieldWarnings,
  witnessBook,
} from "#backends/wire";
import type { ChatResult, GoogleChatRequest, RateLimitSnapshot } from "#contract";
import { chatLabelOf, generationOf, generationReadOf, ProviderError } from "#contract";
import type { ComposedTurn, ComposeRefusal } from "#src/contract/compose.ts";
import { googleModelId } from "#src/contract/google-model.ts";
import type { WitnessLog } from "#src/contract/http.ts";
import { isJsonObject } from "#src/contract/wire.ts";
import { PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import { resolveCachePolicy } from "#src/plan/cache.ts";
import { composeAskOf, composeRefusalError, composeTurn, floorHistoryOf } from "#src/plan/compose.ts";
import { structuredChatResult } from "#src/plan/reply.ts";
import type { GoogleBackendDeps } from "./contract.ts";
import { witnessUnmodelledGoogleParts } from "./frames.ts";
import { googleProviderFor } from "./model.ts";
import { GOOGLE_OPTION_KEY, GOOGLE_THINKING_KEY, GOOGLE_WIRE, googleOptions } from "./options.ts";
import { googleRefusalOf } from "./refusal.ts";
import { googleServedModelOf, googleServiceTierOf, googleTokenDetailsOf, googleTokenUsageOf } from "./usage.ts";

// The tier every route price states. Flex bills at half of it and Priority above it, and no price carries a tier, so a
// turn another tier served records the Standard rate.
const STANDARD_TIER = "standard";

// The note a turn carries when a tier other than Standard served it: the tier the reply names, else the one the
// connection's `extras` asked for when the reply names none. `null` on a Standard turn.
function servedTierNote(raw: unknown, connection: GoogleChatRequest["connection"]): ResolvedWarning | null {
  const asked = connection.extras?.[GOOGLE_OPTION_KEY.serviceTier];
  const tier = googleServiceTierOf(raw) ?? (typeof asked === "string" ? asked : null);
  if (tier === null || tier.toLowerCase() === STANDARD_TIER) {
    return null;
  }
  return {
    code: WARNING_CODE.serviceTierPricedStandard,
    value: tier,
    route: connection.route,
    message: `the ${tier} service tier served this turn; its cost is recorded at the Standard rate`,
  };
}

// One Gemini turn as compose plans it, beside the prompt layout its ask read.
interface GoogleTurnPlan {
  readonly plan: WirePlan;
  readonly composed: ComposedTurn<typeof GOOGLE_WIRE> | ComposeRefusal;
}

/** Compose a Gemini turn without sending it. The runner sends this plan, and the route selector composes the same
 *  plan to decide whether this route carries the turn, so both read one ask. */
export function planGoogleTurn(req: GoogleChatRequest): GoogleTurnPlan {
  const { connection } = req;
  const generation = generationOf(connection, chatLabelOf(connection));
  // The converter sends one content per row, so the step makes each same-role run one content of parts.
  const plan = buildWirePlan({
    systemPrompt: req.systemPrompt,
    history: floorHistoryOf(req, { user: "parts", assistant: "parts" }),
    includeAssistantMedia: true,
  });
  const cache = resolveCachePolicy({
    context: cachePolicyContextOf(connection, false),
    generation: generationReadOf(connection),
    preset: req.params.responseCache,
    request: req.responseCache,
  });
  const composed = composeTurn(GOOGLE_WIRE, connection, generation, composeAskOf(req, plan, cache));
  return { plan: replayedPlan(plan, composed), composed };
}

export async function runGoogleChat(req: GoogleChatRequest, deps: GoogleBackendDeps, logged: WitnessLog): Promise<ChatResult> {
  const { connection } = req;
  const label = chatLabelOf(connection);
  const generation = generationOf(connection, label);
  const planned = planGoogleTurn(req);
  if (!planned.composed.ok) {
    throw composeRefusalError(planned.composed, connection, label);
  }
  const { plan } = planned;
  const composed = planned.composed;
  const { knobs, structured } = composed;
  const turnId = deps.ids.typeId(ID_PREFIX.inferenceTurn);
  const warnings: ResolvedWarning[] = [
    ...composed.warnings,
    ...ownServerRefusals(connection),
    ...requestFieldWarnings(req, CHAT_REQUEST_WITNESS[GOOGLE_WIRE][GOOGLE_WIRE]),
  ];
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  const startedAt = deps.now();
  let firstDeltaAt: number | undefined;
  const nativeIdentity: { servedModel: string | null } = { servedModel: null };
  const response: { rateLimit: RateLimitSnapshot | null; requestIds: RequestIds | null } = { rateLimit: null, requestIds: null };
  // A pre-commit retry redials, so each attempt reads into its own book and the last one is the turn's.
  const attempt = { book: witnessBook(), logprobs: logprobTap(GOOGLE_WIRE, knobs.logprobs) };
  const options = googleOptions(req, composed, generation, warnings);
  const secrets = resolvedScrubSet(connection);
  const classify = (err: unknown): ProviderError =>
    err instanceof ProviderError
      ? err
      : withSchemaRejection(providerErrorFromHttp(err, label, { secrets, wire: connection.wire, now: deps.now }), err, {
          log,
          model: connection.model,
          mode: structured.mode,
          secrets,
        });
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
      attempt.logprobs = logprobTap(GOOGLE_WIRE, knobs.logprobs);
      const { book, logprobs } = attempt;
      try {
        const model = googleProviderFor({
          connection,
          deps,
          label,
          api: req.connection.api,
          chatId: req.chatId,
          buddyStep: req.buddyStep,
          turnId,
          logprobs: knobs.logprobs,
          warnings,
        }).chat(googleModelId(connection.model));
        const result = await model.doStream({ ...options, includeRawChunks: true, prompt: plan.prompt, abortSignal: idle.signal });
        response.rateLimit = rateLimitFromHeaders(result.response?.headers, deps.now());
        response.requestIds = requestIdsFromHeaders(result.response?.headers);
        live.onResponse();
        return await drainStream(
          result.stream,
          {
            label,
            onRaw: (raw) => {
              witnessUnmodelledGoogleParts(raw, book);
              nativeIdentity.servedModel = googleServedModelOf(raw) ?? nativeIdentity.servedModel;
              logprobs.onRaw(raw);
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
          },
          book,
        );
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
  warnings.push(...sdkWarnings(drain.warnings), ...cutCallWarnings(drain, composed.chosen, label));
  const tierNote = servedTierNote(drain.usage?.raw, connection);
  if (tierNote !== null) {
    warnings.push(tierNote);
  }
  const thinking = options.providerOptions?.[PROVIDER_OPTIONS_KEY.google]?.[GOOGLE_OPTION_KEY.thinkingConfig];
  let appliedEffort: ChatResult["appliedEffort"] = null;
  if (isJsonObject(thinking)) {
    appliedEffort = thinking[GOOGLE_THINKING_KEY.budget] === 0 ? "none" : effortWordOf(thinking[GOOGLE_THINKING_KEY.level]);
  }
  const refusal = googleRefusalOf(drain, connection.model, deps.now());
  foldWitnesses({
    report: attempt.book.report(),
    answered: refusal !== null || hasOutcome(drain),
    label,
    route: connection.route,
    warnings,
    log,
    logged,
  });
  const folded = toChatResult(refusal === null ? drain : filteredFinish(drain), {
    model: connection.model,
    wire: connection.wire,
    route: connection.route,
    connectionId: connection.connectionId,
    providerMetadataKey: PROVIDER_OPTIONS_KEY.google,
    generation,
    maxOutputTokens: knobs.maxOutputTokens,
    startedAt,
    firstDeltaAt,
    now: deps.now(),
    measuredCost: reportedCostOf(drain.usage?.raw),
    pricing: connection.features.pricing,
    cacheWriteTtl: composed.cache.prefix.ttl,
    generationId: drain.responseId ?? null,
    appliedEffort,
    rateLimit: response.rateLimit,
    requestIds: response.requestIds,
    warnings,
    tokenUsage: googleTokenUsageOf(drain.usage?.raw),
    servedModel: nativeIdentity.servedModel,
    tokenDetails: googleTokenDetailsOf(drain.usage?.raw),
    logprobs: attempt.logprobs.tokens(),
  });
  await observeChatResult(req, folded);
  const turn: ChatResult = structuredChatResult(refusal === null ? folded : { ...folded, events: [...folded.events, refusal] }, structured);
  emitTurnReceipts({
    log,
    turnId,
    knobs,
    generation,
    api: req.connection.api,
    providerId: connection.providerId,
    requestedModel: connection.model,
    requestedParams: { ...req.params },
    usage: turn.usage,
    warnings,
  });
  emitTurnSpanEvents({
    addSpanEvent: deps.addSpanEvent,
    turnId,
    model: connection.model,
    startedAt,
    firstDeltaAt,
    turn,
    cache: { breakpointsPlaced: 0, readTokens: turn.usage.cacheReadTokens, writeTokens: turn.usage.cacheWriteTokens },
  });
  return live.settle(turn);
}
