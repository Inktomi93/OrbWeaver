// The provider-agnostic failure surface every task dispatcher and backend maps its errors onto. ONE error
// class across every task so a consumer catches a single type regardless of which backend threw.
//
// SECURITY: a failure's message, its free-text fields (`detail`, `requestId`, an image refusal's message) and its cause
// take only the scrubbed brands of `./scrubbed.ts`, so a failure built from provider text that skipped the scrubber fails
// `tsc`. A cause is a typed failure or a thrown value the scrubber rebuilt, never a raw provider value: a log serializer
// prints any cause with a string `message`.

import type { ImageRefusalCause, ServerFactFix, UncomposableTurn, WireSchemaViolation } from "@orb/contracts/inference";
import type { SummarizeResultItem } from "@orb/contracts/providers";
import type { ModelId } from "@orb/kit/ids";
import type { AgentSdkTerminalReason } from "./agent-sdk-native.ts";
import type { AgentSdkSessionId } from "./identity.ts";
import type { ScrubbedError, ScrubbedText } from "./scrubbed.ts";
import { ownText } from "./scrubbed.ts";

/** The terminal reason an agent-sdk turn that ended with no result frame carries: the app's own word, since the runtime
 *  reported none. */
export const STREAM_TRUNCATED_REASON = "stream_truncated";

/** Why an agent-sdk turn ended: a reason the runtime reports, or the app's own for a stream that ended without one. */
export type ProviderTerminalReason = AgentSdkTerminalReason | typeof STREAM_TRUNCATED_REASON;

declare const providerScrubSet: unique symbol;

/** The by-value scrub set an HTTP boundary hands the error classifier: a `readonly string[]` with a phantom
 *  brand, so it flows INTO every plain-array consumer while nothing flows into it. The brand makes "no
 *  scrub" UNWRITABLE BY ACCIDENT: `providerErrorFromHttp`'s message reaches a DURABLE sink (the revoke trail),
 *  and a runner that forgets the scrub set would otherwise ship an unscrubbed upstream message there with no
 *  compile-time tell. Producers: `resolvedScrubSet` and `NO_PROVIDER_SECRETS` in `sanitize.ts`. */
export type ProviderScrubSet = readonly string[] & { readonly [providerScrubSet]: true };

/** The normalized failure kinds. */
export const PROVIDER_ERROR_KINDS = [
  "rate_limit",
  "auth_failed",
  "billing",
  // The provider's CONTENT-moderation layer blocked the prompt — distinct from `auth_failed` (a bad key).
  "moderation",
  // The MODEL declined — a 200 carrying the vendor's `refusal` field instead of schema-shaped content.
  "refused",
  // Policy denied this (a background task on a row without `allowBackground`, a task the row cannot serve).
  "forbidden",
  // A structurally-invalid request OR a structurally-invalid response (a misaligned embedding payload, a vector width
  // that contradicts the request). Both halves are non-retryable: the shape disagreement is deterministic, so a retry
  // re-buys the same refusal.
  "invalid",
  "model_unavailable",
  "server",
  // The stream ENDED mid-turn: no finish part arrived, or a tool call's arguments never reached their terminal
  // `tool-call` part. A recoverable transport cut, not a provider that refused the request — the caller may resend
  // the same request once. Distinct from `max_output`, which is a reply the model finished writing under its cap.
  "truncated",
  // The reply reached its output cap before writing any text; a capped reply WITH text is returned truncated.
  "max_output",
  // The provider refused the prompt as past the model's context window. Distinct from `invalid`: the host can fix it
  // by sending less (a compaction), where a malformed request is the host's own shape bug.
  "context_overflow",
  // No route the connection offers can compose the turn: its axes collide there, or a planner refused one. Deterministic,
  // so never retried, and never evidence against the key; the user fixes it on the connection or the preset.
  "uncomposable",
  "aborted",
  "unknown",
] as const;
export type ProviderErrorKind = (typeof PROVIDER_ERROR_KINDS)[number];

/** Whether a retry of a failure could succeed: `never` and `always` are fixed by the kind, `per-case` is the producer's
 *  call (a hard rate-limit block, a sleeping server that did not wake, a body past its bound). */
const RETRY_POLICIES = ["never", "always", "per-case"] as const;
type RetryPolicy = (typeof RETRY_POLICIES)[number];

// The one retry policy per kind: `ProviderErrorClass` derives from it, so a producer cannot mint a fixed kind with the
// other answer, and `retryRefused` reads it.
const PROVIDER_ERROR_RETRY = {
  ["rate_limit"]: "per-case",
  ["auth_failed"]: "never",
  billing: "never",
  moderation: "never",
  refused: "never",
  forbidden: "never",
  invalid: "never",
  ["model_unavailable"]: "per-case",
  server: "per-case",
  truncated: "always",
  ["max_output"]: "never",
  ["context_overflow"]: "never",
  uncomposable: "never",
  aborted: "never",
  unknown: "never",
} as const satisfies Record<ProviderErrorKind, RetryPolicy>;

// The answer a fixed policy gives; `per-case` takes the producer's.
type RetryableUnder<P extends RetryPolicy> = { never: false; always: true; ["per-case"]: boolean }[P];

