// One chat-completions turn on the openai-compat wire over a V4 `doStream`: the shared prompt builder lays out the wire
// plan, the composed plan (`plan/compose.ts`) decides the knobs, reasoning, prefill stamp and structured carriers once,
// the placer decides the cache breakpoints, the dialect's option builder (`chat-shapes.ts`) emits what the SDK models
// natively, the transport's hooks shape the rest of the body, the shared reducer drains the stream, and the result
// mapper folds usage, cost and finish onto the one `ChatResult`.
// The attempt, its pre-commit retry, the receipts and the settle ride the shared turn choreography
// (`language-model/turn.ts`); the openrouter mandatory-reasoning strip-and-replay-once rides inside the retried attempt.
// Every degrade is a `warning` event (D41).

import type { LanguageModelV4CallOptions } from "@ai-sdk/provider";
import { WARNING_CODE, WIRE } from "@orb/contracts/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { cachePolicyContextOf, providerLogger, refusalWords, resolvedScrubSet, responseReplaySupportedFor } from "#backends/http";
import type { HostedTurn, WirePlan } from "#backends/language-model";
import { buildWirePlan, cutCallWarnings, openHostedTurn, replayedPlan, reportedCostOf, sdkWarnings, toChatResult } from "#backends/language-model";
import type { LogprobTap, StreamDrain } from "#backends/wire";
import {
  automaticCachePlan,
  CHAT_REQUEST_WITNESS,
  explicitCachePlan,
  logprobTap,
  ownServerRefusals,
  placeExplicitCacheMarkers,
  requestFieldWarnings,
} from "#backends/wire";
import type { ChatRequestOnApi, ChatResult, OpenAiCompatChatRequest, ScrubbedWarning } from "#contract";
import { chatLabelOf, generationOf, generationReadOf, ownText } from "#contract";
import type { ComposedTurn, ComposeRefusal } from "#src/contract/compose.ts";
import type { ProviderScrubSet } from "#src/contract/errors.ts";
import { resolveCachePolicy } from "#src/plan/cache.ts";
import { composeAskOf, composeRefusalError, composeTurn, floorHistoryOf, plannedChatBody } from "#src/plan/compose.ts";
import { mergesSameRole } from "#src/plan/role-floor.ts";
import { samplerKnobOfKey, spellSampling } from "#src/plan/sampling.ts";
import type { OpenRouterSpelling, TurnKnobs, TurnShape } from "./chat-shapes.ts";
import { appliedEffortOf, chatShapeOf, imageDetailOf, prefixOptions } from "./chat-shapes.ts";
import type { ModelCall, OpenAiCompatChatDeps } from "./contract.ts";
import { languageModelFor, sdkKeyOf, transportFactsOf } from "./model.ts";
import type { RawTap } from "./raw-tap.ts";
import { chatCompletionsTap, foldTap } from "./raw-tap.ts";
import { isMandatoryReasoningRejection } from "./reasoning.ts";
import { spelledReplyRefusal, turnFailureClassifier } from "./server-refusals.ts";
import { servicePricedStandard } from "./service-tier.ts";
import { resolveBannedPhrases, resolveWordBias } from "./tokens.ts";

interface StreamOnceArgs {
  readonly turn: HostedTurn;
  readonly call: ModelCall;
  readonly options: Omit<LanguageModelV4CallOptions, "abortSignal">;
  readonly markCommitted: () => void;
  readonly secrets: ProviderScrubSet;
  // The attempt's raw-chunk tap: reads the vendor's refusal and witnesses a delta key no table names.
  readonly tap: RawTap;
  readonly logprobs: LogprobTap;
  // The body the SDK built for the attempt, before the wire.
  readonly onRequest: (body: unknown) => void;
}

