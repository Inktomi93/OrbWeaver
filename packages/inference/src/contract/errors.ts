// The provider-agnostic failure surface every task dispatcher and backend maps its errors onto. ONE error
// class across every task so a consumer catches a single type regardless of which backend threw.
//
// SECURITY: a `ProviderError.message` is operator-facing and MUST NOT carry key/token material — dispatch
// constructs messages from the task/wire/provider vocabulary only; the wire-level secret scrub
// (`backends/http/sanitize.ts`) is a backend concern.

import type { UncomposableTurn, WireSchemaViolation } from "@orb/contracts/inference";
import type { SummarizeResultItem } from "@orb/contracts/providers";
import type { ModelId } from "@orb/kit/ids";
import type { AgentSdkSessionId } from "./identity.ts";

declare const providerScrubSet: unique symbol;

/** The by-value scrub set an HTTP boundary hands the error classifier: a `readonly string[]` with a phantom
 *  brand, so it flows INTO every plain-array consumer while nothing flows into it. The brand makes "no
 *  scrub" UNWRITABLE BY ACCIDENT: `providerErrorFromHttp`'s message reaches a DURABLE sink (the revoke trail),
 *  and a runner that forgets the scrub set would otherwise ship an unscrubbed upstream message there with no
 *  compile-time tell. Producers: `resolvedScrubSet` and `NO_PROVIDER_SECRETS` in
 *  `backends/http/sanitize.ts`. */
export type ProviderScrubSet = readonly string[] & { readonly [providerScrubSet]: true };

/** The normalized failure kinds. A new kind is a member here + the consumers that branch on it. */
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
  // A structurally-invalid REQUEST (an unwired wire, a backend that lacks the method) OR a structurally-invalid
  // RESPONSE (a misaligned embedding payload, a vector width that contradicts the request). Both halves are
  // NON-RETRYABLE: the shape disagreement is deterministic, so a retry re-buys the same refusal.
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

/** The `invalid` detail of a structured schema the planner or the provider refused; `violations` say why. */
export const SCHEMA_REJECTED_DETAIL = "schema_rejected";

const IMAGE_REFUSAL_CAUSES = ["no-image-wire", "no-image-output", "feature-refused", "ratio-unlisted"] as const;
/** Which planner rule refused an image request. */
export type ImageRefusalCause = (typeof IMAGE_REFUSAL_CAUSES)[number];

/** One reason the image planner refused a request: the rule, and its sentence. */
export interface ImageRefusalReason {
  readonly cause: ImageRefusalCause;
  readonly message: string;
}

export interface ProviderErrorInit {
  readonly kind: ProviderErrorKind;
  /** Whether a retry could plausibly succeed (rate_limit/server → true; forbidden/invalid → false). */
  readonly retryable: boolean;
  /** Operator-facing, secret-free description. */
  readonly message: string;
  /** Epoch-ms at which a rate-limit window resets, when the provider reports it. */
  readonly resetsAt?: number;
  readonly apiErrorStatus?: number;
  readonly model?: ModelId;
  /** The RAW backend terminal/subtype string this failure was classified from — string-only provenance. */
  readonly terminalReason?: string;
  /** The specific SDK code the classification narrowed from (`oauth_org_not_allowed` under `auth_failed`). */
  readonly detail?: string;
  /** The backend-internal session this failure occurred on (the agent-sdk resume-cache id) — provenance only. */
  readonly sessionId?: AgentSdkSessionId;
  /** The upstream request/generation id, when the response exposes one. */
  readonly requestId?: string;
  /** An `invalid` embed whose vector width is not the width the connection states: the caller can say both
   *  numbers instead of reading them out of the message. */
  readonly width?: VectorWidthMismatch;
  /** A structured request the plan or the provider refused (`detail: "schema_rejected"`): every reason, as data. */
  readonly violations?: readonly WireSchemaViolation[];
  /** An image request the planner refused (`invalid`): every rule that refused it, so a caller reads which one
   *  instead of parsing the joined message. */
  readonly imageRefusals?: readonly ImageRefusalReason[];
  /** A failed summarize or structured batch: the items that finished before it stopped, by input index. A hole
   *  is an item that failed or never started, so a caller re-sends only those. */
  readonly partialItems?: readonly (SummarizeResultItem | undefined)[];
  /** An `uncomposable` turn: the pinned route, the route `auto` would carry it on and the rows that collided, so a
   *  caller words the refusal and offers the switch as data instead of reading the message. */
  readonly uncomposable?: UncomposableTurn;
  readonly cause?: unknown;
}

