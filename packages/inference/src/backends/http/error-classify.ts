// packages/inference/src/backends/http/error-classify.ts — the HTTP-status → typed `ProviderErrorKind` table,
// plus the transport-name fallback and the one-line `ProviderError` builder every HTTP-based runner
// classifies through. ONE home for "an HTTP failure → our cross-provider error vocab" so adding a status is a
// one-file edit, not a hunt across runners.
//
// SCOPE: this module is the HTTP path only. The agent-sdk assistant/result-subtype classifiers import
// `@anthropic-ai/claude-agent-sdk`, which is the agent-sdk backend's PRIVATE dep (D8 — the core stays
// SDK-free) and sits below the backends, so those classifiers live in `backends/agent-sdk`.

import { APICallError, JSONParseError, TypeValidationError } from "@ai-sdk/provider";
import type { Wire, WireSchemaMode, WireSchemaViolation } from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import { isPlainObject } from "@orb/kit/guards";
import { HTTP_STATUS, HTTP_STATUS_CLASS } from "@orb/kit/http-status";
import type { ModelId } from "@orb/kit/ids";
import { parseJsonText } from "@orb/kit/json";
import { z } from "zod";
import type { ProviderErrorKind, ProviderScrubSet } from "#contract";
import { ProviderError, SCHEMA_REJECTED_DETAIL } from "#contract";
import type { ErrorClassification, HttpAnswerContext, HttpErrorDiagnostic, SchemaRejectionContext } from "#src/contract/http.ts";
import { redactSecretsFromText } from "../wire/openai-body.ts";
import { isIdleTrip } from "./idle-timeout.ts";
import { PROVIDER_SCHEMA_REJECTED_EVENT, PROVIDER_SCHEMA_REJECTION_UNMAPPED_EVENT } from "./provider-log.ts";
import { retryAfterResetsAt } from "./rate-limit-headers.ts";
import { decodedJsonText, NO_PROVIDER_SECRETS, sanitizeApiError } from "./sanitize.ts";

// Transport-name patterns on the hot error-classification path.
const TRANSIENT_TRANSPORT_RE = /timeout|connection|network|overload/i;
const ABORT_NAME_RE = /abort/i;

// The system error codes a fetch raises when the endpoint cannot be reached, read off the error's typed `code` down the
// cause chain (undici wraps them in `TypeError: fetch failed`), never off its message. A name that does not resolve or a
// network with no route stays down on a retry; a refused or dropped connection, or a lookup that timed out, may not.
const UNREACHABLE_CODES: ReadonlyMap<string, boolean> = new Map([
  ["ENOTFOUND", false],
  ["EHOSTUNREACH", false],
  ["ENETUNREACH", false],
  ["EAI_FAIL", false],
  ["EAI_AGAIN", true],
  ["ECONNREFUSED", true],
  ["ECONNRESET", true],
  ["ETIMEDOUT", true],
]);

/**
 * Map an HTTP status → the typed error kind. Exhaustive over the documented codes; an unmapped code →
 * `unknown` (non-retryable) so we never silently treat it as transient. A status alone never reads a body: a caller
 * that holds the service's answer classifies it with {@link classifyHttpAnswer}.
 */
export function classifyHttpStatus(status: number | undefined): ErrorClassification {
  if (status === HTTP_STATUS.unauthorized || status === HTTP_STATUS.forbidden) {
    // 401 = bad/missing key; 403 = insufficient perms OR a guardrail block. Non-retryable in both cases.
    return { kind: "auth_failed", retryable: false };
  }
  if (status === HTTP_STATUS.paymentRequired) {
    return { kind: "billing", retryable: false };
  }
  if (status === HTTP_STATUS.notFound) {
    return { kind: "model_unavailable", retryable: false };
  }
  if (status === HTTP_STATUS.tooManyRequests) {
    return { kind: "rate_limit", retryable: true };
  }
  if (
    status === HTTP_STATUS.badRequest ||
    status === HTTP_STATUS.contentTooLarge ||
    status === HTTP_STATUS.unprocessableContent ||
    // RFC 7725 "Unavailable For Legal Reasons" — a permanent content/jurisdiction block. Map to
    // `invalid` (not the generic `unknown`) so the UI says "this request can't be served".
    status === HTTP_STATUS.unavailableForLegalReasons
  ) {
    return { kind: "invalid", retryable: false };
  }
  if (status === HTTP_STATUS.requestTimeout || (status !== undefined && status >= HTTP_STATUS_CLASS.serverError)) {
    // 408 Request Timeout + 5xx — all transient.
    return { kind: "server", retryable: true };
  }
  return { kind: "unknown", retryable: false };
}