function streamOnce(args: StreamOnceArgs): Promise<StreamDrain> {
  const { tap, logprobs } = args;
  const model = languageModelFor(args.call);
  return args.turn.attempt(
    args.markCommitted,
    async (abortSignal) => {
      const result = await model.doStream({ ...args.options, includeRawChunks: true, abortSignal });
      args.onRequest(result.request?.body);
      return result;
    },
    {
      // The SDK hands over a chunk's `error` object as the part's payload; it carries `message` as a refusal body does.
      errorWords: (payload) => refusalWords({ error: payload }, args.secrets),
      onRaw: (raw) => {
        tap.onRaw(raw);
        logprobs.onRaw(raw);
      },
      claimsText: tap.claimsText,
    },
    tap.book,
  );
}

// The openrouter mandatory-reasoning strip-and-replay-once: where the plan names the replay (an `effort:"none"`
// block), an endpoint that rejects it gets ONE replay with the block omitted, and the turn is told the plan's
// warning; every other failure propagates verbatim.
async function drainWithReplay(
  run: (includeReasoning: boolean) => Promise<StreamDrain>,
  replay: OpenRouterSpelling["replay"],
  warnings: ScrubbedWarning[],
): Promise<StreamDrain> {
  try {
    return await run(true);
  } catch (err) {
    if (replay !== undefined && isMandatoryReasoningRejection(err)) {
      warnings.push(replay.warning);
      return await run(false);
    }
    throw err;
  }
}

// One chat-completions turn as compose plans it, beside the cache policy and the prompt layout its ask read.
interface ChatCompletionsTurnPlan {
  readonly policy: ReturnType<typeof resolveCachePolicy>;
  readonly prefix: ReturnType<typeof prefixOptions>;
  readonly plan: WirePlan;
  readonly composed: ComposedTurn<"chat-completions"> | ComposeRefusal;
}

/** The drop both apis of this wire report for a history tool result marked as an error. */
export const TOOL_RESULT_ERROR_DROPPED: ScrubbedWarning = {
  code: WARNING_CODE.toolResultErrorDropped,
  message: ownText`tool-result isError ignored: this wire's tool results have no error field`,
};

/** The cache policy a turn on this wire runs under, on either api: implicit caching and the response replay are gated
 *  the same way on both. */
export function openAiCompatCachePolicy(req: OpenAiCompatChatRequest): ReturnType<typeof resolveCachePolicy> {
  const { connection } = req;
  return resolveCachePolicy({
    context: cachePolicyContextOf(connection, responseReplaySupportedFor(connection)),
    generation: generationReadOf(connection),
    preset: req.params.responseCache,
    request: req.responseCache,
    requestedDepth: req.cacheBreakpointDepth,
  });
}

/** Compose a chat-completions turn without sending it. The runner sends this plan, and the route selector composes
 *  the same plan to decide whether this route carries the turn, so both read one ask. */
export function planChatCompletionsTurn(req: ChatRequestOnApi<"chat-completions">): ChatCompletionsTurnPlan {
  const { connection } = req;
  const generation = generationOf(connection, chatLabelOf(connection));
  const policy = openAiCompatCachePolicy(req);
  const prefix = prefixOptions(policy.plan, generation, req.chatId);
  const plan = buildWirePlan({
    systemPrompt: req.systemPrompt,
    // The body's same-role fold groups each run (`foldSameRole` below).
    history: floorHistoryOf(req, { user: "wire", assistant: "wire" }),
    splitSystem: prefix.splitSystem,
  });
  const composed = composeTurn("chat-completions", connection, generation, composeAskOf(req, plan, policy));
  return { policy, prefix, plan: replayedPlan(plan, composed), composed };
}

