// `createInferenceRuntime(deps)` is the one runtime surface: resolve, availability, the executor, capabilities, the
// funnel, `roleClientsFor`, catalogs, diagnostics and providers. `domain/connection` and the composition root call these
// and nothing deeper; backends, credentials and the mirrors never leave the package. This file holds the door's
// re-exports and the wiring only; the mirrors, the warms and the reads it composes live in `roles/`. Construction is
// async because the provider registry reads the runtime rows once at boot; every later read is in-memory.

import { createWireCaptureScope } from "#backends/http";
import { createProviderRegistry } from "./backends/providers.ts";
import { createCatalogListing } from "./catalog/listing.ts";
import type { InferenceRuntime } from "./contract/api.ts";
import type { InferenceDeps } from "./contract/runtime.ts";
import type { ResolverContext } from "./contract/task-resolution.ts";
import { checkAvailability, embeddingExecution, loadVerdict, modelRetirement, modelTasks, resolveEmbed, resolveTask } from "./resolve/index.ts";
import { buildBackends } from "./roles/backends.ts";
import { createCatalogMirrors } from "./roles/catalog-mirrors.ts";
import { createCatalogWarms } from "./roles/catalog-warms.ts";
import { createProviderDiagnostics } from "./roles/diagnostics.ts";
import { createDocumentUploads } from "./roles/document-upload.ts";
import { createProviderExecutor } from "./roles/executor.ts";
import { createRoleClientsFor } from "./roles/role-clients.ts";
import {
  builtinCatalogRead,
  capabilityReads,
  catalogRefresh,
  modelKindRead,
  ownedConnectionRead,
  providersAvailable,
  tokenReads,
} from "./roles/runtime-reads.ts";
import { wordedIntent } from "./roles/words.ts";

