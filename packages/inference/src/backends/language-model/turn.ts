// The choreography every hosted chat runner shares, so a fix on one route reaches its siblings: the idle window per
// attempt, the first-delta commit, the response-header reads, the drain's delta callbacks, the pre-commit retry and the
// typed-failure boundary, then the finish, the receipts, the span events and the live-event settle. A runner keeps only
// what its wire forces: its body and SDK options, its raw-frame screens and refusal reads, its own recoveries.
//
// Any reply part commits the attempt, an image as much as a delta: a redial after a part arrived would buy the reply twice.

import type { LanguageModelV4StreamResult } from "@ai-sdk/provider";
import type { RequestIds } from "@orb/contracts/chat";
import type { CachePolicy, GenerationCapability, ResponseCache, Verbosity } from "@orb/contracts/inference";
import type { InferenceTurnId } from "@orb/kit/ids";
import type { RandomSource } from "@orb/kit/macro";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import {
  createLiveEvents,
  emitTurnSpanEvents,
  finishedTurn,
  rateLimitFromHeaders,
  requestIdsFromHeaders,
  responseCacheOf,
  runWithPreCommitRetry,
  turnAbortSignal,
} from "#backends/http";
import type { DrainCallbacks, StreamDrain, WitnessBook } from "#backends/wire";
import { breakpointsOf } from "#backends/wire";
import type {
  ChatEvent,
  ChatResult,
  FinishedChatResult,
  ProviderError,
  RateLimitSnapshot,
  ResolvedChatKnobs,
  ScrubbedText,
  ScrubbedWarning,
  TranscriptChatRequest,
} from "#contract";
import type { ProviderScrubSet } from "#src/contract/errors.ts";
import type { ProviderLogger } from "#src/contract/http.ts";
import type { AddSpanEvent } from "#src/contract/runtime.ts";
import type { StructuredPlan } from "#src/contract/structured.ts";
import type { CacheWriteReceipt } from "#src/contract/wire.ts";
import { emitTurnReceipts } from "./result.ts";
import { drainStream } from "./stream.ts";

/** The runtime a hosted turn runs on. */
interface HostedTurnDeps {
  readonly now: Clock;
  readonly scheduleTimeout: ScheduleOp;
  readonly random: RandomSource;
  readonly addSpanEvent?: AddSpanEvent | undefined;
}

export interface HostedTurnArgs {
  readonly req: TranscriptChatRequest;
  readonly deps: HostedTurnDeps;
  /** The turn's label, which names it in a drain failure. */
  readonly label: ScrubbedText;
  /** The wire's failure reader: the retry policy's input and the typed boundary's output. */
  readonly classify: (err: unknown) => ProviderError;
  /** The composed cache policy. Its replay plan says whether the route answers the response-replay headers. */
  readonly cachePolicy: CachePolicy;
  readonly secrets: ProviderScrubSet;
}

/** What the answering attempt's response headers established. */
interface TurnResponse {
  readonly rateLimit: RateLimitSnapshot | null;
  readonly requestIds: RequestIds | null;
  readonly responseCache: ResponseCache | undefined;
}

/** The part of a V4 `doStream` result the choreography reads. */
type StreamCall = Pick<LanguageModelV4StreamResult, "stream" | "response">;

/** The drain callbacks a wire supplies: its raw-frame tap, its claimed text, its reasoning metadata witness and its
 *  error-frame reader. The delta, image and part callbacks are the choreography's. */
type WireDrainCallbacks = Pick<DrainCallbacks, "onRaw" | "claimsText" | "onReasoningMetadata" | "errorWords">;

/** The turn's end as the wire folded it. */
interface TurnFinish {
  /** The result the wire folded from its drain, before any refusal event or structured reshaping. */
  readonly folded: FinishedChatResult;
  readonly structured: StructuredPlan;
  /** The events the wire read off its own reply (a vendor's refusal). */
  readonly refusals: readonly ChatEvent[];
  readonly finishedAt: number;
  readonly log: ProviderLogger;
  readonly turnId: InferenceTurnId;
  readonly knobs: ResolvedChatKnobs;
  readonly generation: GenerationCapability;
  readonly warnings: readonly ScrubbedWarning[];
  /** The breakpoints the placer wrote; `null` on a wire that places none. */
  readonly cache: CacheWriteReceipt | null;
  /** The verbosity the body carried; absent on a wire that has no verbosity field. */
  readonly sentVerbosity?: Verbosity | undefined;
}

export interface HostedTurn {
  readonly startedAt: number;
  /** The first delta's time, once one arrived. */
  readonly firstDeltaAt: () => number | undefined;
  /** What the latest attempt's response headers established. */
  readonly response: () => TurnResponse;
  /** One attempt: arm the idle window, send, read the response headers, drain. Pass the `markCommitted` the retry hands
   *  the attempt. */
  readonly attempt: (
    markCommitted: () => void,
    send: (abortSignal: AbortSignal) => PromiseLike<StreamCall>,
    wire: WireDrainCallbacks,
    book: WitnessBook,
  ) => Promise<StreamDrain>;
  /** The pre-commit retry. The original error is re-thrown, so a wire's own recovery can read it before
   *  {@link HostedTurn.typed} classifies it. */
  readonly retry: <T>(op: (markCommitted: () => void) => Promise<T>) => Promise<T>;
  /** The typed-failure boundary: every failure leaves the package as a `ProviderError`, as
   *  `packages/inference/src/contract/errors.ts` promises. A cancelled turn would otherwise surface a bare `AbortError`. */
  readonly typed: <T>(run: Promise<T>) => Promise<T>;
  /** Finish the turn: the observed result with its events, the receipts, the span events, the live events settled. */
  readonly finish: (end: TurnFinish) => Promise<ChatResult>;
}

