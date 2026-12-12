// The HTTP status → typed `ProviderErrorKind` table, the transport fallback and the `ProviderError` builder every
// HTTP-based runner classifies through: the one home of "an HTTP failure → the cross-provider error vocabulary".
//
// SCOPE: the HTTP path only. The agent-sdk assistant and result-subtype classifiers import
// `@anthropic-ai/claude-agent-sdk`, the agent-sdk backend's private dependency (D8), so they live in `backends/agent-sdk`.

import { APICallError, JSONParseError, TypeValidationError } from "@ai-sdk/provider";
import type { Wire, WireSchemaMode, WireSchemaViolation } from "@orb/contracts/inference";
import { causeChain, errorMessage } from "@orb/kit/error-message";
import { isPlainObject } from "@orb/kit/guards";
import { HTTP_STATUS, HTTP_STATUS_CLASS } from "@orb/kit/http-status";
import type { ModelId } from "@orb/kit/ids";
import { parseJsonText } from "@orb/kit/json";
import type { Clock } from "@orb/kit/time";
import { z } from "zod";
import type { ProviderErrorClass, ProviderErrorKind, ProviderScrubSet, Resolved, ScrubbedText } from "#contract";
import { ownText, ProviderError, retryRefused, SCHEMA_REJECTED_DETAIL } from "#contract";
import type { HttpAnswerContext, HttpErrorDiagnostic, SchemaRejectionContext } from "#src/contract/http.ts";
import { decodedJsonText, resolvedScrubSet, scrubbedCause, scrubbedText } from "#src/contract/sanitize.ts";
import { isIdleTrip } from "./idle-timeout.ts";
import { PROVIDER_SCHEMA_REJECTED_EVENT, PROVIDER_SCHEMA_REJECTION_UNMAPPED_EVENT } from "./provider-log.ts";
import { retryAfterResetsAt } from "./rate-limit-headers.ts";
import { requestIdOf } from "./request-ids.ts";

// Transport words in the message of a status-less failure no transport class names, such as an in-band stream error.
const TRANSIENT_TRANSPORT_RE = /timeout|connection|network|overload/i;

// undici's connection faults (`ConnectTimeoutError`, `HeadersTimeoutError`, `BodyTimeoutError`, `SocketError`), raised as
// the `cause` of fetch's `TypeError`. They last only as long as the connection, so a retry may reach the server. Each is
// read by the `code` undici documents as its class's identity: D61 B5a's `orb/no-raw-egress` refuses an undici import
// here, and Node's fetch raises its own bundled copy's classes anyway. `UNREACHABLE_CODES` reads the same field.
const TRANSIENT_UNDICI_CODES: ReadonlySet<string> = new Set(["UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET"]);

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
 * that holds the service's answer classifies it with {@link classifyHttpAnswer}. A 2xx is `unknown` and final: a success
 * body that was cut off or is not JSON followed an answer the server accepted and may have billed, so a retry would
 * spend again.
 */
export function classifyHttpStatus(status: number | undefined): ProviderErrorClass {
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
export function classifyHttpAnswer(status: number | undefined, body: unknown, wire: Wire, headers?: Readonly<Record<string, string>>): ProviderErrorClass {
  const classified = classifyAnswerBody(status, body, wire);
  return vendorRefusesRetry(headers) ? retryRefused(classified) : classified;
}

/** A failed answer whose body never arrived whole: its status's reading, and the vendor's retry refusal, which rides the
 *  headers the cut left intact. The body is never read, so no wire's body codes apply. */
export function classifyCutAnswer(status: number, headers: Readonly<Record<string, string>>): ProviderErrorClass {
  const classified = classifyHttpStatus(status);
  return vendorRefusesRetry(headers) ? retryRefused(classified) : classified;
}

function classifyAnswerBody(status: number | undefined, body: unknown, wire: Wire): ProviderErrorClass {
  const namesTheKey = credentialCodeOf(body, wire) !== undefined;
  if (status === HTTP_STATUS.badRequest && namesTheKey) {
    return { kind: "auth_failed", retryable: false };
  }
  if (status === HTTP_STATUS.forbidden && ANSWERS_AS_GOOGLE[wire] && !namesTheKey) {
    return { kind: "invalid", retryable: false };
  }
  if (status === HTTP_STATUS.tooManyRequests && namesSpendCap(body)) {
    return { kind: "billing", retryable: false };
  }
  return classifyHttpStatus(status);
}

// Anthropic's retry verdict on an error answer. Only `false` is read: a `true` never makes a 4xx worth re-billing.
const SHOULD_RETRY_HEADER = "x-should-retry";
const SHOULD_RETRY_REFUSED = "false";

function vendorRefusesRetry(headers: Readonly<Record<string, string>> | undefined): boolean {
  const value = Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === SHOULD_RETRY_HEADER)?.[1];
  return value?.trim().toLowerCase() === SHOULD_RETRY_REFUSED;
}