/** The width a connection states for its vectors, and the width the model actually returned. */
export interface VectorWidthMismatch {
  readonly stated: number;
  readonly measured: number;
}

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly retryable: boolean;
  readonly resetsAt: number | undefined;
  readonly apiErrorStatus: number | undefined;
  readonly model: ModelId | undefined;
  readonly terminalReason: string | undefined;
  readonly detail: string | undefined;
  readonly sessionId: AgentSdkSessionId | undefined;
  readonly requestId: string | undefined;
  readonly width: VectorWidthMismatch | undefined;
  readonly violations: readonly WireSchemaViolation[] | undefined;
  readonly imageRefusals: readonly ImageRefusalReason[] | undefined;
  readonly uncomposable: UncomposableTurn | undefined;
  // A private field, never an own enumerable property: an error serializer copies every enumerable field, and an
  // item's text is model output that must not reach a log line.
  readonly #partialItems: readonly (SummarizeResultItem | undefined)[] | undefined;

  constructor(init: ProviderErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = "ProviderError";
    this.kind = init.kind;
    this.retryable = init.retryable;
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
    this.#partialItems = init.partialItems;
  }

  /** {@link ProviderErrorInit.partialItems}: read only by a caller re-sending a failed batch. */
  get partialItems(): readonly (SummarizeResultItem | undefined)[] | undefined {
    return this.#partialItems;
  }

  /** Every carried field as its own log key. A field added to {@link ProviderErrorInit} MUST be mirrored
   *  here AND in {@link rewrap}; `tests/inference/contract/provider-error-carriers.test.ts` fails when one is missed. */
  toLog(): Record<string, unknown> {
    return {
      kind: this.kind,
      retryable: this.retryable,
      message: this.message,
      ...(this.model !== undefined ? { model: this.model } : {}),
      ...(this.terminalReason !== undefined ? { terminalReason: this.terminalReason } : {}),
      ...(this.detail !== undefined ? { detail: this.detail } : {}),
      ...(this.resetsAt !== undefined ? { resetsAt: this.resetsAt } : {}),
      ...(this.apiErrorStatus !== undefined ? { apiErrorStatus: this.apiErrorStatus } : {}),
      ...(this.sessionId !== undefined ? { sessionId: this.sessionId } : {}),
      ...(this.requestId !== undefined ? { requestId: this.requestId } : {}),
      ...(this.width !== undefined ? { width: this.width } : {}),
      ...(this.violations !== undefined ? { violations: this.violations } : {}),
      ...(this.imageRefusals !== undefined ? { imageRefusals: this.imageRefusals } : {}),
      ...(this.uncomposable !== undefined ? { uncomposable: this.uncomposable } : {}),
      // The count only: an item's text is model output, never a log field.
      ...(this.partialItems !== undefined ? { partialItems: this.partialItems.filter((item) => item !== undefined).length } : {}),
    };
  }

  /** Re-frame under a NEW message carrying EVERY classification/provenance field forward — THE ONE re-mint
   *  helper, because a hand-rolled `new ProviderError({ kind, retryable, message })` silently destroys
   *  `resetsAt`, `apiErrorStatus`, `model`, `requestId`, and a dropped field looks like a provider that never
   *  sent one. */
  rewrap(message: string): ProviderError {
    return new ProviderError({ ...this.#carried(), message, ...this.#partialOf(this.#partialItems), cause: this });
  }

  /** The same failure, carrying the items its batch finished. Not a re-frame: the message and cause stay as they
   *  were, so a logged chain does not repeat the message. */
  withPartialItems(partialItems: readonly (SummarizeResultItem | undefined)[]): ProviderError {
    const failure = new ProviderError({
      ...this.#carried(),
      message: this.message,
      ...this.#partialOf(partialItems),
      ...(this.cause !== undefined ? { cause: this.cause } : {}),
    });
    Object.defineProperty(failure, "stack", { value: this.stack, configurable: true, writable: true });
    return failure;
  }

  #partialOf(partialItems: ProviderErrorInit["partialItems"]): Pick<ProviderErrorInit, "partialItems"> {
    return partialItems !== undefined ? { partialItems } : {};
  }

  #carried(): Omit<ProviderErrorInit, "message" | "partialItems" | "cause"> {
    return {
      kind: this.kind,
      retryable: this.retryable,
      ...(this.resetsAt !== undefined ? { resetsAt: this.resetsAt } : {}),
      ...(this.apiErrorStatus !== undefined ? { apiErrorStatus: this.apiErrorStatus } : {}),
      ...(this.model !== undefined ? { model: this.model } : {}),
      ...(this.terminalReason !== undefined ? { terminalReason: this.terminalReason } : {}),
      ...(this.detail !== undefined ? { detail: this.detail } : {}),
      ...(this.sessionId !== undefined ? { sessionId: this.sessionId } : {}),
      ...(this.requestId !== undefined ? { requestId: this.requestId } : {}),
      ...(this.width !== undefined ? { width: this.width } : {}),
      ...(this.violations !== undefined ? { violations: this.violations } : {}),
      ...(this.imageRefusals !== undefined ? { imageRefusals: this.imageRefusals } : {}),
      ...(this.uncomposable !== undefined ? { uncomposable: this.uncomposable } : {}),
    };
  }
}

/** Compile-time exhaustiveness guard for the closed axes — a member a switch does not handle makes this
 *  argument non-`never`, a `tsc` error. */
export function assertNever(value: never, where: string): never {
  throw new ProviderError({ kind: "invalid", retryable: false, message: `${where}: unhandled axis member ${String(value)}` });
}