/** Open one hosted chat turn. Call it once per turn, before the first attempt: it starts the turn's clock. */
export function openHostedTurn(args: HostedTurnArgs): HostedTurn {
  const { req, deps } = args;
  // The retry policy reads a failure and re-throws the original, which the typed boundary then reads again. A reading
  // logs (a named schema refusal, for one), so each thrown value is read once and both sites share the verdict.
  const readings = new WeakMap<object, ProviderError>();
  const classify = (err: unknown): ProviderError => {
    if (typeof err !== "object" || err === null) {
      return args.classify(err);
    }
    const known = readings.get(err);
    if (known !== undefined) {
      return known;
    }
    const reading = args.classify(err);
    readings.set(err, reading);
    return reading;
  };
  const { connection } = req;
  const startedAt = deps.now();
  const live = createLiveEvents(req.onEvent, deps.now);
  // A box, not `let`s: the fields are assigned inside the stream callbacks, and a `let` read after an `await` narrows
  // to its initializer.
  const state: { firstDeltaAt: number | undefined; response: TurnResponse } = {
    firstDeltaAt: undefined,
    response: { rateLimit: null, requestIds: null, responseCache: undefined },
  };
  const retryOptions = {
    onRetry: live.onRetry,
    scheduleTimeout: deps.scheduleTimeout,
    signal: req.signal,
    now: deps.now,
    random: deps.random,
    ...(deps.addSpanEvent === undefined ? {} : { addSpanEvent: deps.addSpanEvent }),
  };

  const attempt: HostedTurn["attempt"] = async (markCommitted, send, wire, book) => {
    const idle = turnAbortSignal(req.signal, connection.features.requestTimeoutMs, deps.scheduleTimeout);
    const commit = (): void => {
      state.firstDeltaAt ??= deps.now();
      markCommitted();
    };
    const onDelta = req.onDelta;
    try {
      const { stream, response } = await send(idle.signal);
      const headers = response?.headers;
      state.response = {
        rateLimit: rateLimitFromHeaders(headers, deps.now()),
        requestIds: requestIdsFromHeaders(headers),
        responseCache: args.cachePolicy.replay.supported ? responseCacheOf(headers, args.secrets) : undefined,
      };
      live.onResponse();
      return await drainStream(
        stream,
        {
          ...wire,
          label: args.label,
          secrets: args.secrets,
          onPart: idle.reset,
          onText: (text): void => {
            commit();
            onDelta?.({ kind: "text", text });
          },
          onReasoning: (text): void => {
            commit();
            onDelta?.({ kind: "reasoning", text });
          },
          onImage: commit,
        },
        book,
      );
    } catch (error) {
      // Disposing detaches the caller's signal, so a request left open here could no longer be stopped by anyone.
      idle.abort(error);
      throw error;
    } finally {
      idle.dispose();
    }
  };

  const finish = async (end: TurnFinish): Promise<ChatResult> => {
    const { log, turnId } = end;
    const { rateLimit } = state.response;
    const turn = await finishedTurn({
      req,
      folded: end.folded,
      structured: end.structured,
      refusals: end.refusals,
      rateLimit,
      finishedAt: end.finishedAt,
      log,
      turnId,
    });
    const breakpointsPlaced = end.cache === null ? 0 : breakpointsOf(end.cache);
    emitTurnReceipts({
      log,
      secrets: args.secrets,
      turnId,
      knobs: end.knobs,
      generation: end.generation,
      api: connection.api,
      providerId: connection.providerId,
      requestedModel: connection.model,
      requestedParams: { ...req.params },
      usage: turn.usage,
      warnings: end.warnings,
      // The log line gates on the placement: a wire that wrote a breakpoint reports where it went.
      ...(end.cache !== null && breakpointsPlaced > 0 ? { cache: { breakpointsPlaced, breakpointOffsets: end.cache.historyDepths } } : {}),
      ...(end.sentVerbosity === undefined ? {} : { sentVerbosity: end.sentVerbosity }),
    });
    // The span reports the placement always: an absent cache event would read as a turn that never tried to cache.
    emitTurnSpanEvents({
      addSpanEvent: deps.addSpanEvent,
      turnId,
      model: connection.model,
      secrets: args.secrets,
      startedAt,
      firstDeltaAt: state.firstDeltaAt,
      turn,
      cache: { breakpointsPlaced, readTokens: turn.usage.cacheReadTokens, writeTokens: turn.usage.cacheWriteTokens },
    });
    return live.settle(turn);
  };

  return {
    startedAt,
    firstDeltaAt: () => state.firstDeltaAt,
    response: () => state.response,
    attempt,
    retry: (op) => runWithPreCommitRetry(op, classify, retryOptions),
    typed: (run) =>
      run.catch((err: unknown): never => {
        throw classify(err);
      }),
    finish,
  };
}