/** A failure's kind with the retry answer its policy allows: `false` or `true` where the kind fixes it, either where it
 *  does not. A pair read off a held error's two fields does not fit, so {@link ProviderError.carried} is the one source
 *  a re-mint copies the pair from. */
export type ProviderErrorClass = {
  readonly [K in ProviderErrorKind]: { readonly kind: K; readonly retryable: RetryableUnder<(typeof PROVIDER_ERROR_RETRY)[K]> };
}[ProviderErrorKind];

type PerCaseKind = { [K in ProviderErrorKind]: (typeof PROVIDER_ERROR_RETRY)[K] extends "per-case" ? K : never }[ProviderErrorKind];

function retryIsPerCase(error: ProviderErrorClass): error is Extract<ProviderErrorClass, { readonly kind: PerCaseKind }> {
  return PROVIDER_ERROR_RETRY[error.kind] === "per-case";
}

/** The class with no retry, where its producer decides one: a vendor that says not to retry, or a runtime that retries in
 *  vain. A kind whose policy fixes the answer keeps it. */
export function retryRefused(error: ProviderErrorClass): ProviderErrorClass {
  return retryIsPerCase(error) ? { ...error, retryable: false } : error;
}

/** The `invalid` detail of a structured schema the planner or the provider refused; `violations` say why. */
export const SCHEMA_REJECTED_DETAIL = "schema_rejected";

/** One reason the image planner refused a request: the rule, and its sentence. */
export interface ImageRefusalReason {
  readonly cause: ImageRefusalCause;
  readonly message: ScrubbedText;
}

/** What a failure may keep as its cause: a typed failure, or a thrown value the scrubber rebuilt. */
export type FailureCause = ProviderError | ScrubbedError;

/** What a failure carries beside its class, its message and its cause. */
interface ProviderErrorDetail {
  /** Epoch-ms at which a rate-limit window resets, when the provider reports it. */
  readonly resetsAt?: number | undefined;
  readonly apiErrorStatus?: number | undefined;
  readonly model?: ModelId | undefined;
  /** The terminal reason this failure was classified from. */
  readonly terminalReason?: ProviderTerminalReason | undefined;
  /** The specific SDK code the classification narrowed from (`oauth_org_not_allowed` under `auth_failed`). */
  readonly detail?: ScrubbedText | undefined;
  /** The backend-internal session this failure occurred on (the agent-sdk resume-cache id) — provenance only. */
  readonly sessionId?: AgentSdkSessionId | undefined;
  /** The upstream request/generation id, when the response exposes one. */
  readonly requestId?: ScrubbedText | undefined;
  /** An `invalid` embed whose vector width is not the width the connection states: the caller can say both
   *  numbers instead of reading them out of the message. */
  readonly width?: VectorWidthMismatch | undefined;
  /** A structured request the plan or the provider refused (`detail: "schema_rejected"`): every reason, as data. */
  readonly violations?: readonly WireSchemaViolation[] | undefined;
  /** An image request the planner refused (`invalid`): every rule that refused it, so a caller reads which one
   *  instead of parsing the joined message. */
  readonly imageRefusals?: readonly ImageRefusalReason[] | undefined;
  /** A failed summarize or structured batch: the items that finished before it stopped, by input index. A hole
   *  is an item that failed or never started, so a caller re-sends only those. */
  readonly partialItems?: readonly (SummarizeResultItem | undefined)[] | undefined;
  /** An `uncomposable` turn: the pinned route, the route `auto` would carry it on and the rows that collided, so a
   *  caller words the refusal and offers the switch as data instead of reading the message. */
  readonly uncomposable?: UncomposableTurn | undefined;
  /** A request the server refused for a fact about itself, read from a structured refusal: the fix a caller offers to
   *  save on the connection. */
  readonly serverFact?: ServerFactFix | undefined;
}

export type ProviderErrorInit = ProviderErrorClass &
  ProviderErrorDetail & {
    /** Operator-facing, secret-free description. */
    readonly message: ScrubbedText;
    readonly cause?: FailureCause | undefined;
  };

/** Every field a failure carries as constructor input, but its message and cause: its class, and each detail field
 *  present, even when `undefined`. */
export type CarriedProviderError = ProviderErrorClass & { readonly [K in keyof ProviderErrorDetail]-?: ProviderErrorDetail[K] };

// The class of an init, without the rest of it: a rest of the discriminated union keeps each member's own pair, where a
// pair read field by field would not. A detail field the list misses stays in the rest and fails the `satisfies`.
function classOf(init: ProviderErrorInit): ProviderErrorClass {
  const {
    message: _message,
    cause: _cause,
    resetsAt: _resetsAt,
    apiErrorStatus: _apiErrorStatus,
    model: _model,
    terminalReason: _terminalReason,
    detail: _detail,
    sessionId: _sessionId,
    requestId: _requestId,
    width: _width,
    violations: _violations,
    imageRefusals: _imageRefusals,
    partialItems: _partialItems,
    uncomposable: _uncomposable,
    serverFact: _serverFact,
    ...failureClass
  } = init;
  return failureClass satisfies { readonly [K in Exclude<keyof typeof failureClass, keyof ProviderErrorClass>]: never };
}