/**
 * Map a service's answer, its status, its parsed body and its headers, → the typed error kind. A 400 whose body names
 * the key by a structured code the `wire` speaks ({@link credentialCodeOf}) is a key refusal: Google answers a bad key
 * that way, never with a 401. On Google's own wire a 403 judges the key only when its body names the key the same way;
 * a 403 that names nothing is about a resource, such as an expired `cachedContents` id or a missing file, so it is a
 * refusal that never strikes the key. A 429 whose body names a billing or spend-cap code ({@link namesSpendCap}) is a
 * billing refusal: no retry succeeds until the user acts or the vendor resets the cap. An `x-should-retry: false`
 * header clears `retryable` on any kind. Every other answer reads as its status.
 */
export function classifyHttpAnswer(status: number | undefined, body: unknown, wire: Wire, headers?: Readonly<Record<string, string>>): ErrorClassification {
  const classified = classifyAnswerBody(status, body, wire);
  return classified.retryable && vendorRefusesRetry(headers) ? { ...classified, retryable: false } : classified;
}

function classifyAnswerBody(status: number | undefined, body: unknown, wire: Wire): ErrorClassification {
  const namesTheKey = credentialCodeOf(body, wire) !== undefined;
  if (status === HTTP_STATUS.badRequest && namesTheKey) {
    return { kind: "auth_failed", retryable: false };
  }
  if (status === HTTP_STATUS.forbidden && wire === GOOGLE_WIRE && !namesTheKey) {
    return { kind: "invalid", retryable: false };
  }
  if (status === HTTP_STATUS.tooManyRequests && namesSpendCap(body)) {
    return { kind: "billing", retryable: false };
  }
  return classifyHttpStatus(status);
}

/** Anthropic's retry verdict on an error answer. Only `false` is read: a `true` never makes a 4xx worth re-billing. */
const SHOULD_RETRY_HEADER = "x-should-retry";
const SHOULD_RETRY_REFUSED = "false";

function vendorRefusesRetry(headers: Readonly<Record<string, string>> | undefined): boolean {
  const value = Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === SHOULD_RETRY_HEADER)?.[1];
  return value?.trim().toLowerCase() === SHOULD_RETRY_REFUSED;
}

/** OpenAI's billing `error.type` (`docs/law/openai-api-surface-replies.md`, Errors and rate limits). A quota body names it with
 *  the code of the same spelling or with no code at all, so the type alone marks the refusal. */
const OPENAI_QUOTA_TYPE = "insufficient_quota";
/** OpenAI's 429 `error.code`s for credit, spend and usage limits (`docs/law/openai-api-surface-replies.md`, Errors and rate
 *  limits). They share the status with `rate_limit_exceeded` and `slow_down`, which stay retryable. */
export const OPENAI_SPEND_CODES = [
  OPENAI_QUOTA_TYPE,
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "api_key_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
  "usage_limit_exceeded",
] as const;
/** Anthropic's 429 `error.details.error_code`s for a spend cap (`docs/law/anthropic-api-surface-replies.md`). Its ramp
 *  limit shares the status and honors `retry-after`, so it stays retryable. */
export const ANTHROPIC_SPEND_CODES = ["enforced_spend_limit_reached", "contract_spend_limit_reached"] as const;
const openAiSpendBodySchema = z.looseObject({
  error: z.union([z.looseObject({ code: z.enum(OPENAI_SPEND_CODES) }), z.looseObject({ type: z.literal(OPENAI_QUOTA_TYPE) })]),
});
const anthropicSpendBodySchema = z.looseObject({
  error: z.looseObject({ details: z.looseObject({ ["error_code"]: z.enum(ANTHROPIC_SPEND_CODES) }) }),
});

/** Whether a parsed 429 body names a billing or spend-cap code, or OpenAI's billing type, in OpenAI's or Anthropic's
 *  shape. */
function namesSpendCap(body: unknown): boolean {
  return openAiSpendBodySchema.safeParse(body).success || anthropicSpendBodySchema.safeParse(body).success;
}

