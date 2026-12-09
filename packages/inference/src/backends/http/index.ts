// The HTTP transport door: fetch, abort, retry, SSE, error classification, the provider log and the response cache
// every backend and reader shares. Only what another module imports is forwarded.

export { deadlineSignal, flattenAbortSignal } from "./abort-flatten.ts";
export { abortableWait, RESOLUTION_ABORTED_MESSAGE, requireActiveSignal } from "./abort-wait.ts";
export { overreadLimit, readCapped, readCappedStream, scrubbedBodyText } from "./capped-body.ts";
export { createWireCaptureScope } from "./capture-scope.ts";
export {
  badRequestCodeOf,
  classifyHttpStatus,
  extractHttpErrorDiagnostic,
  judgesTheKey,
  providerErrorFromHttp,
  providerErrorOf,
  refusalWords,
  refusedRequestFieldOf,
  withSchemaRejection,
} from "./error-classify.ts";
export {
  authHeaders,
  BEARER_HEADER,
  bodyByteReader,
  fetchJson,
  isRedirect,
  keyCheckUrl,
  openAiPath,
  redirectRefusal,
  requestUrlOf,
  SERVER_READ_TIMEOUT_MS,
  serverRootOf,
  transportError,
  withoutEmptyKeyHeader,
} from "./fetch-json.ts";
export { observeChatResult } from "./generation-observation.ts";
export { isIdleTrip, turnAbortSignal } from "./idle-timeout.ts";
export { createLiveEvents } from "./live-events.ts";
export {
  EMBED_CLAMPED_EVENT,
  logTaskWarnings,
  PROVIDER_CACHE_DEPTH_UNREACHABLE_EVENT,
  PROVIDER_CACHE_SYSTEM_DYNAMIC_EVENT,
  PROVIDER_COMPACTION_EVENT,
  PROVIDER_DRIFT_EVENT,
  PROVIDER_ERROR_EVENT,
  PROVIDER_LEAK_EVENT,
  PROVIDER_RATE_LIMIT_EVENT,
  PROVIDER_REFUSAL_EVENT,
  PROVIDER_RESOLVE_WARNING_EVENT,
  PROVIDER_RETRY_EVENT,
  PROVIDER_SESSION_EVENT,
  PROVIDER_TERMINAL_TOOLS_EVENT,
  PROVIDER_THINKING_DROPPED_EVENT,
  PROVIDER_TURN_EVENT,
  PROVIDER_UNMODELLED_EVENT,
  providerLogger,
  RERANK_CLAMPED_EVENT,
} from "./provider-log.ts";
export { rateLimitCanaryEvent, rateLimitFromHeaders } from "./rate-limit-headers.ts";
export { requestIdsFromHeaders } from "./request-ids.ts";
export type { ChatPromptCacheFields, ImplicitPromptCacheFields } from "./response-cache.ts";
export {
  breakpointKeepsLong,
  cachePolicyContextOf,
  implicitPromptCacheFields,
  responseCacheHeaders,
  responseCacheOf,
  responseReplaySupportedFor,
  speaksResponseReplay,
} from "./response-cache.ts";
export { runWithPreCommitRetry } from "./retry.ts";
export { NO_PROVIDER_SECRETS, resolvedScrubSet, sanitizeApiError } from "./sanitize.ts";
export { redactHeaders, redactSecretsFromText, secretHeaderValues } from "./secret-scrub.ts";
export { encodeSseData, parseOpenAiSse, SSE_BUFFER_LIMIT, SSE_DONE_LINE, sseDataPayload, sseFrameTransform } from "./sse.ts";
export { waitForTimeout } from "./timers.ts";
export { emitTurnSpanEvents } from "./turn-span.ts";
export { CONTENT_TYPE, ERROR_BODY_LIMIT, EVENT_STREAM, JSON_CONTENT_TYPE, MODELS_PATH, SSE_DONE, TRAILING_SLASH_RE } from "./wire-literals.ts";
