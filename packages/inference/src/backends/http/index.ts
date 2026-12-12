// The HTTP transport door: fetch, abort, retry, SSE, error classification, the provider log and the response cache
// every backend and reader shares. Only what another module imports is forwarded.

export { EMBED_CLAMPED_EVENT, RERANK_CLAMPED_EVENT } from "#src/contract/provider-events.ts";
export {
  NO_PROVIDER_SECRETS,
  quotedFields,
  quotedText,
  resolvedScrubSet,
  sanitizeApiError,
  scrubbedCause,
  scrubbedError,
  scrubbedProviderError,
  scrubbedText,
} from "#src/contract/sanitize.ts";
export { redactHeaders, redactSecretsFromText } from "#src/contract/secret-scrub.ts";
export { deadlineSignal, flattenAbortSignal } from "./abort-flatten.ts";
export { cutOffReading, overreadLimit, readCapped, readCappedStream, readSuccessBody, scrubbedBodyText, scrubbedWireText } from "./capped-body.ts";
export { createWireCaptureScope } from "./capture-scope.ts";
export {
  badRequestCodeOf,
  classifyHttpStatus,
  extractHttpErrorDiagnostic,
  judgesTheKey,
  providerErrorOf,
  refusalWords,
  refusedRequestFieldOf,
  typedTurnFailure,
} from "./error-classify.ts";
export {
  authHeaders,
  BEARER_HEADER,
  fetchJson,
  isRedirect,
  keyCheckUrl,
  notJsonReply,
  openAiPath,
  pinnedGet,
  redirectRefusal,
  requestUrlOf,
  SERVER_READ_TIMEOUT_MS,
  serverRootOf,
  withoutEmptyKeyHeader,
} from "./fetch-json.ts";
export { observeChatResult } from "./generation-observation.ts";
export { isIdleTrip, requestDeadline, turnAbortSignal } from "./idle-timeout.ts";
export { createLiveEvents } from "./live-events.ts";
export {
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
} from "./provider-log.ts";
export { rateLimitFromHeaders } from "./rate-limit-headers.ts";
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
export { encodeSseData, parseOpenAiSse, SSE_BUFFER_LIMIT, SSE_DONE_LINE, sseDataPayload, sseFrameTransform } from "./sse.ts";
export { abortableSleep } from "./timers.ts";
export { finishedTurn } from "./turn-finish.ts";
export { cacheHitRatioOf, emitTurnSpanEvents } from "./turn-span.ts";
export {
  CONTENT_TYPE,
  ERROR_BODY_LIMIT,
  EVENT_STREAM,
  IMAGE_REPLY_BODY_LIMIT,
  JSON_CONTENT_TYPE,
  MODELS_PATH,
  SSE_DONE,
  SUCCESS_BODY_LIMIT,
  TRAILING_SLASH_RE,
} from "./wire-literals.ts";
export { forEachConcurrent } from "./worker-pool.ts";