/** The statuses a vendor answers a too-long prompt with: a malformed-looking request is how most APIs spell it. */
const CONTEXT_OVERFLOW_STATUSES: ReadonlySet<number> = new Set([HTTP_STATUS.badRequest, HTTP_STATUS.contentTooLarge, HTTP_STATUS.unprocessableContent]);

/** The vendors' words for a prompt past the model's context window. Sources: Anthropic's "prompt is too long: N tokens
 *  \> M maximum", OpenAI's "maximum context length is N tokens", vLLM's "maximum context length" refusal, llama.cpp's
 *  "exceeds the available context size" (a build that omits its structured `type`), Google's "input token count ...
 *  exceeds". A 400 that names none of them stays `invalid`. Only the refusal's own message fields are read
 *  ({@link refusalProse}) — never text echoed back under `input`, `prompt` or `messages`. */
const CONTEXT_OVERFLOW_BODY =
  /prompt is too long|max(?:imum)? context length|context (?:length|window)|available context size|input (?:is )?too long|too many (?:input )?tokens|reduce the length of the messages/iu;

/** llama.cpp's structured refusal type, the better key where a body carries one. Vendor body recorded 2026-02-21
 *  (ggml-org/llama.cpp issue 19774; commits d08f91a, 8c1c4ea): HTTP 400 with this `error.type`, an `error.message`
 *  naming the prompt and available context, and `n_prompt_tokens` / `n_ctx` beside it. */
const CONTEXT_OVERFLOW_TYPE = "exceed_context_size_error";
const refusalTypeSchema = z.looseObject({ error: z.looseObject({ type: z.string() }) });

// File-local: the reflected body as data — the wire's JSON, parsed once; a non-JSON body is the refusal's own words.
function bodyData(body: string | undefined): unknown {
  return body === undefined ? undefined : (parseJsonText(body) ?? body);
}

/** The refusal's own words: an `error.message` envelope, a string `error`, a top-level `message`, or a non-JSON body.
 *  Fields that carry the REQUEST (`input`, `prompt`, `messages`) are deliberately never read. */
function refusalProse(body: unknown): string {
  if (typeof body === "string") {
    return body;
  }
  if (!isPlainObject(body)) {
    return "";
  }
  const words: string[] = [];
  const inner = body["error"];
  if (typeof inner === "string") {
    words.push(inner);
  } else if (isPlainObject(inner) && typeof inner["message"] === "string") {
    words.push(inner["message"]);
  }
  if (typeof body["message"] === "string") {
    words.push(body["message"]);
  }
  return words.join("\n");
}

// File-local: whether an HTTP failure is a prompt past the window — the structured type first, then the vendors' prose.
function overflowsContext(error: unknown): boolean {
  const body = bodyData(readBody(error));
  const typed = refusalTypeSchema.safeParse(body);
  if (typed.success && typed.data.error.type === CONTEXT_OVERFLOW_TYPE) {
    return true;
  }
  return CONTEXT_OVERFLOW_BODY.test(refusalProse(body));
}

/**
 * Fallback classifier for when no HTTP status is present (connection failures, aborts, in-band SSE errors
 * with no code). Universal patterns every undici/node-fetch runner sees. `null` when nothing matches so the
 * caller can decide on the `unknown` floor.
 */
function classifyTransportName(name: string, message: string): ErrorClassification | null {
  // ABORT WINS, and it is tested FIRST (belt to `abort-flatten.ts`'s braces): an error NAMED an abort is a
  // cancellation whatever its message says, so it can never be retried. Order matters — the transient regex
  // reads the MESSAGE too, and an abort whose message contains "connection"/"timeout" (the whole
  // STRUCTURED-ABORT-REASON-LEAK class) would otherwise be re-run as a transient fault. Nothing legitimately
  // transient is named `*Abort*`.
  if (ABORT_NAME_RE.test(name)) {
    return { kind: "aborted", retryable: false };
  }
  const haystack = `${name} ${message}`;
  if (TRANSIENT_TRANSPORT_RE.test(haystack)) {
    return { kind: "server", retryable: true };
  }
  return null;
}

// File-local: the endpoint was out of reach, from the first system code down the cause chain that names it so.
function classifyUnreachable(error: unknown): ErrorClassification | null {
  for (let at: unknown = error; isPlainObject(at); at = at["cause"]) {
    const code = at["code"];
    const retryable = typeof code === "string" ? UNREACHABLE_CODES.get(code) : undefined;
    if (retryable !== undefined) {
      return { kind: "server", retryable };
    }
  }
  return null;
}