/** The width a connection states for its vectors, and the width the model actually returned. */
export interface VectorWidthMismatch {
  readonly stated: number;
  readonly measured: number;
}

export class ProviderError extends Error {
  // Narrowed to what the constructor admits, so a re-mint passes the held text on as the brand it was built from.
  declare readonly message: ScrubbedText;
  declare readonly cause: FailureCause | undefined;
  readonly kind: ProviderErrorKind;
  readonly retryable: boolean;
  readonly resetsAt: number | undefined;
  readonly apiErrorStatus: number | undefined;
  readonly model: ModelId | undefined;
  readonly terminalReason: ProviderTerminalReason | undefined;
  readonly detail: ScrubbedText | undefined;
  readonly sessionId: AgentSdkSessionId | undefined;
  readonly requestId: ScrubbedText | undefined;
  readonly width: VectorWidthMismatch | undefined;
  readonly violations: readonly WireSchemaViolation[] | undefined;
  readonly imageRefusals: readonly ImageRefusalReason[] | undefined;
  readonly uncomposable: UncomposableTurn | undefined;
  readonly serverFact: ServerFactFix | undefined;
  // A private field, never an own enumerable property: an error serializer copies every enumerable field, and an
  // item's text is model output that must not reach a log line.
  readonly #partialItems: readonly (SummarizeResultItem | undefined)[] | undefined;
  readonly #class: ProviderErrorClass;

  constructor(init: ProviderErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = "ProviderError";
    this.#class = classOf(init);
    this.kind = this.#class.kind;
    // The kind's policy answers a fixed kind; the producer answers only a per-case one.
    this.retryable = this.#class.retryable;
    this.resetsAt = init.resetsAt;
    this.apiErrorStatus = init.apiErrorStatus;
    this.model = init.model;
    this.terminalReason = init.terminalReason;
    this.detail = init.detail;
    this.sessionId = init.sessionId;
    this.requestId = init.requestId;
    this.width = init.width;
    this.violations = init.violations;
    this.imageRefusals = init.imageRefusals;
    this.uncomposable = init.uncomposable;
    this.serverFact = init.serverFact;
    this.#partialItems = init.partialItems;
  }

  /** {@link ProviderErrorDetail.partialItems}: read only by a caller re-sending a failed batch. */
  get partialItems(): readonly (SummarizeResultItem | undefined)[] | undefined {
    return this.#partialItems;
  }

  /** Every carried field as its own log key, from the one {@link carried} list. */
  toLog(): Record<string, unknown> {
    const { partialItems, ...fields } = this.carried();
    // The count only: an item's text is model output, never a log field.
    const logged = { ...fields, message: this.message, partialItems: partialItems?.filter((item) => item !== undefined).length };
    return Object.fromEntries(Object.entries(logged).filter(([, value]) => value !== undefined));
  }

  /** Re-frame under a NEW message carrying EVERY classification/provenance field forward — THE ONE re-mint
   *  helper, because a hand-rolled `new ProviderError({ kind, retryable, message })` silently destroys
   *  `resetsAt`, `apiErrorStatus`, `model`, `requestId`, and a dropped field looks like a provider that never
   *  sent one. */
  rewrap(message: ScrubbedText): ProviderError {
    return new ProviderError({ ...this.carried(), message, cause: this });
  }

  /** The same failure, carrying the items its batch finished. Not a re-frame: the message and cause stay as they
   *  were, so a logged chain does not repeat the message. */
  withPartialItems(partialItems: readonly (SummarizeResultItem | undefined)[]): ProviderError {
    const failure = new ProviderError({
      ...this.carried(),
      message: this.message,
      partialItems,
      ...(this.cause !== undefined ? { cause: this.cause } : {}),
    });
    Object.defineProperty(failure, "stack", { value: this.stack, configurable: true, writable: true });
    return failure;
  }

  /** Every field this error carries as constructor input, but its message and cause chain. The one list `toLog`, the
   *  re-mint helpers and the local-light worker boundary read; its type is total over {@link ProviderErrorDetail}, so
   *  a field added there fails `tsc` here until it is read, and its class is the pair this error was minted with, the
   *  one kind and retry answer a re-mint can copy. */
  carried(): CarriedProviderError {
    return {
      ...this.#class,
      resetsAt: this.resetsAt,
      apiErrorStatus: this.apiErrorStatus,
      model: this.model,
      terminalReason: this.terminalReason,
      detail: this.detail,
      sessionId: this.sessionId,
      requestId: this.requestId,
      width: this.width,
      violations: this.violations,
      imageRefusals: this.imageRefusals,
      partialItems: this.#partialItems,
      uncomposable: this.uncomposable,
      serverFact: this.serverFact,
    };
  }
}

/** Compile-time exhaustiveness guard for the closed axes — a member a switch does not handle makes this
 *  argument non-`never`, a `tsc` error. */
export function assertNever(_value: never, where: ScrubbedText): never {
  // The member is not quoted: past the type, it is whatever the wire or the SDK handed over.
  throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${where}: unhandled member` });
}
