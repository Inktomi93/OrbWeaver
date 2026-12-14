// Preserve streamed text and every runner event while adapting push delivery to chat's pull stream.
import type { ChatEvent, ChatRequest, ChatResult, ChatRunnerEvent, ChatTurnInput, ChatTurnTools, ModelDeltaSink, ProviderExecutor } from "@orb/inference";
import { toChatRequest } from "@orb/inference";
import type { PromptCacheMinDepthOp } from "../contract/engine-context.ts";
import type { TurnEconomics, TurnRequest, TurnRequestTools, TurnStreamChunk } from "../contract/results.ts";
import { resultUsageFacts } from "../substrate/result-usage.ts";

/** The runner's `ChatResult.events` → the domain stream's out-of-band chunks (D41 no-silent-degrade, the READ
 *  end). The bridge CARRIES every event; it translates none — chat owns its bus vocabulary, so the
 *  infra→`ChatWarningCode` narrowing lives in the domain (`engine.ts` `toChatWarning`), the mirror of the
 *  IMAGE role's hop where compose hands the domain a narrowed infra code and
 *  `domain/chat/verbs/generate-image.ts` does the re-map. Extracted so the bridge body stays under the
 *  cognitive-complexity cap.
 *
 *  A `warning` rides as its own chunk, deduped here because one runner can repeat a code within a single result;
 *  the pipeline dedupes again across recursion depths. Every other kind rides raw as a `runner_event` chunk, and
 *  its readers are the engine's: `emitCapabilityDropWarnings` turns a refusal, a billed-model change and a denied
 *  tool into room notices, and `captureTurnOutcome` puts every runner event on the wire-outcome record. The
 *  runner's diagnostics (compaction, retries, activity status, rate limits, auth state) reach that record and, while the
 *  turn runs, the pending row's live status (`watchProviderWait`); none of them is a room notice. */
function outOfBandChunks(events: readonly ChatEvent[]): TurnStreamChunk[] {
  const seen = new Map<string, TurnStreamChunk>();
  const carried: TurnStreamChunk[] = [];
  for (const event of events) {
    switch (event.kind) {
      case "warning": {
        const { kind: _kind, at: _at, ...warning } = event;
        // KEYED ON THE WHOLE WARNING, not on the code alone: with the drop's structured half carried
        // through, two DIFFERENT dropped knobs share the `sampling_knob_dropped` code and are two distinct
        // degrades — a code-keyed dedupe would silently pick one and lie about the other. Identical repeats
        // (the same runner re-raising the same drop) still collapse to one.
        seen.set(JSON.stringify(warning), { kind: "warning", ...warning });
        break;
      }
      case "refusal":
      case "model_downgrade":
      case "permission_leak":
      case "compaction":
      case "api_retry":
      case "rate_limit":
      case "status":
      case "auth_status":
        carried.push({ kind: "runner_event", event });
        break;
      default:
        assertNeverEvent(event);
    }
  }
  return [...seen.values(), ...carried];
}

function assertNeverEvent(event: never): never {
  throw new Error(`provider bridge: unhandled ChatEvent ${JSON.stringify(event)}`);
}

const FRESH_RESPONSE_BY_KIND: Readonly<Record<TurnRequest["kind"], boolean>> = {
  send: false,
  swipe: true,
  continue: true,
  generate: true,
  impersonate: true,
  auto: true,
  force: true,
};

// The tools a request sends: the lists its ask holds, the ones its route weighed, beside the request's execute path.
function sentTools(req: TurnRequest, tools: TurnRequestTools): ChatTurnTools {
  return {
    ...(tools.offer === undefined ? {} : { offer: { ...tools.offer, definitions: req.ask.tools } }),
    ...(tools.terminal === true ? { terminal: req.ask.terminal } : {}),
  };
}

/** The domain {@link TurnRequest} → the BACKEND-NEUTRAL {@link ChatTurnInput}. No wire branch lives here: how
 *  the history and the tools reach a backend (Agent SDK seed frames + an MCP server, or a history array + a
 *  `tools[]` declaration) is `@orb/inference`'s `toChatRequest` (D177). What
 *  stays is this seam's own concern — the deployment's cache-depth FLOOR, layered onto SHAPE's depth. */