// File-local: the failed response's status. Only the SDK's `APICallError` carries one; a `statusCode` field on any
// other error is not a provider's answer, so it never classifies.
function readStatusCode(error: unknown): number | undefined {
  return APICallError.isInstance(error) ? error.statusCode : undefined;
}

// File-local: the reflected upstream body, raw, as the SDK's `APICallError` keeps it.
function readBody(error: unknown): string | undefined {
  return APICallError.isInstance(error) ? error.responseBody : undefined;
}

// OpenRouter content-moderation blocks arrive as `403 { error: { metadata: { reasons: [...] } } }` — the
// non-empty `reasons` array is the definitive signal (a plain 403 is a key/permission failure).
function moderationReasons(body: string | undefined): unknown {
  // A non-JSON body parses to `undefined`, which is not a moderation block; the caller still classifies the error.
  const parsed = body?.includes("reasons") === true ? parseJsonText(body) : undefined;
  if (!isPlainObject(parsed)) {
    return;
  }
  const inner = parsed["error"];
  const metadata = isPlainObject(inner) ? inner["metadata"] : undefined;
  return isPlainObject(metadata) ? metadata["reasons"] : undefined;
}

/**
 * The reflected upstream body as data: the JSON parsed, `undefined` when the error carries none or it is not JSON.
 * RAW upstream content: a caller that shows a field of it scrubs and sanitizes that field after reading it.
 */
function upstreamBody(error: unknown): unknown {
  const body = readBody(error);
  return body === undefined ? undefined : parseJsonText(body);
}

const errorCodeBodySchema = z.looseObject({ error: z.looseObject({ code: z.string() }) });

/** The `error.code` a 400 answer's body names, OpenAI's shape; `undefined` for any other status or a body without one. */
export function badRequestCodeOf(error: unknown): string | undefined {
  return readStatusCode(error) === HTTP_STATUS.badRequest ? errorCodeBodySchema.safeParse(upstreamBody(error)).data?.error.code : undefined;
}

// OpenAI states the refused field in `error.param`; vLLM's error body states it under the same key, at the top level in
// the releases before it nested the error object.
const refusedParamBodySchema = z.union([
  z.looseObject({ error: z.looseObject({ param: z.string().min(1) }) }).transform((body) => body.error.param),
  z.looseObject({ param: z.string().min(1) }).transform((body) => body.param),
]);

/** The request field a 4xx answer's body names as refused (`param`), when the request the SDK sent carried that field
 *  at its top level; `undefined` for any other status, a body that names none, or a field the request did not send. */
export function refusedRequestFieldOf(error: unknown): string | undefined {
  const status = readStatusCode(error);
  if (status === undefined || status < HTTP_STATUS_CLASS.clientError || status >= HTTP_STATUS_CLASS.serverError) {
    return undefined;
  }
  const param = refusedParamBodySchema.safeParse(upstreamBody(error)).data;
  const sent = APICallError.isInstance(error) && isPlainObject(error.requestBodyValues) ? error.requestBodyValues : undefined;
  return param !== undefined && sent !== undefined && Object.hasOwn(sent, param) ? param : undefined;
}

/** Google's `google.rpc.ErrorInfo` reasons that judge the API key itself: invalid, or refused by one of the key's own
 *  restrictions (https://docs.cloud.google.com/java/docs/reference/proto-google-common-protos/latest/com.google.api.ErrorReason).
 *  The project-scoped reasons (`CONSUMER_SUSPENDED`, `SERVICE_DISABLED`, `BILLING_DISABLED`) judge the account, not the key. */
const GOOGLE_KEY_REASONS = [
  "API_KEY_INVALID",
  "API_KEY_SERVICE_BLOCKED",
  "API_KEY_HTTP_REFERRER_BLOCKED",
  "API_KEY_IP_ADDRESS_BLOCKED",
  "API_KEY_ANDROID_APP_BLOCKED",
  "API_KEY_IOS_APP_BLOCKED",
] as const;
/** The code our reader names Google's leaked-key refusal by: Google sends it as a 403 with no `ErrorInfo`, only the fixed
 *  notice below (https://aistudio.google.com/docs/troubleshooting, "Leaked or blocked API keys"). */
const GOOGLE_LEAKED_KEY_CODE = "leaked_api_key";
const GOOGLE_LEAKED_KEY_NOTICE = "Your API key was reported as leaked";
/** The structured codes that name the key itself: OpenAI's `error.code` `invalid_api_key`, which NanoGPT also sends,
 *  NanoGPT's `missing_api_key`, Google's key-scoped `ErrorInfo` reasons and its leaked-key notice. A body that carries
 *  only other prose names nothing. */