// OpenAI's billing `error.type` (`docs/law/openai-api-surface-replies.md`, Errors and rate limits). A quota body names it with
// the code of the same spelling or with no code at all, so the type alone marks the refusal.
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

// Whether a parsed 429 body names a billing or spend-cap code, or OpenAI's billing type, in OpenAI's or Anthropic's
// shape.
function namesSpendCap(body: unknown): boolean {
  return openAiSpendBodySchema.safeParse(body).success || anthropicSpendBodySchema.safeParse(body).success;
}

// The statuses a vendor answers a too-long prompt with: a malformed-looking request is how most APIs spell it.
const CONTEXT_OVERFLOW_STATUSES: ReadonlySet<number> = new Set([HTTP_STATUS.badRequest, HTTP_STATUS.contentTooLarge, HTTP_STATUS.unprocessableContent]);

// The vendors' words for a prompt past the model's context window. Sources: Anthropic's "prompt is too long: N tokens
// \> M maximum", OpenAI's "maximum context length is N tokens", vLLM's "maximum context length" refusal, llama.cpp's
// "exceeds the available context size" (a build that omits its structured `type`), Google's "input token count ...
// exceeds". A 400 that names none of them stays `invalid`. Only the refusal's own message fields are read
// (`refusalProse`) — never text echoed back under `input`, `prompt` or `messages`.
const CONTEXT_OVERFLOW_BODY =
  /prompt is too long|max(?:imum)? context length|context (?:length|window)|available context size|input (?:is )?too long|too many (?:input )?tokens|reduce the length of the messages/iu;

// llama.cpp's structured refusal type, the better key where a body carries one: an HTTP 400 with this `error.type`, an
// `error.message` naming the prompt and available context, and `n_prompt_tokens` / `n_ctx` beside it.
const CONTEXT_OVERFLOW_TYPE = "exceed_context_size_error";
const refusalTypeSchema = z.looseObject({ error: z.looseObject({ type: z.string() }) });

// The reflected body as data: the wire's JSON, parsed once; a non-JSON body is the refusal's own words.
function bodyData(body: string | undefined): unknown {
  return body === undefined ? undefined : (parseJsonText(body) ?? body);
}

// The refusal's own words: an `error.message` envelope, a string `error`, a top-level `message`, or a non-JSON body.
// Fields that carry the REQUEST (`input`, `prompt`, `messages`) are deliberately never read.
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

// Whether an HTTP failure is a prompt past the window: the structured type first, then the vendors' prose.
function overflowsContext(bodyText: string | undefined): boolean {
  const body = bodyData(bodyText);
  const typed = refusalTypeSchema.safeParse(body);
  if (typed.success && typed.data.error.type === CONTEXT_OVERFLOW_TYPE) {
    return true;
  }
  return CONTEXT_OVERFLOW_BODY.test(refusalProse(body));
}

// The fallback for a failure with no HTTP status: a transport class down the cause chain, then the message's transport
// words. `null` when nothing matches, so the caller decides on the `unknown` floor.
//
// SECURITY: an error's `name` is never read. Any thrown value can carry any name, so a caller's abort reason or a provider
// error named for an abort or a timeout would decide whether a turn is re-run and billed again. A class is tested first,
// before the message: an abort whose message contains "connection" or "timeout" is still a cancellation, never retried.
// This backs up `./abort-flatten.ts`.
function classifyTransport(error: unknown): ProviderErrorClass | null {
  for (const at of causeChain(error)) {
    if (!Error.isError(at)) {
      break;
    }
    // The platform rejects a fetch with its signal's `DOMException`: a cancel, or the deadline of `AbortSignal.timeout`.
    if (at instanceof DOMException && at.code === DOMException.ABORT_ERR) {
      return { kind: "aborted", retryable: false };
    }
    const code = isPlainObject(at) ? at["code"] : undefined;
    if ((at instanceof DOMException && code === DOMException.TIMEOUT_ERR) || (typeof code === "string" && TRANSIENT_UNDICI_CODES.has(code))) {
      return { kind: "server", retryable: true };
    }
  }
  return TRANSIENT_TRANSPORT_RE.test(errorMessage(error)) ? { kind: "server", retryable: true } : null;
}