function chatTurnInputOf(args: { readonly req: TurnRequest; readonly onDelta: ModelDeltaSink; readonly promptCacheMinDepth: number }): ChatTurnInput {
  const { req, onDelta } = args;
  return {
    // The WHOLE resolved connection rides the request (§8.4-3): provider row, credential, folded features,
    // extras and capability — the runtime picks the wire off it; nothing here re-derives a routing fact.
    connection: req.connection,
    onObservedResult: req.onObservedResult,
    onRouteChosen: req.onRouteChosen,
    params: req.ask.params,
    responseCache: FRESH_RESPONSE_BY_KIND[req.kind] ? { enabled: false, refresh: false } : undefined,
    attachmentQuality: req.attachmentQuality,
    systemPrompt: { static: req.prompt.static, dynamic: req.prompt.dynamic },
    // Carried so the wire-capture sink keys the recorded body by chat (the debug endpoint's `chatId` filter),
    // and so the stateful backend keys its resume cache by it.
    chatId: req.chatId,
    history: req.history,
    // The cache breakpoint DEPTH (role switches from the end — `backends/wire/cache-control.ts` owns the axis).
    // SHAPE computes the turn's MINIMUM SAFE depth and returns nothing at all when the stable prefix is
    // disrupted; the admin knob is a FLOOR layered on top, so it can only push the breakpoint DEEPER (more of
    // the tail kept volatile), never shallower — a shallower breakpoint pins bytes that change every turn, which
    // is a guaranteed wasted cache write, not a preference. SHAPE's abort therefore stays absolute: no safe depth
    // ⇒ no breakpoint, whatever the knob says.
    cacheBreakpointDepth: req.cacheBreakpointFromEnd === null ? undefined : Math.max(req.cacheBreakpointFromEnd, args.promptCacheMinDepth),
    ...(req.tools !== undefined ? { tools: sentTools(req, req.tools) } : {}),
    ...(req.responseFormat !== undefined ? { responseFormat: req.responseFormat } : {}),
    ...(req.reasoningTags !== undefined ? { reasoningTags: req.reasoningTags } : {}),
    ...(req.prefillReasoning !== undefined ? { prefillReasoning: req.prefillReasoning } : {}),
    ...(req.slopAllowNames !== undefined ? { slopAllowNames: req.slopAllowNames } : {}),
    onDelta,
    ...(req.onRunnerEvent === undefined ? {} : { onEvent: runnerEventsOf(req.onRunnerEvent) }),
    signal: req.signal,
  };
}

/** The live half of the runner's events: a `warning` is not a runner event, and its notice rides the settled result. */
function runnerEventsOf(onRunnerEvent: (event: ChatRunnerEvent) => void): (event: ChatEvent) => void {
  return (event): void => {
    if (event.kind !== "warning") {
      onRunnerEvent(event);
    }
  };
}

// What the result recorded about its reply text: its signatures, its cited sources and the phrase ban's cuts, each
// absent when the result carries none.
function replyRecordsOf(result: ChatResult): Pick<TurnEconomics, "textSignatures" | "sources" | "wordCuts"> {
  return {
    ...(result.textSignatures === undefined ? {} : { textSignatures: result.textSignatures }),
    ...(result.sources === undefined ? {} : { sources: result.sources }),
    ...(result.wordCuts === undefined ? {} : { wordCuts: result.wordCuts }),
  };
}

/** Accepts only an empty rest, so `finalTurnChunk` compiles only while it names every `ChatResult` field. */
function noUnrouted(_rest: Record<string, never>): void {
  // The check is the parameter's type.
}