const CREDENTIAL_ERROR_CODES = ["invalid_api_key", "missing_api_key", ...GOOGLE_KEY_REASONS, GOOGLE_LEAKED_KEY_CODE] as const;
const credentialCodeSchema = z.enum(CREDENTIAL_ERROR_CODES);
const credentialCodeBodySchema = z.looseObject({ error: z.looseObject({ code: credentialCodeSchema }) });
const GOOGLE_ERROR_INFO_TYPE = "type.googleapis.com/google.rpc.ErrorInfo";
const googleErrorBodySchema = z.looseObject({ error: z.looseObject({ details: z.array(z.unknown()) }) });
const googleErrorInfoSchema = z.looseObject({ ["@type"]: z.literal(GOOGLE_ERROR_INFO_TYPE), reason: z.enum(GOOGLE_KEY_REASONS) });
const googleMessageBodySchema = z.looseObject({ error: z.looseObject({ message: z.string() }) });
/** The one wire whose answer is Google's own. A relay on any other wire that forwards a Google body verbatim holds its
 *  own Google key, so the `ErrorInfo` reason judges that key and never the one we sent. */
const GOOGLE_WIRE = "google-generative-ai" satisfies Wire;

/** The structured code a parsed upstream body names the key by, if any, in the shapes `wire` speaks. */
function credentialCodeOf(body: unknown, wire: Wire): (typeof CREDENTIAL_ERROR_CODES)[number] | undefined {
  const openAi = credentialCodeBodySchema.safeParse(body);
  if (openAi.success) {
    return openAi.data.error.code;
  }
  if (wire !== GOOGLE_WIRE) {
    return undefined;
  }
  for (const detail of googleErrorBodySchema.safeParse(body).data?.error.details ?? []) {
    const info = googleErrorInfoSchema.safeParse(detail);
    if (info.success) {
      return info.data.reason;
    }
  }
  // Google's own fixed notice, matched only on its own wire: the leaked-key refusal carries nothing structured.
  return googleMessageBodySchema.safeParse(body).data?.error.message.startsWith(GOOGLE_LEAKED_KEY_NOTICE) === true ? GOOGLE_LEAKED_KEY_CODE : undefined;
}

/** The `detail` an `auth_failed` failure carries when its parsed upstream body names the key by a structured code. */
export function credentialDetail(kind: ProviderErrorKind, body: unknown, wire: Wire): { readonly detail?: string } {
  const code = kind === "auth_failed" ? credentialCodeOf(body, wire) : undefined;
  return code === undefined ? {} : { detail: code };
}

/**
 * Whether a failure is a verdict on the stored key: an `auth_failed` 401 always, and a 403 unless the row says its
 * 403 judges nothing (`features.forbiddenIsNotCredentialVerdict`) and the body named no key code
 * ({@link credentialDetail}). The ONE rule: a chat turn's strike and the key check both read it.
 */
export function judgesTheKey(failure: ProviderError, forbiddenIsNotCredentialVerdict: boolean): boolean {
  if (failure.kind !== "auth_failed") {
    return false;
  }
  if (failure.apiErrorStatus !== HTTP_STATUS.forbidden || !forbiddenIsNotCredentialVerdict) {
    return true;
  }
  return credentialCodeSchema.safeParse(failure.detail).success;
}

/** On a row whose 403 is no credential verdict, a 403 is a refusal in the service's own words: never `auth_failed`,
 *  which strikes the stored key, and never retried, since the same request meets the same plan, model or cooldown.
 *  A 403 whose structured code names the key still judges it: {@link judgesTheKey}, the rule the key check reads.
 *  Read by every openai-compat protocol runner (chat-completions and responses alike). */
export function forbiddenAsRefusal(args: {
  readonly error: unknown;
  readonly classified: ProviderError;
  readonly label: string;
  readonly secrets: ProviderScrubSet;
  readonly forbiddenIsNotCredentialVerdict: boolean;
}): ProviderError {
  const { classified } = args;
  if (classified.kind !== "auth_failed" || judgesTheKey(classified, args.forbiddenIsNotCredentialVerdict)) {
    return classified;
  }
  const words = refusalWords(upstreamBody(args.error), args.secrets);
  return new ProviderError({
    kind: "invalid",
    retryable: false,
    message: words === undefined ? classified.message : `${args.label}: ${words}`,
    apiErrorStatus: HTTP_STATUS.forbidden,
    cause: classified,
  });
}