/** Runs one chat-completions turn; the `/responses` api has its own runner in `responses.ts`. */
export async function runOpenAiCompatChatTurn(req: ChatRequestOnApi<"chat-completions">, deps: OpenAiCompatChatDeps): Promise<ChatResult> {
  const { connection } = req;
  const label = chatLabelOf(connection);
  const generation = generationOf(connection, label);
  const transport = transportFactsOf(connection);
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  // What the answering attempt established. A box, not `let`s: the fields are assigned inside callbacks, and TypeScript
  // narrows a `let` read after an `await` to its initializer. The mandatory-reasoning replay rebuilds the shape without
  // the reasoning block, so the applied effort is read off this box, never the first attempt's intent.
  const attempt: {
    shape: TurnShape | undefined;
    nativeBody: Readonly<Record<string, unknown>> | undefined;
    sentBody: unknown;
    tap: RawTap | undefined;
    logprobs: LogprobTap | undefined;
  } = {
    shape: undefined,
    nativeBody: undefined,
    sentBody: undefined,
    tap: undefined,
    logprobs: undefined,
  };
  const secrets = resolvedScrubSet(connection);
  // Composed once per turn, never per attempt: a retry or the mandatory-reasoning replay must not warn twice.
  const planned = planChatCompletionsTurn(req);
  if (!planned.composed.ok) {
    throw composeRefusalError(planned.composed, connection, label);
  }
  const { policy, prefix, plan } = planned;
  const composed = planned.composed;
  const automaticCache = automaticCachePlan(policy.plan);
  const { knobs, structured } = composed;
  const turnId = deps.ids.typeId(ID_PREFIX.inferenceTurn);
  const warnings: ScrubbedWarning[] = [
    ...composed.warnings,
    ...ownServerRefusals(connection),
    ...requestFieldWarnings(req, CHAT_REQUEST_WITNESS[WIRE.openaiCompat]["chat-completions"]),
  ];
  if (plan.toolResultErrorDropped) {
    warnings.push(TOOL_RESULT_ERROR_DROPPED);
  }
  // The explicit-cache routes mark no tool.
  const cache = placeExplicitCacheMarkers({
    plan: explicitCachePlan(policy.plan),
    rows: plan.rows,
    staticSystem: req.systemPrompt.static.trim(),
    generation,
    toolBlocks: 0,
    requestBlocks: automaticCache === null ? 0 : 1,
    log,
  });
  const prompt = plan.prompt;
  const classify = turnFailureClassifier({
    connection,
    label,
    secrets,
    log,
    mode: structured.mode,
    carriesTools: req.tools !== undefined,
    roleHandling: req.params.advanced?.roleHandling,
    now: deps.now,
  });
  const turn = openHostedTurn({ req, deps, label, classify, cachePolicy: composed.cache, secrets });

  // A word-keyed logit bias and the banned phrases resolve once per turn, from the cache where held (one tokenize
  // call per new word).
  const biased = await resolveWordBias({ sampling: knobs.sampling, connection, lexicon: deps.tokens, warnings, signal: req.signal });
  const sampling = await resolveBannedPhrases({ sampling: biased, connection, lexicon: deps.tokens, warnings, signal: req.signal });
  const turnKnobs: TurnKnobs = {
    automaticCache,
    knobs,
    sampling: spellSampling(composed.sampling, { sampling, thinking: composed.reasoning.resolved.enabled, slopAllowNames: req.slopAllowNames }, warnings),
    reasoning: composed.reasoning.spelling,
    plan: structured,
    parallelOff: composed.tools.parallelOff,
  };
  const spelling = composed.reasoning.spelling;
  const chatBody = plannedChatBody(composed);
  // The one key derivation this wire writes `providerOptions` under and the compatible SDK files vendor metadata
  // under. The fold reads the same value back, so the bag cannot land under a spelling the reader never asks for.
  const providerMetadataKey = sdkKeyOf(connection);
  const onNativeBody = (body: Readonly<Record<string, unknown>>): void => {
    attempt.nativeBody = body;
  };
  // A model that states the pair it writes its reasoning under splits by that pair: it is what the reply carries, where a
  // preset's or side generation's pair is a guess for a model that states none.
  const reasoningTags = generation.reasoning.inlineTags ?? req.reasoningTags;
  const imageDetail = imageDetailOf(req, generation);
  const run = (includeReasoning: boolean): Promise<StreamDrain> =>
    turn.retry((markCommitted) => {
      // The planner chose the spelling; the route's transport chose the SDK that writes it.
      const shape = chatShapeOf({ req, turn: turnKnobs, spelling, transport, prefix, key: providerMetadataKey, includeReasoning });
      attempt.shape = shape;
      const call: ModelCall = {
        cachePolicy: policy.plan,
        responseCache: req.responseCache,
        responseCacheSettings: req.params.responseCache,
        connection,
        deps: deps.transport,
        label,
        api: req.connection.api,
        chatId: req.chatId,
        buddyStep: req.buddyStep,
        turnId,
        plan,
        chatBody,
        onNativeBody,
        foldSameRole: mergesSameRole(req),
        replyImages: knobs.replyImages,
        ...(imageDetail === undefined ? {} : { imageDetail }),
        warnings,
        extraBody: shape.extraBody,
        cacheMarkers: cache.patches,
        ...(reasoningTags !== undefined ? { reasoningTags } : {}),
      };
      // Per attempt: a redial must not inherit the first attempt's words.
      const tap = chatCompletionsTap({
        handling: transport.deltaHandling,
        fingerprint: transport.fingerprint,
        reasoningKeys: connection.features.reasoningKeys,
        samplerKnobOfKey: (key) => samplerKnobOfKey(connection.features, key),
      });
      attempt.tap = tap;
      const logprobs = logprobTap("chat-completions", knobs.logprobs);
      attempt.logprobs = logprobs;
      return streamOnce({
        turn,
        call,
        options: { ...shape.options, prompt },
        markCommitted,
        secrets,
        tap,
        logprobs,
        onRequest: (body) => {
          attempt.sentBody = body;
        },
      });
    });

  // `turn.retry` re-throws the original error, so the replay in `drainWithReplay` reads it before the typed boundary
  // classifies it.
  const drained = await turn.typed(drainWithReplay(run, spelling.channel === "openrouter-block" ? spelling.replay : undefined, warnings));
  const finishedAt = deps.now();
  // The vendor's refusal rides its own channel the SDK strips, and a delta key no table names is witnessed here.
  const { drain, events: refusals } = foldTap({
    tap: attempt.tap,
    drained,
    model: connection.model,
    at: finishedAt,
    label,
    route: connection.route,
    secrets,
    providerMetadataKey,
    metadataFields: transport.metadataFields,
    warnings,
    log,
    logged: deps.loggedWitnesses,
  });
  // A server notice sent as a reply ends the turn as a refusal before anything reads it as the model's words.
  const notice = spelledReplyRefusal({ connection, reply: drain.reply, usage: drain.usage, label, secrets });
  if (notice !== null) {
    throw notice;
  }
  // The SDK's own drops, folded into the same array as the funnel's before the result is built.
  warnings.push(...sdkWarnings(drain.warnings, secrets), ...cutCallWarnings(drain, composed.chosen, label, secrets));
  warnings.push(...servicePricedStandard(attempt.tap?.serviceTier(), connection, secrets));
  const response = turn.response();
  const folded = toChatResult(drain, {
    model: connection.model,
    wire: connection.wire,
    route: connection.route,
    connectionId: connection.connectionId,
    toolsRode: structured.tools !== undefined,
    providerMetadataKey,
    generation,
    maxOutputTokens: knobs.maxOutputTokens,
    startedAt: turn.startedAt,
    firstDeltaAt: turn.firstDeltaAt(),
    now: finishedAt,
    measuredCost: reportedCostOf(drain.usage?.raw),
    responseCache: response.responseCache,
    pricing: connection.features.pricing,
    cacheWriteTtl: composed.cache.prefix.ttl,
    // The provider's response id: OpenRouter's `gen-…` (the cost-settlement key) or an endpoint's own
    // `chatcmpl-…` — both opaque provenance on the row.
    generationId: drain.responseId ?? null,
    appliedEffort: appliedEffortOf(attempt.shape, spelling.channel, attempt.nativeBody, attempt.sentBody),
    rateLimit: response.rateLimit,
    requestIds: response.requestIds,
    warnings,
    logprobs: attempt.logprobs?.tokens(),
  });
  return await turn.finish({
    folded,
    structured,
    refusals,
    finishedAt,
    log,
    turnId,
    knobs,
    generation,
    warnings,
    cache: cache.written,
    sentVerbosity: knobs.verbosity,
  });
}
