// Native Google uses the composed plan (`plan/compose.ts`), the shared prompt, stream reducer and hosted-turn
// choreography (`packages/inference/src/backends/language-model/turn.ts`). The wire places no cache breakpoint and states
// no response replay, so its cache policy context says so.

import { WIRE } from "@orb/contracts/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { cachePolicyContextOf, providerLogger, resolvedScrubSet, scrubbedText, typedTurnFailure } from "#backends/http";
import type { WirePlan } from "#backends/language-model";
import {
  buildWirePlan,
  cutCallWarnings,
  filteredFinish,
  openHostedTurn,
  replayedPlan,
  reportedCostOf,
  sdkWarnings,
  toChatResult,
} from "#backends/language-model";
import {
  CHAT_REQUEST_WITNESS,
  foldWitnesses,
  hasOutcome,
  logprobTap,
  ownServerRefusals,
  requestFieldWarnings,
  servedTierWarnings,
  witnessBook,
} from "#backends/wire";
import type { ChatResult, GoogleChatRequest, ProviderError, ScrubbedText, ScrubbedWarning } from "#contract";
import { chatLabelOf, generationOf, generationReadOf } from "#contract";
import type { ComposedTurn, ComposeRefusal } from "#src/contract/compose.ts";
import { googleModelId } from "#src/contract/google-model.ts";
import type { WitnessLog } from "#src/contract/http.ts";
import { PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import { resolveCachePolicy } from "#src/plan/cache.ts";
import { composeAskOf, composeRefusalError, composeTurn, floorHistoryOf } from "#src/plan/compose.ts";
import type { GoogleBackendDeps } from "./contract.ts";
import { witnessUnmodelledGoogleParts } from "./frames.ts";
import { googleProviderFor } from "./model.ts";
import { GOOGLE_OPTION_KEY, googleAppliedEffort, googleOptions } from "./options.ts";
import { googleRefusalOf } from "./refusal.ts";
import { googleServedModelOf, googleServedTierOf, googleTokenDetailsOf, googleTokenUsageOf } from "./usage.ts";

// One Gemini turn as compose plans it, beside the prompt layout its ask read.
interface GoogleTurnPlan {
  readonly plan: WirePlan;
  readonly composed: ComposedTurn<typeof WIRE.googleGenerativeAi> | ComposeRefusal;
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
  const composed = composeTurn(WIRE.googleGenerativeAi, connection, generation, composeAskOf(req, plan, cache));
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
  const warnings: ScrubbedWarning[] = [
    ...composed.warnings,
    ...ownServerRefusals(connection),
    ...requestFieldWarnings(req, CHAT_REQUEST_WITNESS[WIRE.googleGenerativeAi][WIRE.googleGenerativeAi]),
  ];
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  const secrets = resolvedScrubSet(connection);
  const classify = (err: unknown): ProviderError =>
    typedTurnFailure(err, { label, secrets, wire: connection.wire, now: deps.now, log, model: connection.model, mode: structured.mode });
  const turn = openHostedTurn({ req, deps, label, classify, cachePolicy: composed.cache, secrets });
  const nativeIdentity: { servedModel: ScrubbedText | null } = { servedModel: null };
  // A pre-commit retry redials, so each attempt reads into its own book and the last one is the turn's.
  const attempt = { book: witnessBook(), logprobs: logprobTap(WIRE.googleGenerativeAi, knobs.logprobs) };
  const options = googleOptions(req, composed, generation, warnings);
  const drain = await turn.typed(
    turn.retry((markCommitted) => {
      attempt.book = witnessBook();
      attempt.logprobs = logprobTap(WIRE.googleGenerativeAi, knobs.logprobs);
      const { book, logprobs } = attempt;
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
      return turn.attempt(
        markCommitted,
        (abortSignal) => model.doStream({ ...options, includeRawChunks: true, prompt: plan.prompt, abortSignal }),
        {
          onRaw: (raw) => {
            witnessUnmodelledGoogleParts(raw, book);
            const served = googleServedModelOf(raw);
            nativeIdentity.servedModel = served === null ? nativeIdentity.servedModel : scrubbedText(served, secrets);
            logprobs.onRaw(raw);
          },
        },
        book,
      );
    }),
  );
  warnings.push(...sdkWarnings(drain.warnings, secrets), ...cutCallWarnings(drain, composed.chosen, label, secrets));
  // `serviceTier` is no placed option: it rides the user's own body, which this wire always merges.
  warnings.push(...servedTierWarnings(googleServedTierOf(drain.providerMetadata), connection.extras?.[GOOGLE_OPTION_KEY.serviceTier], connection, secrets));
  const finishedAt = deps.now();
  const refusal = googleRefusalOf(drain, connection.model, finishedAt, secrets);
  foldWitnesses({
    report: attempt.book.report(),
    answered: refusal !== null || hasOutcome(drain),
    label,
    route: connection.route,
    secrets,
    warnings,
    log,
    logged,
  });
  const response = turn.response();
  const folded = toChatResult(refusal === null ? drain : filteredFinish(drain), {
    model: connection.model,
    wire: connection.wire,
    route: connection.route,
    connectionId: connection.connectionId,
    toolsRode: structured.tools !== undefined,
    providerMetadataKey: PROVIDER_OPTIONS_KEY.google,
    generation,
    maxOutputTokens: knobs.maxOutputTokens,
    startedAt: turn.startedAt,
    firstDeltaAt: turn.firstDeltaAt(),
    now: finishedAt,
    measuredCost: reportedCostOf(drain.usage?.raw),
    pricing: connection.features.pricing,
    cacheWriteTtl: composed.cache.prefix.ttl,
    generationId: drain.responseId ?? null,
    appliedEffort: googleAppliedEffort(options),
    rateLimit: response.rateLimit,
    requestIds: response.requestIds,
    warnings,
    tokenUsage: googleTokenUsageOf(drain.usage?.raw),
    servedModel: nativeIdentity.servedModel,
    tokenDetails: googleTokenDetailsOf(drain.usage?.raw),
    logprobs: attempt.logprobs.tokens(),
  });
  return await turn.finish({
    folded,
    structured,
    refusals: refusal === null ? [] : [refusal],
    finishedAt,
    log,
    turnId,
    knobs,
    generation,
    warnings,
    cache: null,
  });
}
