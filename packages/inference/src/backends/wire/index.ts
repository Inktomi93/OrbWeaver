// The wire-shaping door: cache markers, request bodies, witnesses, list decoding and the copy every backend and reader
// shares. Only what another module imports is forwarded.

export { anthImageBlockOf, toAnthImageBlock } from "./anth-image-block.ts";
export { effortWordOf } from "./applied-effort.ts";
export {
  automaticCachePlan,
  breakpointsOf,
  cacheDepthCovering,
  explicitCachePlan,
  placeExplicitCacheMarkers,
  rowIndexAtCacheDepth,
} from "./cache-control.ts";
export { CHAT_REQUEST_WITNESS, requestFieldWarnings } from "./chat-request-witness.ts";
export { contextCompressionBody } from "./context-compression.ts";
export { embeddingCostOf, embeddingReplyShape } from "./embedding-cost.ts";
export { decodeEmbeddingVector } from "./embedding-decode.ts";
export type { EmbedClamp } from "./embedding-input.ts";
export {
  clampEmbedInput,
  DEFAULT_INPUT_TYPES,
  DOC_INSTRUCTION,
  embeddingCountRefusal,
  embeddingPrompt,
  fitToDim,
  INPUT_TYPE_KEY,
  QUERY_INSTRUCTION,
  soleOf,
} from "./embedding-input.ts";
export {
  namedItems,
  needsServerUrlReason,
  noPriceMarkersLine,
  refusedLimitsLine,
  runtimeAbsentReason,
  SKIP_REASONS_SHOWN,
  savedCredentialOnlyReason,
  unknownModalitiesLine,
  unpinnedWindowLine,
  unreadPriceOverridesLine,
  unservedRowsLine,
} from "./list-copy.ts";
export { listBaseUrl, listHeaders, modelsDialOf, readPagedList } from "./list-dial.ts";
export { decodeRows, reportSkipped, rowName } from "./list-rows.ts";
export type { LogprobTap } from "./logprobs.ts";
export { chatLogprobsBody, logprobTap, withGoogleLogprobs, withResponsesLogprobs } from "./logprobs.ts";
export type { ListedCatalogEntry, ListingDoor } from "./model-listing.ts";
export { bareCatalogEntry, credentialHealthOfList, failedListing, listEnvelopeOf, listingOf, scrubbedReason } from "./model-listing.ts";
export { ownServerRefusals } from "./own-server-refusals.ts";
export { agentSdkVariantMetadata, prefixBindingDropsOf, systemFingerprintOf, variantProviderMetadataOf } from "./provider-metadata.ts";
export { servedTierWarnings } from "./served-tier.ts";
export type { CutToolCall, DrainCallbacks, MeasuredCost, StreamDrain } from "./turn-report.ts";
export type { WitnessBook, WitnessKind } from "./unmodelled-witness.ts";
export { createWitnessLog, foldWitnesses, hasOutcome, refuseWitnessedCut, unmodelledWarnings, witnessBook } from "./unmodelled-witness.ts";
export { asksEcho, echoedBodyOf, upstreamEchoOf } from "./upstream-echo.ts";
export { upstreamRoutingBody } from "./upstream-routing.ts";
export { customParameterIgnored, userBodyOf } from "./user-body.ts";
export type { MetadataTable } from "./vendor-metadata-witness.ts";
export { fieldsReadBy, foldUnnamedFields, METADATA_READER, VENDOR_METADATA_WITNESS, witnessUnnamedFields } from "./vendor-metadata-witness.ts";
