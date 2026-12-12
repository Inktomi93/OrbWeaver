import type { CacheTokenField, ChatApi, GenerationCapability, ProviderId, Task, TokenUsage, Wire, WireSchemaMode } from "@orb/contracts/inference";
import type { InferenceTurnId, ModelId } from "@orb/kit/ids";
import type { RandomSource } from "@orb/kit/macro";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import type { ProviderError, ProviderErrorKind, ProviderScrubSet } from "./errors.ts";
import type { RateLimitSnapshot } from "./events.ts";
import type { AddSpanEvent, InferenceLog, LogFields, OwnLogFields } from "./runtime.ts";
import type { QuotedFields } from "./sanitize.ts";
import type { ScrubbedText, ScrubbedWarning } from "./scrubbed.ts";

/** A caller signal flattened onto a signal we own — hand `signal` to the provider call, `dispose()` on
 *  settle so a long-lived caller signal doesn't accumulate listeners across calls. */
export interface FlattenedAbort {
  /** OUR signal. Fires when the external one does; its `reason` is always a plain `AbortError`. */
  readonly signal: AbortSignal;
  /** Detach from the external signal (idempotent, safe after abort). */
  readonly dispose: () => void;
}

/** Who answered a failed HTTP call, for {@link providerErrorFromHttp}: the scrub set of what the call carried, the wire
 *  whose structured key codes the body is read for, and the clock a rate limit's `retry-after` is read against. */
export interface HttpAnswerContext {
  readonly secrets: ProviderScrubSet;
  readonly wire: Wire;
  readonly now?: Clock | undefined;
}

/** Structured diagnostic peeled off an HTTP-error chain — safe to put on a log record (sanitized). */
export interface HttpErrorDiagnostic {
  /** Raw upstream response body, sanitized + length-capped. Absent when the chain carries no `body`. */
  readonly body?: ScrubbedText;
  /** Summary of the immediate `.cause` (typically the SDK's zod parse failure), sanitized. */
  readonly cause?: ScrubbedText;
}

/** What a structured call's failure says about its schema, for {@link withSchemaRejection}. */
export interface SchemaRejectionContext {
  readonly log: ProviderLogger;
  readonly model: ModelId;
  readonly mode: WireSchemaMode;
  readonly secrets: ProviderScrubSet;
}

const FETCH_JSON_METHODS = ["GET", "POST"] as const;
// The methods a provider JSON call is sent with: a read, or a body-carrying request.
type FetchJsonMethod = (typeof FETCH_JSON_METHODS)[number];

export interface FetchJsonArgs {
  readonly fetch: typeof fetch;
  readonly url: string;
  readonly method?: FetchJsonMethod | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly body?: unknown;
  /** A multipart body in place of a JSON one; its fields go in insertion order. */
  readonly form?: FormData | undefined;
  readonly signal: AbortSignal;
  /** The literals to scrub from any error text (the bearer, secret-valued headers, key-in-body values). */
  readonly secrets: ProviderScrubSet;
  /** Names the call in error messages (`openrouter credits`, `endpoint models`). */
  readonly label: ScrubbedText;
  /** The wire whose answer this is: a refusal body is read for the structured key codes that wire speaks. */
  readonly wire: Wire;
  /** The status is the answer (a probe's 501 refusal, a 400 naming a missing field): a redirect, a non-2xx and a
   *  body that is not JSON come back as `{ status, json }` with `json` null where it did not parse, never thrown.
   *  Only a request that gets no answer at all throws. */
  readonly answerAnyStatus?: boolean | undefined;
  /** The most of a 2xx body read whole; `SUCCESS_BODY_LIMIT` when unset. */
  readonly successLimit?: number | undefined;
  /** The clock a rate limit's `retry-after` reset is read against, whole or cut off. */
  readonly now: Clock;
}

export interface FetchJsonResult {
  readonly status: number;
  readonly json: unknown;
  /** The answer's headers; absent on a redirect read as an answer. */
  readonly headers?: Headers | undefined;
}

/** The composed idle-abort handle a runner threads through its stream loop. */
export interface IdleAbort {
  /** The composed signal — fires on either the caller's cancel or an idle stall. Pass to `fetch`. */
  readonly signal: AbortSignal;
  /** Call on each received chunk/delta to restart the idle window. */
  readonly reset: () => void;
  /** Abort the composed signal: a failed attempt ends its own request before it settles, so the vendor stops generating
   *  into a socket nobody reads and a redial never runs beside it. */
  readonly abort: (reason: unknown) => void;
  /** Call once the turn settles to clear the timer (no dangling timer on a settled turn). */
  readonly dispose: () => void;
}

/** Per-turn usage sub-object on a `provider.turn` line. All optional so a turn that never reached a result
 *  frame still logs a coherent line. */
export type ProviderTurnUsage = Partial<TokenUsage> & { readonly costUsd?: number };

/** What a logged or captured call names itself by: the chat api a chat call speaks, or the task a task call serves
 *  (`embed`, `imageEmbed`, `rerank`, `generateImage`). Both vocabularies exist already, so no third list of labels. */
export type CallApi = ChatApi | Task;