const refusalBodySchema = z.looseObject({ error: z.union([z.string(), z.looseObject({ message: z.string() })]) });

/** The service's own words from a refusal body: `error` as a string, or its `message`. Shown, never read. They are
 *  pulled from the PARSED body, so the scrub and the sanitizer run on the decoded words a reader sees. */
export function refusalWords(body: unknown, secrets: ProviderScrubSet): string | undefined {
  const parsed = refusalBodySchema.safeParse(body);
  if (!parsed.success) {
    return;
  }
  const words = sanitizeApiError(redactSecretsFromText(typeof parsed.data.error === "string" ? parsed.data.error : parsed.data.error.message, secrets));
  return words === "" ? undefined : words;
}

function isModerationBlock(error: unknown): boolean {
  const reasons = moderationReasons(readBody(error));
  return Array.isArray(reasons) && reasons.length > 0;
}

// File-local: the full HTTP-runner classification path — moderation block → status table → transport-name
// fallback → `unknown` floor. Returns the status so the caller can attach it as `apiErrorStatus`.
function classifyHttpError(error: unknown, wire: Wire): ErrorClassification & { status: number | undefined } {
  // An idle trip is a stalled server, not a cancel. It is read down the cause chain before the abort-name rule,
  // so an SDK wrapper named for an abort cannot turn it into one.
  if (isIdleTrip(error)) {
    return { kind: "server", retryable: true, status: undefined };
  }
  const status = readStatusCode(error);
  // A body that does not parse or validate is MALFORMED, whatever its bytes say: an SDK validation error whose message
  // quotes the provider reply can contain "timeout" or "connection", and the word match further down would classify
  // that as transient and re-bill the turn. The class decides first; nothing legitimately transient is a parse or
  // validation error.
  if (JSONParseError.isInstance(error) || TypeValidationError.isInstance(error)) {
    return { kind: "invalid", retryable: false, status };
  }
  if (isModerationBlock(error)) {
    return { kind: "moderation", retryable: false, status };
  }
  if (status !== undefined) {
    const headers = APICallError.isInstance(error) ? error.responseHeaders : undefined;
    const table = classifyHttpAnswer(status, upstreamBody(error), wire, headers);
    if (table.kind === "invalid" && CONTEXT_OVERFLOW_STATUSES.has(status) && overflowsContext(error)) {
      return { kind: "context_overflow", retryable: false, status };
    }
    return { ...table, status };
  }
  const unreachable = classifyUnreachable(error);
  if (unreachable !== null) {
    return { ...unreachable, status: undefined };
  }
  const name = error instanceof Error ? error.name : "";
  const transport = classifyTransportName(name, errorMessage(error));
  if (transport !== null) {
    return { ...transport, status: undefined };
  }
  return { kind: "unknown", retryable: false, status: undefined };
}

/**
 * Peel `body` + `cause` off an HTTP-error chain (the OpenRouter SDK carries the raw upstream body + the zod
 * parse failure that wrapped it). Defensive throughout (unknown-narrowing only) so it works for any
 * HTTP-based error; both fields are sanitized before they land on a log record.
 *
 * `secrets` is REQUIRED and branded for the same reason {@link providerErrorFromHttp}'s is — the peeled
 * `body` is the reflected upstream body, the single most secret-prone string on this boundary.
 *
 * ORDER: DECODE, SCRUB, then sanitize — never the reverse. See {@link sanitizeApiError}'s file header.
 */
export function extractHttpErrorDiagnostic(error: unknown, secrets: ProviderScrubSet): HttpErrorDiagnostic {
  if (!isPlainObject(error)) {
    return {};
  }
  const out: { body?: string; cause?: string } = {};
  const body = readBody(error);
  if (body !== undefined && body.length > 0) {
    out.body = sanitizeApiError(redactSecretsFromText(decodedJsonText(body), secrets));
  }
  const cause = error["cause"];
  if (cause !== undefined && cause !== null) {
    const causeMsg = errorMessage(cause);
    if (causeMsg.length > 0) {
      out.cause = sanitizeApiError(redactSecretsFromText(causeMsg, secrets));
    }
  }
  return out;
}