/** The terminal `final` chunk: the infra {@link ChatResult} folded onto the domain's committed economics. */
function finalTurnChunk(req: TurnRequest, result: ChatResult): TurnStreamChunk {
  // Every `ChatResult` field is named: carried below, read through `replyRecordsOf` or `resultUsageFacts`, or left on the
  // runner's own record. A field added to `ChatResult` lands in `unrouted` and fails `tsc` until it is ruled here.
  const {
    reply,
    reasoning,
    usage,
    reasoningRedacted,
    appliedEffort,
    requestIds,
    systemFingerprint,
    rateLimit,
    providerMetadata,
    toolCalls,
    images,
    reasoningParts,
    providerItems,
    logprobs,
    // read by `replyRecordsOf`
    textSignatures: _textSignatures,
    sources: _sources,
    wordCuts: _wordCuts,
    // read by `resultUsageFacts`
    numTurns: _numTurns,
    ttftMs: _ttftMs,
    finishReason: _finishReason,
    stopReason: _stopReason,
    terminalReason: _terminalReason,
    generationId: _generationId,
    // the observation leg reads the call's API time; the status and the event log stay on the runner's record
    durationApiMs: _durationApiMs,
    apiErrorStatus: _apiErrorStatus,
    events: _events,
    ...unrouted
  } = result;
  noUnrouted(unrouted);
  return {
    kind: "final",
    economics: {
      content: reply,
      reasoning: reasoning || null,
      model: req.connection.model,
      // ATTRIBUTION (§5.3b): the provider REGISTRY id and the connection row that generated this swipe —
      // denormalised on purpose so a read outlives an edited or deleted connection.
      provider: req.connection.provider.id,
      connectionId: req.connection.connectionId,
      servedModel: usage.servedModel,
      tokenDetails: usage.tokenDetails,
      ...(usage.responseCache === undefined ? {} : { responseCache: usage.responseCache }),
      tokensIn: usage.tokensIn,
      tokensOut: usage.tokensOut,
      cacheReadTokens: usage.cacheReadTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      reasoningTokens: usage.reasoningTokens,
      reasoningTokenProvenance: usage.reasoningTokenProvenance,
      contextWindow: usage.contextWindow,
      costUsd: usage.costUsd,
      costProvenance: usage.costProvenance,
      costDetails: usage.costDetails,
      ...replyRecordsOf(result),
      maxOutputTokens: usage.maxOutputTokens,
      ...resultUsageFacts(result),
      // The APPLIED effort the wire reported — never `req.intent.effort`, which a transport may
      // have dropped or a mandatory clamp raised; the requested value already rides `params`.
      reasoningEffort: appliedEffort,
      requestIds,
      systemFingerprint: systemFingerprint ?? null,
      reasoningRedacted,
      // A plain allowance is the common case and says nothing a reader needs; only a warned or refused turn keeps its reset.
      rateLimit: rateLimit === null || rateLimit.status === "allowed" ? null : { status: rateLimit.status, resetsAt: rateLimit.resetsAt ?? null },
      // §5.3c class 3 — the per-wire sidecar, already NARROWED by the runtime to the closed union
      // (`backends/wire/provider-metadata.ts`). This seam carries it and decides nothing about its shape: the
      // per-vendor spelling is backend knowledge, and re-deriving it here would put provider shape above the
      // package boundary. Absent when the wire reported nothing.
      ...(providerMetadata !== undefined ? { providerMetadata } : {}),
      toolCalls,
      // §6.7: the pictures a modalities-capable chat model emitted inside this completion, forwarded RAW.
      // The engine owns materialize + CAS store (the bytes must land under the room HOST, which this seam
      // does not know) and the span emission; carrying them is all this bridge may honestly do.
      ...(images !== undefined ? { replyImages: images } : {}),
      // §8.8: the depth's replayable thinking, carried across the seam so the engine's tool loop can hand it
      // back on the next leg, and stored on the variant (`reasoning_parts`) for the assembly to read back. The
      // wire produced them honestly (never gated on the carry knob) — WHETHER they ride back is the pipeline's
      // decision, off the one funnel answer. This spread is the field's ONE writer: the `reasoningParts: … ??
      // null` this chunk used to carry above was the same field spelled a second way, disagreeing only on a
      // turn that produced none.
      ...(reasoningParts !== undefined ? { reasoningParts } : {}),
      // Stored on the variant (`provider_items`) and sent back on a later turn by a route that takes them.
      ...(providerItems !== undefined ? { providerItems } : {}),
      ...(logprobs !== undefined ? { logprobs } : {}),
    },
  };
}

/** A PUSH→PULL adapter: the infra runner reports progress by callback (`onDelta`) and completion by promise,
 *  while the chat role consumes an AsyncIterable. The pump buffers pushed chunks and parks the consumer on a
 *  one-shot arrival promise while the buffer is empty, so no delta is dropped between two `next()` calls and a
 *  slow consumer never blocks the producer. `fail` is terminal and rethrows into the consumer AFTER the
 *  already-buffered chunks drain (a mid-stream failure must not swallow the text the user already saw). */