// The (model × wire-shape) cell the funnel resolved, plus every dropped/ignored knob. Report-only.
interface ProviderCapabilityLog {
  readonly turnId: InferenceTurnId;
  readonly api: CallApi | null;
  readonly providerId: ProviderId;
  readonly requestedModel: ModelId;
  readonly servedModel?: ScrubbedText;
  readonly turns: GenerationCapability["turns"];
  readonly droppedWarnings: readonly ProviderCapabilityDrop[];
}

export interface ProviderLogger {
  /** One line under an event name the provider log names (minted once beside its constant), with fields a log line takes. */
  readonly emit: <const Fields extends LogFields = Record<never, never>>(
    level: ProviderLogLevel,
    event: ScrubbedText,
    fields?: Fields & OwnLogFields<Fields>,
  ) => void;
  readonly cache: (entry: ProviderCacheLog) => void;
  readonly sampling: (entry: ProviderSamplingLog) => void;
  readonly capability: (entry: ProviderCapabilityLog) => void;
  readonly summarizeItem: (entry: ProviderSummarizeItemLog) => void;
  /** The rate-limit headers a turn's response carried: a warning from `allowed_warning` up, else a debug line. */
  readonly rateLimit: (turnId: InferenceTurnId, snapshot: RateLimitSnapshot) => void;
}

/** What a backend remembers of the unmodelled things it has already logged, so one route and key logs once however many
 *  turns repeat it. The backend owns one for its lifetime and it is bounded, so a vendor that varies the names it sends
 *  cannot grow it (`backends/wire/unmodelled-witness.ts` owns the limit). */
export interface WitnessLog {
  /** Whether `id` is new; a new id is remembered. */
  readonly firstSighting: (id: string) => boolean;
}

// One pre-commit retry the policy is about to wait out: which attempt just failed, the sleep that follows, and why.
interface RetryNotice {
  /** The attempt that failed, 1-based. */
  readonly attempt: number;
  /** Total tries including the first. */
  readonly maxAttempts: number;
  readonly delayMs: number;
  readonly error: ProviderError;
}

/** Tuning + injected seams for the retry policy. */
export interface RetryOptions {
  readonly scheduleTimeout: ScheduleOp;
  /** Total tries including the first. */
  readonly maxAttempts?: number;
  /** First backoff sleep (ms). */
  readonly baseMs?: number;
  /** Cap on any single backoff sleep (ms). */
  readonly maxMs?: number;
  /** Caller-cancel that interrupts the backoff sleep (so Stop during a rate-limit wait is prompt). */
  readonly signal: AbortSignal;
  /** Injected jitter RNG in `[0, 1)` — deterministic in tests. */
  readonly random: RandomSource;
  /** The request span's event sink (`provider.retry` / `provider.retry.abandoned`); absent ⇒ no-op. */
  readonly addSpanEvent?: AddSpanEvent;
  /** Called as each backoff sleep begins, so a caller can say the turn is waiting while it waits. */
  readonly onRetry?: (retry: RetryNotice) => void;
  /** Injected clock (epoch-ms) for the `resetsAt`-proximity shortcut. Omit to skip it (pure backoff). */
  readonly now?: Clock;
}

/** One turn's cache placement, as the two hosted wires already count it for their own receipts. */
export interface TurnCacheSpan {
  readonly breakpointsPlaced: number;
  readonly readTokens: number | null;
  readonly writeTokens: number | null;
}

interface ProviderCapabilityDrop {
  readonly code: ScrubbedWarning["code"];
  readonly message: ScrubbedText;
}

// The cache-rot signal: a collapsed hitRatio with a spiked cacheWriteTokens is the re-bill, in one grep.
interface ProviderCacheLog extends Pick<TokenUsage, CacheTokenField> {
  readonly turnId: InferenceTurnId;
  readonly breakpointsPlaced: number;
  readonly breakpointOffsets: readonly number[];
  readonly hitRatio: number | null;
  readonly minCacheTokens: number;
}

// Which sampling knobs survived the funnel: requested vs applied vs dropped-with-reason.
interface ProviderSamplingLog {
  readonly turnId: InferenceTurnId;
  readonly requested: QuotedFields;
  readonly applied: QuotedFields;
  readonly dropped: readonly ProviderSamplingDrop[];
}

// The per-item batch turn for the `summarize` and `structured` tasks, tagged by task so a diagnosis of a structured
// extraction never greps "summarize". Metadata only.
interface ProviderSummarizeItemLog {
  readonly task: Extract<Task, "summarize" | "structured">;
  readonly model: ModelId;
  readonly index: number;
  readonly durationMs: number;
  readonly ok: boolean;
  readonly tokensIn: number | null;
  readonly tokensOut: number | null;
  readonly finishReason: ScrubbedText | null;
  readonly hasResponseFormat: boolean;
  /** Present only on a failed item — the classified error kind (never the message/body). */
  readonly errorKind?: ProviderErrorKind;
}

type ProviderLogLevel = keyof InferenceLog;

interface ProviderSamplingDrop {
  readonly knob: NonNullable<ScrubbedWarning["knob"]> | ScrubbedWarning["code"];
  readonly reason: ScrubbedText;
}