export type { ModelDeltaSink, ResolvedWarning } from "@orb/contracts/inference";
export type { SummarizeResult } from "@orb/contracts/providers";
export { cachePolicyContextOf, responseReplaySupportedFor } from "#backends/http";
export { cacheDepthCovering, rowIndexAtCacheDepth } from "#backends/wire";
export { claudeRuntimeScopeOf } from "./backends/agent-sdk/env.ts";
export { availableClaudeExecutable } from "./backends/agent-sdk/executable.ts";
export { AGENT_SDK_PLUGIN_FILES } from "./backends/agent-sdk/runtime-plugin.ts";
export type { AgentSdkNativeOptions, AgentSdkQuery, AgentSdkSpawn } from "./contract/agent-sdk-native.ts";
export type { WireCaptureControl } from "./contract/backend.ts";
export type { LocalLightPrefetchTarget } from "./contract/backend-lifetimes.ts";
export { LOCAL_LIGHT_LOAD_PRIORITY } from "./contract/backend-lifetimes.ts";
export type {
  AgentSdkSessionId,
  AssistantContentPart,
  ChatEvent,
  ChatHistoryMessage,
  ChatRequest,
  ChatResult,
  ChatRunnerEvent,
  ChatTool,
  ChatToolDefinition,
  ChatToolExecution,
  ChatToolOffer,
  ChatTurnInput,
  ChatTurnTools,
  ChosenRoute,
  EmbeddingExecution,
  GeneratedImage,
  GenerationObservationCallback,
  HistoryMediaKind,
  ImageGenerateRequest,
  OwnSpanAttrs,
  ProviderErrorKind,
  ProviderExecutor,
  Resolved,
  ResolvedReasoning,
  RoleClientsWithSignal,
  ScrubbedText,
  SessionEntryWriter,
  StructuredRetrySummary,
  ToolCallInput,
  UserContentPart,
  VectorWidthMismatch,
  WireMeta,
} from "./contract/index.ts";
export {
  GenerationObservationPersistenceError,
  generationOf,
  generationReadOf,
  mediaKindOfType,
  mediaPart,
  NO_PROVIDER_SECRETS,
  ownText,
  ProviderError,
  postureOfTask,
  providerItemPart,
  quotedText,
  reasoningPart,
  reasoningPartsFor,
  replayableReasoningParts,
  routesOf,
  StructuredOutputError,
  statedOnConnection,
  textPart,
  toolCallPart,
  toolCallReplayMetaOf,
  toolCallReplayOf,
  toolResultRow,
  toolResultText,
  withPresetWindow,
} from "./contract/index.ts";
export type { LoadTransformersKernel, LocalLightKernelModule } from "./contract/local-light-kernel.ts";
export type { ProviderRegistry } from "./contract/registry.ts";
export type {
  BindingStore,
  ClaudeRuntimeScope,
  ConnectionStore,
  DocumentUploadStore,
  InferenceDeps,
  LocalLightModelCache,
  LocalLightModelSlot,
  ProviderSnapshot,
  ProviderStore,
  SnapshotStore,
  StoredConnectionRead,
  WordedIntentOp,
} from "./contract/runtime.ts";
export { LOCAL_LIGHT_MODEL_SLOTS } from "./contract/runtime.ts";
export type { ResolveArgs, ResolveOutcome } from "./contract/task-resolution.ts";
// The route a turn is sent on and what it carries there, asked before the request exists: every pre-turn question a
// caller asks reads this answer, never the connection's first offered route.
export type { ForcedToolRoundInput, StructuredRoundSend, ToolListing, TurnAsk, TurnAskFamily, TurnRoute, TurnSystemRows } from "./contract/turn-route.ts";
// A chat turn's params with its word lists expanded once, for the turn-route door and the send alike (D358).
export type { SentIntent, WordedIntent, WordFreeIntent } from "./contract/words.ts";
export { resolveCachePolicy } from "./plan/cache.ts";
export { structuredFitFor } from "./plan/compose.ts";
export { presetCarriageOf } from "./plan/preset-carriage.ts";
// `resolveCarryReasoning` is exported beside the whole funnel because the chat engine needs exactly one of its answers
// before the first wire call: the `conversation` rung materializes prior thinking at the history-build seam, which runs
// upstream of `resolveChat`. One policy home, two readers.
export { resolveCarryReasoning } from "./plan/reasoning.ts";
export { resolveChat } from "./plan/request.ts";
export { planStructuredFor } from "./plan/structured.ts";
// The label half of the funnel's answer: `resolveChat` says what a turn sends, and this says which rung produced
// each value. The preset deck and a build step's trace both read it, so neither can drift from the other.
export {
  effectiveKnobReadings,
  isResolveRefusal,
  localLightTargetOf,
  NoConnectionError,
  requiresHubModelId,
  resolveSideGenSampling,
  supportsManagedCompaction,
} from "./resolve/index.ts";
export type { AttachmentVerdict } from "./roles/attachment-fit.ts";
// The chat turn's one neutral-to-backend projection: a caller hands over a history array and its tools as definitions
// and an execute callback, and never branches on the connection's wire itself.
export { toChatRequest, wireToolsOf } from "./roles/chat-request.ts";
// The two non-turn chat calls behind neutral inputs: a structured-output call and a forced tool round.
export {
  runStructuredChat,
  toForcedToolRoundRequest,
} from "./roles/chat-rounds.ts";
export { unavailableRefusal } from "./roles/role-clients.ts";
export { soleItemText, soleReplyOf } from "./roles/sole-item.ts";
export { isStructuredTurnFailure, runStructuredTurn } from "./roles/structured-turn.ts";
// The door's questions, one builder per send family: the send and its previews read one minted ask.
export type { ChatSendAsk, ChatSendFamily, ChatTurnAsk } from "./roles/turn-ask.ts";
export {
  BREAKERS_AS_WRITTEN,
  buddyItemAsk,
  buddyTurnAsk,
  chatTurnAsk,
  foldedTurnAsk,
  forcedRoundAsk,
  NO_TOOLS,
  quietTurnAsk,
  sideGenAsk,
  structuredRoundAsk,
  structuredRoundSend,
} from "./roles/turn-ask.ts";
export { turnAttachmentVerdict, turnRouteOf } from "./roles/turn-route.ts";
export { presetRouteOf } from "./route/index.ts";