function createChunkPump<T>(): {
  readonly push: (...chunks: readonly T[]) => void;
  readonly close: () => void;
  readonly fail: (err: unknown) => void;
  readonly drain: () => AsyncGenerator<T>;
} {
  const queue: T[] = [];
  let done = false;
  // BOXED, not a bare `unknown`: a rejection value is compared for PRESENCE, and `null`/`undefined` are
  // legal rejection values. The box makes "a failure was recorded" a different question from "the failure
  // is truthy" — the pre-extraction inline pump answered the second and silently ended the stream instead
  // of rethrowing when a runner rejected with a nullish value.
  let failure: { readonly err: unknown } | null = null;
  let notify: (() => void) | null = null;
  const wake = (): void => {
    notify?.();
    notify = null;
  };
  const push = (...chunks: readonly T[]): void => {
    queue.push(...chunks);
    wake();
  };
  const close = (): void => {
    done = true;
    wake();
  };
  const fail = (err: unknown): void => {
    failure = { err };
    done = true;
    wake();
  };
  async function* drain(): AsyncGenerator<T> {
    while (true) {
      if (queue.length > 0) {
        yield queue.shift() as T;
        continue;
      }
      if (done) {
        if (failure !== null) {
          throw failure.err;
        }
        return;
      }
      const arrival = Promise.withResolvers<void>();
      notify = arrival.resolve;
      await arrival.promise;
    }
  }
  return { push, close, fail, drain };
}

/** The domain→infra turn bridge: maps a domain {@link TurnRequest} to the neutral turn and through `toChatRequest`
 *  to the infra {@link ChatRequest} (the per-wire delivery of history and tools is inference's; this seam adds the
 *  admin cache-depth floor), runs it through the injected infra `runChatTurn`, and adapts its
 *  Promise+onDelta shape back onto the chat role's streaming AsyncIterable. Extracted so the four-layer
 *  fidelity harness drives THIS real mapping (injecting only the leaf infra surface), not a facsimile. */
export function createRunChatTurnBridge(deps: {
  readonly runChatTurn: ProviderExecutor["runChatTurn"];
  /** The deployment's prompt-cache depth FLOOR (`AppSettings.promptCacheMinDepth`, Settings › Admin › System
   *  tuning) — read PER TURN so an admin flip governs the next request with no restart (the D126 thunk
   *  precedent). Optional: absent reads as the born-in-DB floor 0, which is `Math.max`'s identity, so a
   *  harness that omits it produces byte-identical wire bodies. */
  readonly promptCacheMinDepth?: PromptCacheMinDepthOp;
}): (req: TurnRequest) => AsyncIterable<TurnStreamChunk> {
  return async function* runChatTurn(req: TurnRequest): AsyncIterable<TurnStreamChunk> {
    const pump = createChunkPump<TurnStreamChunk>();
    const onDelta: ModelDeltaSink = (delta) => {
      pump.push({ kind: delta.kind, text: delta.text });
    };

    // The wire SHAPE is `@orb/inference`'s to decide off the connection's own `api` (validated ∈ the provider's
    // `apis` on write and at resolve, §7.3) — including the refusal of a chat row with no chat api.
    const chatReq = toChatRequest(chatTurnInputOf({ req, onDelta, promptCacheMinDepth: deps.promptCacheMinDepth?.() ?? 0 }));

    // the `.catch` below hands the rejection to `pump.fail`, which
    // stores it in `createChunkPump`'s `failure` box; `pump.drain()` rethrows it (`throw failure.err`) to the consumer of
    // `yield* pump.drain()`. Ends if `drain` stops rethrowing the recorded failure.
    void deps
      .runChatTurn(chatReq)
      .then((result) => {
        // BEFORE the terminal `final` (which ends the drain): the turn's warnings and runner events.
        pump.push(...outOfBandChunks(result.events), finalTurnChunk(req, result));
        pump.close();
      })
      .catch((err: unknown) => {
        pump.fail(err);
      });

    yield* pump.drain();
  };
}