/** One vendor refusal of a structured schema, matched on the upstream body. A row with `counts` names the
 *  ceiling the body quotes; any other row is a `vendor-refused` violation under the row's name. */
interface SchemaRejectionRow {
  readonly rule: string;
  readonly pattern: RegExp;
  readonly ceiling?: "optional-props" | "union-props";
}

/** The vendors' "schema too complex" refusals. Sources: the recorded Anthropic 400s (req_011CffjcY1wYWAdWZwDY7zPs,
 *  req_011CffjcWiZm184n3SZN3B1A); Anthropic's structured-outputs doc for the compile refusal; OpenAI's
 *  `invalid_json_schema` code; vLLM's xgrammar backend; llama.cpp's `json-schema-to-grammar.cpp` `check_errors`.
 *  A refusal the table misses logs `provider.schema_rejection_unmapped`, and its body becomes a new row. */
const SCHEMA_REJECTIONS: readonly SchemaRejectionRow[] = [
  { rule: "anthropic-optional-props", pattern: /too many optional parameters \((\d+)\).*?limit: (\d+)/su, ceiling: "optional-props" },
  { rule: "anthropic-union-props", pattern: /too many parameters with union types \((\d+)(?!\d).*?limit: (\d+)/su, ceiling: "union-props" },
  { rule: "anthropic-too-complex", pattern: /Schema is too complex for compilation/u },
  { rule: "openai-invalid-json-schema", pattern: /invalid_json_schema/u },
  { rule: "xgrammar-unsupported", pattern: /JSON schema contains features not supported by xgrammar/u },
  { rule: "xgrammar-compile", pattern: /Failed to transform json schema into a grammar/u },
  { rule: "gbnf-conversion", pattern: /JSON schema conversion failed/u },
];

/** A 400 that names a schema, a grammar or the response format but matches no row: logged, never guessed at. */
const SCHEMA_SHAPED_BODY = /schema|grammar|response_format/iu;

/** The violation a matched row reports. */
function rejectionViolation(row: SchemaRejectionRow, match: RegExpExecArray, mode: WireSchemaMode): WireSchemaViolation {
  if (row.ceiling === undefined) {
    return { kind: "vendor-refused", mode, rule: row.rule };
  }
  return { kind: row.ceiling, mode, count: Number(match[1]), limit: Number(match[2]) };
}

// The refusal as the plan's typed violation, keeping the failure's provenance (status, request id) on the outer error.
function schemaRejected(failure: ProviderError, violation: WireSchemaViolation, model: ModelId): ProviderError {
  return new ProviderError({
    kind: "invalid",
    retryable: false,
    message: failure.message,
    ...(failure.apiErrorStatus !== undefined ? { apiErrorStatus: failure.apiErrorStatus } : {}),
    ...(failure.requestId !== undefined ? { requestId: failure.requestId } : {}),
    ...(failure.terminalReason !== undefined ? { terminalReason: failure.terminalReason } : {}),
    model,
    detail: SCHEMA_REJECTED_DETAIL,
    violations: [violation],
    cause: failure,
  });
}

/**
 * A structured call's `invalid` failure, re-read for a vendor's schema refusal: a matched row becomes the same
 * typed violation the planner raises before a call (`detail: "schema_rejected"`, `violations`) and logs one
 * `provider.schema_rejected`; a schema-shaped body no row matches logs `provider.schema_rejection_unmapped` with
 * its scrubbed, trimmed body. Every other failure passes through untouched.
 */
export function withSchemaRejection(failure: ProviderError, error: unknown, ctx: SchemaRejectionContext): ProviderError {
  if (failure.kind !== "invalid" || failure.detail === SCHEMA_REJECTED_DETAIL) {
    return failure;
  }
  const diagnostic = extractHttpErrorDiagnostic(error, ctx.secrets);
  const text = `${diagnostic.body ?? ""} ${failure.message}`;
  for (const row of SCHEMA_REJECTIONS) {
    const match = row.pattern.exec(text);
    if (match !== null) {
      const violation = rejectionViolation(row, match, ctx.mode);
      ctx.log.emit("warn", PROVIDER_SCHEMA_REJECTED_EVENT, { model: ctx.model, rule: row.rule, violation });
      return schemaRejected(failure, violation, ctx.model);
    }
  }
  if (SCHEMA_SHAPED_BODY.test(text)) {
    ctx.log.emit("warn", PROVIDER_SCHEMA_REJECTION_UNMAPPED_EVENT, { model: ctx.model, mode: ctx.mode, body: diagnostic.body ?? failure.message });
  }
  return failure;
}

/** How far down an error's `cause` chain a typed failure may sit. The SDK wrappers nest one or two levels
 *  (`wrapResponseBodyStream` → `APICallError` → our error); the bound keeps a cyclic cause graph finite. */
const CAUSE_CHAIN_LIMIT = 8;

/** The typed failure an SDK wrapper buried, if any. `@ai-sdk/provider-utils`'s `wrapResponseBodyStream` re-wraps
 *  a mid-stream error as `APICallError("Failed to process successful response", { cause })`, so a refusal a wire's
 *  own frame seam already typed would otherwise reach the runner as an anonymous status-less error and floor to
 *  `unknown`, losing the frame name and the route it carried. Read OUR verdict off the chain first. */
function causedProviderError(error: unknown): ProviderError | undefined {
  for (let at: unknown = error, depth = 0; isPlainObject(at) && depth < CAUSE_CHAIN_LIMIT; at = at["cause"], depth += 1) {
    if (at instanceof ProviderError) {
      return at;
    }
  }
  return undefined;
}

/**
 * Build a {@link ProviderError} from any HTTP-runner failure: classify it, prefix the message with the
 * caller's provider+endpoint label, attach the status (when known) for curl-ability, and preserve the
 * cause. The message is sanitized BEFORE concatenation so an HTML error page or control-char-laced body
 * can't poison logs/UI.
 *
 * SECURITY: `secrets` is REQUIRED and is a branded {@link ProviderScrubSet} — a default of `[]` would make
 * the by-value scrub pure call-site discipline on a message that reaches a DURABLE sink (the strike-out logs
 * it as `securityEvent("credential_revoked", { reason })`). A credential-bearing runner cannot omit it, and
 * cannot fake it with a bare `[]`: the only two admissible values are `resolvedScrubSet(connection)` and the
 * loudly-named `NO_PROVIDER_SECRETS`.
 *
 * ORDER: the by-value scrub runs FIRST, on intact text, and `sanitizeApiError` mangles what is left — a
 * message reaching that durable sink cannot carry a credential fragment the 500-char cap or the `<…>` strip
 * created. See {@link sanitizeApiError}'s file header.
 */
export function providerErrorFromHttp(error: unknown, prefix: string, answer: HttpAnswerContext): ProviderError {
  const { secrets, wire, now } = answer;
  const caused = causedProviderError(error);
  if (caused !== undefined) {
    return caused;
  }
  const { kind, retryable, status } = classifyHttpError(error, wire);
  // A rate limit's `retry-after` (seconds or an HTTP date) is when the service takes the request again; the retry
  // policy waits until then. The SDK's `APICallError` carries the failed response's headers.
  const headers = APICallError.isInstance(error) ? error.responseHeaders : undefined;
  const resetsAt = kind === "rate_limit" && now !== undefined && headers !== undefined ? retryAfterResetsAt(headers, now()) : undefined;
  // Every failure's message is the body's own words where it carries any: the SDK keeps only the status text for a
  // bare-string `error`, as LiteRouter sends, so a refusal would otherwise show its label alone.
  const words = refusalWords(upstreamBody(error), secrets);
  const safe = words ?? sanitizeApiError(redactSecretsFromText(errorMessage(error), secrets));
  // Credential-bearing HTTP boundaries must never retain the raw thrown object: SDK/fetch errors can
  // carry reflected bodies, headers and nested causes as enumerable fields that a later logger serializes.
  // Keep the classified status and sanitized message, but replace that opaque graph with a safe cause.
  //
  // The test is the caller's DECLARED nature, not `secrets.length`: a length test also un-guarded a
  // credential-bearing boundary whose set happens to be empty at runtime (a no-auth custom_openai endpoint
  // whose `includeBody` carries key-in-body auth mints `[]`), and that is precisely a keyed path. Only the
  // explicit keyless spelling licenses retaining the raw graph.
  const cause = secrets === NO_PROVIDER_SECRETS ? error : new Error(safe);
  return new ProviderError({
    kind,
    retryable,
    message: `${prefix}: ${safe}`,
    ...(status !== undefined ? { apiErrorStatus: status } : {}),
    ...credentialDetail(kind, upstreamBody(error), wire),
    ...(resetsAt !== undefined ? { resetsAt } : {}),
    cause,
  });
}