// The endpoint was out of reach, from the first system code down the cause chain that names it so.
function classifyUnreachable(error: unknown): ProviderErrorClass | null {
  for (const at of causeChain(error)) {
    if (!isPlainObject(at)) {
      break;
    }
    const code = at["code"];
    const retryable = typeof code === "string" ? UNREACHABLE_CODES.get(code) : undefined;
    if (retryable !== undefined) {
      return { kind: "server", retryable };
    }
  }
  return null;
}

// The failed response's status. Only the SDK's `APICallError` carries one; a `statusCode` field on any other error is not
// a provider's answer, so it never classifies.
function readStatusCode(error: unknown): number | undefined {
  return APICallError.isInstance(error) ? error.statusCode : undefined;
}

// The reflected upstream body, raw, as the SDK's `APICallError` keeps it.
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

// The reflected upstream body as data: the JSON parsed, `undefined` when the error carries none or it is not JSON.
// RAW upstream content: a caller that shows a field of it scrubs and sanitizes that field after reading it.
function upstreamBody(error: unknown): unknown {
  const body = readBody(error);
  return body === undefined ? undefined : parseJsonText(body);
}

const errorCodeBodySchema = z.looseObject({ error: z.looseObject({ code: z.string() }) });

/** The `error.code` a 400 answer's body names, OpenAI's shape; `undefined` for any other status or a body without one. */
export function badRequestCodeOf(error: unknown): string | undefined {
  return readStatusCode(error) === HTTP_STATUS.badRequest ? errorCodeBodySchema.safeParse(upstreamBody(error)).data?.error.code : undefined;
}

// OpenAI states the refused field in `error.param`; older vLLM releases state it under the same key at the top level.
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

// Google's `google.rpc.ErrorInfo` reasons that judge the API key itself: invalid, or refused by one of the key's own
// restrictions (https://docs.cloud.google.com/java/docs/reference/proto-google-common-protos/latest/com.google.api.ErrorReason).
// The project-scoped reasons (`CONSUMER_SUSPENDED`, `SERVICE_DISABLED`, `BILLING_DISABLED`) judge the account, not the key.
const GOOGLE_KEY_REASONS = [
  "API_KEY_INVALID",
  "API_KEY_SERVICE_BLOCKED",
  "API_KEY_HTTP_REFERRER_BLOCKED",
  "API_KEY_IP_ADDRESS_BLOCKED",
  "API_KEY_ANDROID_APP_BLOCKED",
  "API_KEY_IOS_APP_BLOCKED",
] as const;
// The code our reader names Google's leaked-key refusal by: Google sends it as a 403 with no `ErrorInfo`, only the fixed
// notice below (https://aistudio.google.com/docs/troubleshooting, "Leaked or blocked API keys").
const GOOGLE_LEAKED_KEY_CODE = "leaked_api_key";
const GOOGLE_LEAKED_KEY_NOTICE = "Your API key was reported as leaked";
// The structured codes that name the key itself: OpenAI's `error.code` `invalid_api_key`, which NanoGPT also sends,
// NanoGPT's `missing_api_key`, Google's key-scoped `ErrorInfo` reasons and its leaked-key notice. A body that carries
// only other prose names nothing.
const CREDENTIAL_ERROR_CODES = ["invalid_api_key", "missing_api_key", ...GOOGLE_KEY_REASONS, GOOGLE_LEAKED_KEY_CODE] as const;
const credentialCodeSchema = z.enum(CREDENTIAL_ERROR_CODES);
const credentialCodeBodySchema = z.looseObject({ error: z.looseObject({ code: credentialCodeSchema }) });
const GOOGLE_ERROR_INFO_TYPE = "type.googleapis.com/google.rpc.ErrorInfo";
const googleErrorBodySchema = z.looseObject({ error: z.looseObject({ details: z.array(z.unknown()) }) });
const googleErrorInfoSchema = z.looseObject({ ["@type"]: z.literal(GOOGLE_ERROR_INFO_TYPE), reason: z.enum(GOOGLE_KEY_REASONS) });
const googleMessageBodySchema = z.looseObject({ error: z.looseObject({ message: z.string() }) });
// Whether a wire's error answer is Google's own. A relay on any other wire that forwards a Google body verbatim holds its
// own Google key, so the `ErrorInfo` reason judges that key and never the one we sent.
const ANSWERS_AS_GOOGLE: Readonly<Record<Wire, boolean>> = {
  "google-generative-ai": true,
  "openai-compat": false,
  "anthropic-messages": false,
  "agent-sdk": false,
  "local-light": false,
};