export async function createInferenceRuntime(deps: InferenceDeps): Promise<InferenceRuntime> {
  const registry = await createProviderRegistry(deps.providerStore);
  // Scoped capture is the runtime's own: it holds the control the operator arms, so the sink sees nothing until then.
  const wireCapture = deps.captureWire !== undefined && deps.captureWireScoped === true ? createWireCaptureScope() : undefined;
  const built = buildBackends(deps, wireCapture);
  const mirrors = createCatalogMirrors(deps, registry, built);
  const warms = createCatalogWarms(deps, registry, built, mirrors);
  const ctx: ResolverContext = {
    deps,
    registry,
    openRouterCatalog: mirrors.openRouterCatalog,
    endpointModels: mirrors.endpointModels,
    agentSdkCatalog: mirrors.agentSdkCatalog,
    warmOpenRouter: warms.warmOpenRouter,
    warmEndpoint: warms.warmEndpoint,
    warmAgentSdk: warms.warmAgentSdk,
    detectedServer: mirrors.detectedServer,
    readsFacts: mirrors.readsFacts,
    oneFactsChange: mirrors.oneFactsChange,
    warmDetect: warms.warmDetect,
  };
  const ownedConnection = ownedConnectionRead(deps);
  const executor = createProviderExecutor({
    registry: built.registry,
    span: deps.span,
    beginEmbeddingAccounting: deps.beginEmbeddingAccounting,
    readOwnedConnection: ownedConnection,
    resolveCredential: deps.resolveCredential,
    log: deps.log,
    onAuthFailed: deps.onAuthFailed,
    readWordLists: deps.readWordLists,
    now: deps.now,
    documents: createDocumentUploads({
      store: deps.documentUploads,
      fetch: deps.sdkFetch,
      scheduleTimeout: deps.scheduleTimeout,
      now: deps.now,
      superviseDetached: deps.superviseDetached,
    }),
  });
  const diagnostics = createProviderDiagnostics(built.registry);
  const probe = built.openAiCompat.reachability.probe;
  const catalogModels = createCatalogListing({
    scheduleTimeout: deps.scheduleTimeout,
    now: deps.now,
    resolveCredential: deps.resolveCredential,
    fetch: deps.sdkFetch,
    warn: (fields, message) => {
      deps.log.warn(fields, message);
    },
    warmOpenRouter: warms.warmOpenRouterCatalog,
    get listAgentSdk(): typeof warms.listAgentSdkCatalog | undefined {
      return built.agentSdk === undefined ? undefined : warms.listAgentSdkCatalog;
    },
    listModels: diagnostics.listModels,
  });

  return {
    resolve: (args) => resolveTask(ctx, args),
    availability: (args) => checkAvailability(ctx, built.registry, { probe, loadFailed: built.localLight.loadFailed }, args),
    loadVerdict: (resolved) => loadVerdict(built.localLight.loadFailed, resolved),
    modelKind: modelKindRead(ctx),
    executor,
    wordedIntent: (connection, intent, names) => wordedIntent(deps.readWordLists, connection, intent, names),
    wireCapture,
    embeddingExecution,
    modelTasks: (connection, read) => modelTasks(ctx, connection, read),
    modelRetirement: (connection) => modelRetirement(ctx, connection),
    capabilities: capabilityReads(ctx, ownedConnection),
    funnel: { embed: resolveEmbed },
    roleClientsFor: createRoleClientsFor({ ctx, executor, log: deps.log }),
    catalogs: {
      models: catalogModels,
      builtin: builtinCatalogRead(registry),
      refresh: catalogRefresh(registry, mirrors, warms),
      invalidateEndpoint: mirrors.invalidateEndpoint,
      releaseAgentSdkCatalog: mirrors.releaseAgentSdkCatalog,
      ...tokenReads(deps, built, warms),
    },
    diagnostics,
    providers: {
      registry,
      available: providersAvailable(registry, built),
      createAdmin: registry.createAdmin,
      updateAdmin: registry.updateAdmin,
      drop: registry.drop,
      registerPlugin: registry.registerPlugin,
      dropPlugin: registry.dropPlugin,
    },
    agentSdk: { cancel: built.cancel, settle: built.settle },
    localLight: {
      prefetch: built.localLight.prefetch,
      readiness: built.localLight.readiness,
      embedSpace: built.localLight.embedSpace,
      close: built.localLight.close,
      settle: built.localLight.settle,
    },
  };
}

export type { InferenceRuntime, ModelTasksRead } from "./contract/api.ts";