// The structured code a parsed upstream body names the key by, if any, in the shapes `wire` speaks.
function credentialCodeOf(body: unknown, wire: Wire): (typeof CREDENTIAL_ERROR_CODES)[number] | undefined {
  const openAi = credentialCodeBodySchema.safeParse(body);
  if (openAi.success) {
    return openAi.data.error.code;
  }
  if (!ANSWERS_AS_GOOGLE[wire]) {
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
export function credentialDetail(kind: ProviderErrorKind, body: unknown, wire: Wire): { readonly detail?: ScrubbedText } {
  const code = kind === "auth_failed" ? credentialCodeOf(body, wire) : undefined;
  return code === undefined ? {} : { detail: ownText`${code}` };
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

const refusalBodySchema = z.looseObject({ error: z.union([z.string(), z.looseObject({ message: z.string() })]) });

/** The service's own words from a refusal body: `error` as a string, or its `message`. Shown, never read. They are
 *  pulled from the PARSED body, so the scrub and the sanitizer run on the decoded words a reader sees. */
export function refusalWords(body: unknown, secrets: ProviderScrubSet): ScrubbedText | undefined {
  const parsed = refusalBodySchema.safeParse(body);
  if (!parsed.success) {
    return;
  }
  const words = scrubbedText(typeof parsed.data.error === "string" ? parsed.data.error : parsed.data.error.message, secrets);
  return words === "" ? undefined : words;
}

function isModerationBlock(bodyText: string | undefined): boolean {
  const reasons = moderationReasons(bodyText);
  return Array.isArray(reasons) && reasons.length > 0;
}

/** A failed answer as the reader sees it: its status, its raw body text and its headers. */
export interface FailedAnswer {
  readonly status: number | undefined;
  readonly bodyText: string | undefined;
  readonly headers: Readonly<Record<string, string>> | undefined;
}

/**
 * The one reading of a failed answer, for the SDK's `APICallError` and a plain-fetch answer alike: a moderation block,
 * then the status table over the parsed body, then a prompt past the window.
 */
export function classifyFailedAnswer(answer: FailedAnswer, wire: Wire): ProviderErrorClass {
  const { status, bodyText, headers } = answer;
  if (isModerationBlock(bodyText)) {
    return { kind: "moderation", retryable: false };
  }
  const table = classifyHttpAnswer(status, bodyText === undefined ? undefined : parseJsonText(bodyText), wire, headers);
  if (table.kind === "invalid" && status !== undefined && CONTEXT_OVERFLOW_STATUSES.has(status) && overflowsContext(bodyText)) {
    return { kind: "context_overflow", retryable: false };
  }
  return table;
}

// The full HTTP-runner classification path: moderation block → status table → transport fallback → `unknown`
// floor. Returns the status so the caller can attach it as `apiErrorStatus`.
function classifyHttpError(error: unknown, wire: Wire): ProviderErrorClass & { status: number | undefined } {
  // An idle trip is a stalled server, not a cancel. It is read down the cause chain before the transport classes,
  // so an abort that wraps it cannot turn it into a cancel.
  if (isIdleTrip(error)) {
    return { kind: "server", retryable: true, status: undefined };
  }
  const status = readStatusCode(error);
  // A body that does not parse or validate is malformed whatever its bytes say: an SDK validation error whose message
  // quotes the provider reply can contain "timeout" or "connection", and the word match below would re-bill the turn.
  if (JSONParseError.isInstance(error) || TypeValidationError.isInstance(error)) {
    return { kind: "invalid", retryable: false, status };
  }
  const bodyText = readBody(error);
  if (status !== undefined || isModerationBlock(bodyText)) {
    const headers = APICallError.isInstance(error) ? error.responseHeaders : undefined;
    return { ...classifyFailedAnswer({ status, bodyText, headers }, wire), status };
  }
  const unreachable = classifyUnreachable(error);
  if (unreachable !== null) {
    return { ...unreachable, status: undefined };
  }
  const transport = classifyTransport(error);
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
 * ORDER: DECODE, SCRUB, then sanitize — never the reverse. See {@link scrubbedText}'s file header.
 */
export function extractHttpErrorDiagnostic(error: unknown, secrets: ProviderScrubSet): HttpErrorDiagnostic {
  if (!isPlainObject(error)) {
    return {};
  }
  const out: { body?: ScrubbedText; cause?: ScrubbedText } = {};
  const body = readBody(error);
  if (body !== undefined && body.length > 0) {
    out.body = scrubbedText(decodedJsonText(body), secrets);
  }
  const cause = error["cause"];
  if (cause !== undefined && cause !== null) {
    const causeMsg = errorMessage(cause);
    if (causeMsg.length > 0) {
      out.cause = scrubbedText(causeMsg, secrets);
    }
  }
  return out;
}

// One vendor refusal of a structured schema, matched on the upstream body. A row with `counts` names the
// ceiling the body quotes; any other row is a `vendor-refused` violation under the row's name.
interface SchemaRejectionRow {
  readonly rule: string;
  readonly pattern: RegExp;
  readonly ceiling?: "optional-props" | "union-props";
}

// The vendors' "schema too complex" refusals. Sources: recorded Anthropic 400s; Anthropic's structured-outputs doc for the
// compile refusal; OpenAI's `invalid_json_schema` code; vLLM's xgrammar backend; llama.cpp's `json-schema-to-grammar.cpp`
// `check_errors`. A refusal the table misses logs `provider.schema_rejection_unmapped`, and its body becomes a new row.
const SCHEMA_REJECTIONS = [
  { rule: "anthropic-optional-props", pattern: /too many optional parameters \((\d+)\).*?limit: (\d+)/su, ceiling: "optional-props" },
  { rule: "anthropic-union-props", pattern: /too many parameters with union types \((\d+)(?!\d).*?limit: (\d+)/su, ceiling: "union-props" },
  { rule: "anthropic-too-complex", pattern: /Schema is too complex for compilation/u },
  { rule: "openai-invalid-json-schema", pattern: /invalid_json_schema/u },
  { rule: "xgrammar-unsupported", pattern: /JSON schema contains features not supported by xgrammar/u },
  { rule: "xgrammar-compile", pattern: /Failed to transform json schema into a grammar/u },
  // A strict tool's structural tag: xgrammar's refusal, then the guidance and outlines fallbacks a server on the `auto`
  // backend tries (vllm `sampling_params.py`), each answering its own words.
  { rule: "xgrammar-structural-tag", pattern: /Invalid structural tag specification/u },
  { rule: "guidance-grammar", pattern: /Invalid grammar specification/u },
  { rule: "no-grammar-backend", pattern: /No compatible structured output backend was found/u },
  { rule: "gbnf-conversion", pattern: /JSON schema conversion failed/u },
] as const satisfies readonly SchemaRejectionRow[];

// A 400 that names a schema, a grammar or the response format but matches no row: logged, never guessed at.
const SCHEMA_SHAPED_BODY = /schema|grammar|response_format/iu;

type SchemaRejection = (typeof SCHEMA_REJECTIONS)[number];

// The violation a matched row reports: the row's own words and the counts the body quotes, never the body's text.
type RejectionViolation =
  | (Extract<WireSchemaViolation, { readonly kind: "vendor-refused" }> & { readonly rule: SchemaRejection["rule"] })
  | Extract<WireSchemaViolation, { readonly count: number }>;

function rejectionViolation(row: SchemaRejection, match: RegExpExecArray, mode: WireSchemaMode): RejectionViolation {
  if (!("ceiling" in row)) {
    return { kind: "vendor-refused", mode, rule: row.rule };
  }
  return { kind: row.ceiling, mode, count: Number(match[1]), limit: Number(match[2]) };
}

// The refusal as the plan's typed violation, keeping the failure's provenance (status, request id) on the outer error.
function schemaRejected(failure: ProviderError, violation: WireSchemaViolation, model: ModelId): ProviderError {
  return new ProviderError({
    ...failure.carried(),
    kind: "invalid",
    retryable: false,
    message: failure.message,
    model,
    detail: ownText`${SCHEMA_REJECTED_DETAIL}`,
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
function withSchemaRejection(failure: ProviderError, error: unknown, ctx: SchemaRejectionContext): ProviderError {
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

// The typed failure an SDK wrapper buried, if any. `@ai-sdk/provider-utils`'s `wrapResponseBodyStream` re-wraps
// a mid-stream error as `APICallError("Failed to process successful response", { cause })`, so a refusal a wire's
// own frame seam already typed would otherwise reach the runner as an anonymous status-less error and floor to
// `unknown`, losing the frame name and the route it carried. Read OUR verdict off the chain first.
function causedProviderError(error: unknown): ProviderError | undefined {
  for (const at of causeChain(error)) {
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
 * created. See {@link scrubbedText}'s file header.
 */
export function providerErrorFromHttp(error: unknown, prefix: ScrubbedText, answer: HttpAnswerContext): ProviderError {
  const { secrets, wire, now } = answer;
  const caused = causedProviderError(error);
  if (caused !== undefined) {
    return caused;
  }
  const { status, ...failureClass } = classifyHttpError(error, wire);
  const { kind } = failureClass;
  // A rate limit's `retry-after` (seconds or an HTTP date) is when the service takes the request again; the retry
  // policy waits until then. The SDK's `APICallError` carries the failed response's headers.
  const headers = APICallError.isInstance(error) ? error.responseHeaders : undefined;
  const resetsAt = kind === "rate_limit" && headers !== undefined ? retryAfterResetsAt(headers, now()) : undefined;
  const requestId = requestIdOf(headers, secrets);
  // Every failure's message is the body's own words where it carries any: the SDK keeps only the status text for a
  // bare-string `error`, so a refusal would otherwise show its label alone.
  const words = refusalWords(upstreamBody(error), secrets);
  const safe = words ?? scrubbedText(errorMessage(error), secrets);
  // A credential-bearing boundary never retains the raw thrown object: SDK and fetch errors can carry reflected bodies,
  // headers and nested causes as enumerable fields that a later logger serializes. It keeps the classified status and the
  // sanitized message, with `scrubbedCause`'s rebuild in place of that graph.
  //
  // The test is the caller's declared nature, not `secrets.length`: a keyed path can hold an empty set (a no-auth custom
  // endpoint whose `includeBody` carries key-in-body auth), and it must still be guarded. Only the explicit keyless
  // constant licenses retaining the raw graph.
  const cause = scrubbedCause(error, secrets);
  return new ProviderError({
    ...failureClass,
    message: ownText`${prefix}: ${safe}`,
    ...(status !== undefined ? { apiErrorStatus: status } : {}),
    ...credentialDetail(kind, upstreamBody(error), wire),
    ...(resetsAt !== undefined ? { resetsAt } : {}),
    ...(requestId !== undefined ? { requestId } : {}),
    cause,
  });
}

/** What a chat turn's failure is read against: who answered, and the schema the turn asked for. */
export interface TurnFailureReading extends HttpAnswerContext, SchemaRejectionContext {
  readonly label: ScrubbedText;
}

/** The reading of a chat turn's failure every hosted wire shares: a {@link ProviderError} already typed passes through,
 *  else the HTTP failure is classified and a schema refusal in it is named. A wire adds its own server-stated readings
 *  on top of this one (`turnFailureClassifier` for the OpenAI-compatible wire). */
export function typedTurnFailure(error: unknown, reading: TurnFailureReading): ProviderError {
  if (error instanceof ProviderError) {
    return error;
  }
  const { label, secrets, wire, now } = reading;
  return withSchemaRejection(providerErrorFromHttp(error, label, { secrets, wire, now }), error, {
    log: reading.log,
    model: reading.model,
    mode: reading.mode,
    secrets,
  });
}

/** A failure a media or embedding runner lets out: a {@link ProviderError} it already raised goes through, anything else is
 *  classified with the scrub set of the connection the call carried, a rate limit's reset read on `now`. */
export function providerErrorOf(error: unknown, label: ScrubbedText, connection: Resolved, now: Clock): ProviderError {
  return error instanceof ProviderError ? error : providerErrorFromHttp(error, label, { secrets: resolvedScrubSet(connection), wire: connection.wire, now });
}
