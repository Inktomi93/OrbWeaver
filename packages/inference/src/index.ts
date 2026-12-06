// `createInferenceRuntime(deps)` — THE ONE runtime surface (§3.3). `domain/connection` and the composition
// root call these and nothing deeper: resolve · availability · the executor · capabilities · the funnel ·
// `roleClientsFor` · catalogs · diagnostics · providers. Backends, credentials and the mirrors never leave
// this file (§12 resolve-time enforcement). Construction is async because the provider registry reads the
// runtime rows once at boot; every later read is in-memory.

import { AsyncLocalStorage } from "node:async_hooks";
import type {
  AgentSdkModel,
  CapabilityExplanation,
  CatalogRefreshOutcome,
  ModelCatalogEntry,
  ModelInfoApi,
  ModelKind,
  ProviderAvailability,
  ProviderDef,
  ProviderId,
  TokenizeResult,
  UserConnection,
} from "@orb/contracts/inference";
import { agentSdkModelSchema, catalogReaderOf, connectionTasks, modelCatalogEntrySchema, providerWire } from "@orb/contracts/inference";
import type { ModelId, UserConnectionId, UserCredentialId, UserId } from "@orb/kit/ids";
import { z } from "zod";
import { findModel } from "#identity";
import { claudeRuntimeScopeOf } from "./backends/agent-sdk/env.ts";
import { fetchAnthropicModels } from "./backends/anthropic-messages/index.ts";
import { createWireCaptureScope } from "./backends/http/capture-scope.ts";
import { cachePolicyContextOf, responseReplaySupportedFor } from "./backends/http/response-cache.ts";
import { NO_PROVIDER_SECRETS, resolvedScrubSet } from "./backends/http/sanitize.ts";
import type { ProxyReadiness } from "./backends/openai-compat/tokenize-copy.ts";
import { proxySilentLine, TOKENIZER_GATE_REASONS } from "./backends/openai-compat/tokenize-copy.ts";
import { measureTokensFor, tokenTargetOf } from "./backends/openai-compat/tokens.ts";
import { createProviderRegistry } from "./backends/providers.ts";
import { scrubbedReason } from "./backends/wire/model-listing.ts";
import { detectServer, fetchProxyLane, ProxyModelNotLoaded, proxyModelReady, proxyUpstreamBase, proxyUpstreamUrl, whileLoaded } from "./catalog/detect.ts";
import { fetchEndpointModels, probeListedModel } from "./catalog/endpoint.ts";
import { fetchGoogleModels } from "./catalog/google.ts";
import { joinedWarms } from "./catalog/joined-warm.ts";
import { builtinCatalog, createCatalogListing, refreshOutcomeOf } from "./catalog/listing.ts";
import { createMirror } from "./catalog/mirror.ts";
import { fetchOpenRouterCatalog } from "./catalog/openrouter.ts";
import type { CapabilityRead, InferenceRuntime } from "./contract/api.ts";
import type { DetectArgs, EndpointFetchArgs, Mirror, MirrorDeps } from "./contract/catalog.ts";
import type { AgentSdkCatalogKey } from "./contract/catalog-keys.ts";
import {
  AGENT_SDK_CATALOG_PREFIX,
  agentSdkCatalogKey,
  ENDPOINT_CATALOG_PREFIX,
  endpointCatalogKey,
  endpointCatalogPrefix,
  endpointDetectKey,
} from "./contract/catalog-keys.ts";
import { ProviderError } from "./contract/errors.ts";
import type { DetectedServer, EndpointModel, InferenceDeps, MirrorWarm, SpawnIdentity } from "./contract/runtime.ts";
import { detectedServerSchema, endpointModelsSchema } from "./contract/runtime.ts";
import type { ResolverContext } from "./contract/task-resolution.ts";
import { passageCounterOf, planTokenCount } from "./plan/tokens.ts";
import {
  behaveAs,
  catalogUrl,
  checkAvailability,
  connectionNotFoundMessage,
  detectionUrl,
  discoveredKind,
  embeddingExecution,
  endpointMirrorTenant,
  hydrateDetect,
  loadVerdict,
  modelInfoApiOf,
  modelTasks,
  ownServerFeaturesOffered,
  resolveEmbed,
  resolveTask,
  resolveTaskExplanation,
  resolveTaskWithBaseline,
  serverDetectUrl,
} from "./resolve/index.ts";
import { buildBackends } from "./roles/backends.ts";
import { createProviderDiagnostics } from "./roles/diagnostics.ts";
import { createProviderExecutor } from "./roles/executor.ts";
import { createRoleClientsFor } from "./roles/role-clients.ts";

export type { ModelDeltaSink, ResolvedWarning } from "@orb/contracts/inference";
export type { SummarizeResult } from "@orb/contracts/providers";
export { claudeRuntimeScopeOf } from "./backends/agent-sdk/env.ts";
export { availableClaudeExecutable } from "./backends/agent-sdk/executable.ts";
export { supportsToolInputExamples } from "./backends/anthropic-messages/model.ts";
export { cachePolicyContextOf, responseReplaySupportedFor } from "./backends/http/response-cache.ts";
export { cacheDepthCovering, preservesCacheBlockEnds, rowIndexAtCacheDepth } from "./backends/wire/cache-control.ts";
export type { AgentSdkNativeOptions, AgentSdkQuery, AgentSdkSpawn } from "./contract/agent-sdk-native.ts";
export type { WireCaptureControl } from "./contract/backend.ts";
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
  ClaudeRuntimeScope,
  EmbeddingExecution,
  ForcedToolRoundInput,
  GeneratedImage,
  GenerationObservationCallback,
  HistoryMediaKind,
  HistoryRow,
  ImageGenerateRequest,
  LocalLightModelSlot,
  ProviderErrorKind,
  ProviderExecutor,
  Resolved,
  ResolvedReasoning,
  RoleClientsWithSignal,
  SessionEntryWriter,
  StoredConnectionRead,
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
  LOCAL_LIGHT_MODEL_SLOTS,
  mediaPart,
  ProviderError,
  postureOfTask,
  reasoningPart,
  StructuredOutputError,
  statedOnConnection,
  textPart,
  thoughtSignatureOf,
  toolCallPart,
  toolResultRow,
  toolResultText,
  withPresetWindow,
} from "./contract/index.ts";
export type { LocalLightModelCache, LocalLightPrefetchTarget } from "./contract/local-light.ts";
export type { LoadTransformersKernel, LocalLightKernelModule } from "./contract/local-light-kernel.ts";
export type { ProviderRegistry } from "./contract/registry.ts";
export type { BindingStore, ConnectionStore, InferenceDeps, ProviderSnapshot, ProviderStore, SnapshotStore } from "./contract/runtime.ts";
export type { ResolveArgs, ResolveOutcome } from "./contract/task-resolution.ts";
export { resolveCachePolicy } from "./plan/cache.ts";
// `resolveCarryReasoning` is exported BESIDE the whole funnel because the chat engine needs exactly one of
// its answers BEFORE the first wire call: the `conversation` rung materializes prior thinking at the
// history-build seam, which runs upstream of `resolveChat`. One policy home, two readers (§8.8).
export type { PrefillFit } from "./plan/compose.ts";
export { prefillFitFor, structuredFitFor } from "./plan/compose.ts";
export { presetCarriageOf } from "./plan/preset-carriage.ts";
export { resolveCarryReasoning } from "./plan/reasoning.ts";
export { resolveChat } from "./plan/request.ts";
export { planStructuredFor } from "./plan/structured.ts";
// The label half of the funnel's answer: `resolveChat` says what a turn sends, and this says which rung produced
// each value. The preset deck and a build step's trace both read it, so neither can drift from the other.
export {
  effectiveKnobReadings,
  isResolveRefusal,
  NoConnectionError,
  requiresHubModelId,
  resolveSideGenSampling,
  supportsManagedCompaction,
} from "./resolve/index.ts";
// The chat turn's ONE neutral-to-backend projection: a caller hands over a history array and its tools as
// definitions + an execute callback, and never branches on the connection's wire itself.
export { toChatRequest, wireToolsOf } from "./roles/chat-request.ts";
// The two non-turn chat calls behind neutral inputs: a structured-output call and a forced tool round.
export {
  carriesForcedToolRound,
  carriesOfferedTools,
  carriesStructured,
  forcesToolRound,
  runStructuredChat,
  toForcedToolRoundRequest,
} from "./roles/chat-rounds.ts";
export { unavailableRefusal } from "./roles/role-clients.ts";
export { isStructuredTurnFailure, runStructuredTurn } from "./roles/structured-turn.ts";

const OPENROUTER_CATALOG_KEY = "catalog:openrouter";
// What a caller that stops waiting on the daemon catalog is told.
const AGENT_SDK_WARM_CANCELLED = "the Claude runtime model listing was cancelled";
/** The provider row the keyless catalog read is keyed on, and the id its warn line names. */
const OPENROUTER_PROVIDER_ID = "openrouter";

/** The kind a row whose model no evidence describes is read as. */
const DEFAULT_MODEL_KIND: ModelKind = "generation";

function requireProvider(provider: ProviderDef | undefined, providerId: ProviderId): ProviderDef {
  if (provider === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `provider "${providerId}" is not registered` });
  }
  return provider;
}

/** The ONE refusal an id-taking runtime read answers with when the row is not the caller's — whether it is a
 *  STRANGER'S row or NO row at all. The two answers are deliberately identical, kind AND text (the text comes
 *  from the resolver's shared {@link connectionNotFoundMessage}, whose header states the rule): two
 *  distinguishable refusals are an existence oracle for any id a caller can type, and a kind-only collapse
 *  would not be enough, because `invalid` is the one arm the transport lets carry its OWN message to the
 *  caller. The domain door pre-gates every id-taking verb with the same refusal
 *  (`domain/connection/contract/errors.ts::ConnectionNotFoundError`); this belt is the defense-in-depth copy
 *  behind it and must never answer more precisely than the door it backs. NO `securityEvent` here, unlike the
 *  resolver's owner fence: that one records a BINDING naming a stranger's row, a domain bug no caller can
 *  provoke, while this id arrives FROM the caller — recording it would let an authenticated stranger fill the
 *  security log by typing ids. */
function connectionNotFound(connectionId: UserConnection["id"]): ProviderError {
  return new ProviderError({ kind: "invalid", retryable: false, message: connectionNotFoundMessage(connectionId) });
}

function requireOwned(ownerId: UserId, connectionId: UserConnection["id"], requestedOwnerId: UserId): void {
  if (ownerId !== requestedOwnerId) {
    throw connectionNotFound(connectionId);
  }
}

// A proxy's per-model answers (its models' servers and their lists) live under its root, so forgetting the proxy's URL
// forgets them too.
function urlDropped(baseUrl: string | undefined, url: string): boolean {
  return baseUrl === undefined || url === baseUrl || url.startsWith(proxyUpstreamUrl(baseUrl, ""));
}
function detectStorePrefixes(baseUrl: string | undefined): readonly string[] {
  return baseUrl === undefined ? [ENDPOINT_CATALOG_PREFIX] : [endpointCatalogPrefix(baseUrl), `${ENDPOINT_CATALOG_PREFIX}${proxyUpstreamUrl(baseUrl, "")}`];
}

/** Whether the warmed list already states this model's window. */
function statesWindow(rows: readonly EndpointModel[], model: ModelId): boolean {
  return typeof findModel(rows, model)?.contextLength === "number";
}

/** The warmed list with the proxy's stated window filled into this model's row, or the lane's row appended when the
 *  list names none for it. */
function withStatedLane(rows: readonly EndpointModel[], lane: EndpointModel, model: ModelId): EndpointModel[] {
  const named = findModel(rows, model);
  return named === undefined ? [...rows, lane] : rows.map((row) => (row === named ? { ...row, contextLength: lane.contextLength } : row));
}

/**
 * A lane the proxy's OpenAI card leaves out is still a lane the engine serves: its own lane list names every configured
 * lane and states each window, without starting one. Fills that window into the warmed list, for a proxy only — any
 * other server's root is not a lane list. A list that already states the window keeps it: the model server's own card
 * is the closer fact, and a read served from memory still owes the one it lacks.
 */
async function fillStatedLane(args: {
  readonly warm: MirrorWarm<EndpointModel[]>;
  readonly detected: DetectedServer | null;
  readonly probe: DetectArgs;
  readonly model: ModelId;
  readonly mirror: Mirror<EndpointModel[]>;
  readonly warn: (message: string) => void;
}): Promise<void> {
  if (!args.warm.ok || args.detected?.proxy === undefined || statesWindow(args.warm.value, args.model)) {
    return;
  }
  let lane: EndpointModel | undefined;
  try {
    lane = await fetchProxyLane({ ...args.probe, model: args.model });
  } catch (error) {
    args.warn(`the engine's lane list did not answer: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  if (lane !== undefined) {
    await args.mirror.amend((rows) => withStatedLane(rows, lane, args.model));
  }
}

export async function createInferenceRuntime(deps: InferenceDeps): Promise<InferenceRuntime> {
  const registry = await createProviderRegistry(deps.providerStore);
  // Scoped capture is the runtime's own: it holds the control the operator arms, so the sink sees nothing until then.
  const wireCapture = deps.captureWire !== undefined && deps.captureWireScoped === true ? createWireCaptureScope() : undefined;
  const built = buildBackends(deps, wireCapture);
  const fetchImpl = deps.sdkFetch;
  // The mirrors each row's facts read now, with the row's owner. A mirror is shared (the router catalog by every row, a
  // detect answer or keyless list by every row on its URL), and any read can bring it a new answer: a turn, a model-list
  // read, the admin refresh or another owner's warm. So the change is told from the mirror to every reader's owner, never
  // by the read that caused it. Each read replaces its row's set, so a row that moved to another list stops hearing the
  // old one. A row can vanish with no read to replace it (a remove racing a read, a user's rows deleted with the user), so
  // the telling asks the store for each reader and drops the ones that are gone.
  const factReaders = new Map<UserConnectionId, { readonly ownerId: UserId; readonly keys: ReadonlySet<string> }>();
  const readsFacts: ResolverContext["readsFacts"] = ({ id, ownerId }, mirrors) => {
    factReaders.set(id, { ownerId, keys: new Set(mirrors.map(({ key }) => key)) });
  };
  const tellFactReaders = async (revised: ReadonlySet<string>): Promise<void> => {
    const readers = [...factReaders].filter(([, reader]) => [...reader.keys].some((key) => revised.has(key)));
    const owners = new Set<UserId>();
    await Promise.all(
      readers.map(async ([connectionId, reader]) => {
        if ((await deps.connections.get(connectionId)) === null) {
          factReaders.delete(connectionId);
        } else {
          owners.add(reader.ownerId);
        }
      }),
    );
    for (const ownerId of owners) {
      deps.onFactsChanged(ownerId);
    }
  };
  // The mirrors one warm revised, gathered so its owners are told once when it ends. A shared fetch another warm started
  // reports to that warm's gathering, which tells every reader of the mirror.
  const warmRevisions = new AsyncLocalStorage<Set<string>>();
  const oneFactsChange: ResolverContext["oneFactsChange"] = async (warm) => {
    const revised = new Set<string>();
    try {
      return await warmRevisions.run(revised, warm);
    } finally {
      await tellFactReaders(revised);
    }
  };
  // `warn` is WRAPPED, never passed as a bare method reference: pino's level methods read `this[writeSym]`, so a
  // detached `deps.log.warn` throws `TypeError: this[writeSym] is not a function` the first time it is CALLED —
  // which is only ever on the mirror's degrade path (`catalog/mirror.ts` warmOnce's catch). A catalog warm that
  // fails for an ordinary reason must degrade to the marked-estimated fallback; a throw from inside its own catch
  // surfaces as an unmapped 500.
  const mirrorDeps: MirrorDeps = {
    now: deps.now,
    snapshotStore: deps.snapshotStore,
    addSpanEvent: deps.addSpanEvent,
    warn: (fields, message) => {
      deps.log.warn(fields, message);
    },
    onRevised: async (key) => {
      const gathering = warmRevisions.getStore();
      if (gathering === undefined) {
        await tellFactReaders(new Set([key]));
      } else {
        gathering.add(key);
      }
    },
  };

  const openRouterCatalog = createMirror<ModelCatalogEntry[], ModelKind>({
    key: OPENROUTER_CATALOG_KEY,
    schema: z.array(modelCatalogEntrySchema),
    deps: mirrorDeps,
  });
  // One daemon catalog per (owner × key), never one per process: a held success, a held failure and a stored snapshot are
  // one key's answer, so no other owner's read and no other key's read is answered from them (D372).
  const agentSdkMirrors = new Map<AgentSdkCatalogKey, Mirror<AgentSdkModel[]>>();
  const agentSdkMirror = (ownerId: UserId, credentialId: UserCredentialId): Mirror<AgentSdkModel[]> => {
    const key = agentSdkCatalogKey(ownerId, credentialId);
    const existing = agentSdkMirrors.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const mirror = createMirror<AgentSdkModel[]>({ key, schema: z.array(agentSdkModelSchema), deps: mirrorDeps });
    agentSdkMirrors.set(key, mirror);
    return mirror;
  };
  // Only a key whose row signs in the way the wire takes has a runtime scope, so only it can list; any other has no
  // catalog to hold.
  const agentSdkCatalog: ResolverContext["agentSdkCatalog"] = ({ ownerId, provider, credentialId }) =>
    credentialId === null || claudeRuntimeScopeOf({ wire: providerWire(provider), auth: provider.auth }, credentialId) === undefined
      ? undefined
      : agentSdkMirror(ownerId, credentialId);
  /** Forget one key's catalog in memory and in the store. The mirror is invalidated first and kept, so a warm in flight
   *  for the old secret cannot publish after the delete, and the next read asks the new secret without the snapshot. A
   *  warm that read the old secret and starts after the release is dropped by the secret check in
   *  {@link warmAgentSdkCatalog}. */
  const releaseAgentSdkCatalog = async (ownerId: UserId, credentialId: UserCredentialId): Promise<void> => {
    const key = agentSdkCatalogKey(ownerId, credentialId);
    agentSdkMirrors.get(key)?.invalidate();
    await deps.snapshotStore.deletePrefix(key);
  };
  const endpointMirrors = new Map<string, { readonly baseUrl: string; readonly mirror: Mirror<EndpointModel[]> }>();
  const endpointModels = (baseUrl: string, modelInfoApi: ModelInfoApi | undefined, tenant: string | null): Mirror<EndpointModel[]> => {
    const key = endpointCatalogKey(baseUrl, modelInfoApi, tenant);
    const existing = endpointMirrors.get(key);
    if (existing !== undefined) {
      return existing.mirror;
    }
    const mirror = createMirror<EndpointModel[]>({ key, schema: endpointModelsSchema, deps: mirrorDeps });
    endpointMirrors.set(key, { baseUrl, mirror });
    return mirror;
  };
  const detectMirrors = new Map<string, Mirror<DetectedServer>>();
  const detectedServer = (baseUrl: string): Mirror<DetectedServer> => {
    const existing = detectMirrors.get(baseUrl);
    if (existing !== undefined) {
      return existing;
    }
    const mirror = createMirror<DetectedServer>({ key: endpointDetectKey(baseUrl), schema: detectedServerSchema, deps: mirrorDeps });
    detectMirrors.set(baseUrl, mirror);
    return mirror;
  };

  /** Every reader's mirror on one URL (or every endpoint mirror), and its detect answer, in memory AND in the
   *  store: a mirror that only forgot its cache would read the persisted row back on the next restart. */
  const invalidateEndpointMirrors = async (baseUrl: string | undefined): Promise<void> => {
    for (const entry of endpointMirrors.values()) {
      if (urlDropped(baseUrl, entry.baseUrl)) {
        entry.mirror.invalidate();
      }
    }
    for (const [url, mirror] of detectMirrors) {
      if (urlDropped(baseUrl, url)) {
        mirror.invalidate();
        // A proxy's models tokenize at their own servers, under its root.
        await built.openAiCompat.tokens.forget(proxyUpstreamBase(url));
      }
    }
    for (const prefix of detectStorePrefixes(baseUrl)) {
      await deps.snapshotStore.deletePrefix(prefix);
    }
    await built.openAiCompat.tokens.forget(baseUrl);
  };
  /** ONE connection's (URL × reader) mirror and its URL's detect answer, in memory and in the store; a sibling
   *  reader's facts on the same URL are another row's and stay. The reader is read BEFORE the detect answer is
   *  forgotten, so the mirror of the server it detected is the one dropped. */
  const invalidateEndpoint = async (connection: UserConnection): Promise<void> => {
    const provider = registry.get(connection.providerId, connection.ownerId);
    const baseUrl = provider?.baseUrl ?? connection.baseUrl;
    if (provider === undefined || baseUrl === null) {
      return;
    }
    // After a restart nothing has read this row's detect answers yet; every key below is named from them.
    await hydrateDetect({ detectedServer }, provider, connection);
    const modelInfoApi = modelInfoApiOf({ detectedServer }, provider, connection);
    const tenant = endpointMirrorTenant(connection);
    const listUrl = catalogUrl({ detectedServer }, behaveAs({ detectedServer }, provider, connection), connection) ?? baseUrl;
    endpointModels(listUrl, modelInfoApi, tenant).invalidate();
    await deps.snapshotStore.deletePrefix(endpointCatalogKey(listUrl, modelInfoApi, tenant));
    const detectUrl = detectionUrl(provider, connection);
    if (detectUrl !== null) {
      // The model's own answer behind a proxy is read before the proxy's is forgotten.
      const serverUrl = serverDetectUrl({ detectedServer }, provider, connection);
      for (const url of new Set([serverUrl ?? detectUrl, detectUrl])) {
        detectedServer(url).invalidate();
        await deps.snapshotStore.deletePrefix(endpointDetectKey(url));
        // The model's own server holds its tokenize answers.
        if (url !== detectUrl) {
          await built.openAiCompat.tokens.forget(proxyUpstreamBase(url));
        }
      }
    }
    // The server may now run another tokenizer (a reloaded model, a new server on the URL).
    await built.openAiCompat.tokens.forget(baseUrl);
  };

  const openRouterBaseUrl = (): string => {
    const row = registry.deploymentRow(OPENROUTER_PROVIDER_ID);
    if (row?.baseUrl === undefined) {
      throw new ProviderError({ kind: "invalid", retryable: false, message: "the openrouter provider row carries no baseUrl" });
    }
    return row.baseUrl;
  };
  // A mirror warm or a listed-model probe is shared by every caller coalesced onto it, so no one caller's cancel may
  // end it: each caller races its own signal against the shared answer (`backends/http/abort-wait.ts`), and each
  // dial keeps its own deadline.
  const sharedWarmSignal = (): AbortSignal => new AbortController().signal;
  const joinAgentSdkWarm = joinedWarms<MirrorWarm<AgentSdkModel[]>>(AGENT_SDK_WARM_CANCELLED);
  // The OpenRouter catalog is keyless: nothing secret rides the dial, so nothing is scrubbed from its reason. A
  // catalog that lost its embeddings or rerank list comes back `partial`, which the mirror serves to the read that
  // asked and never holds or stores. A row the schema cannot read is skipped on the same warn line, and the
  // survivors are held as the complete catalog they are.
  const warmOpenRouterCatalog = (): Promise<MirrorWarm<ModelCatalogEntry[], ModelKind>> =>
    openRouterCatalog.warm(
      () =>
        fetchOpenRouterCatalog({
          fetch: fetchImpl,
          baseUrl: openRouterBaseUrl(),
          signal: sharedWarmSignal(),
          warn: (message) => mirrorDeps.warn({ providerId: OPENROUTER_PROVIDER_ID }, message),
        }),
      NO_PROVIDER_SECRETS,
    );
  const warmOpenRouter = async (): Promise<void> => {
    await warmOpenRouterCatalog();
  };
  // One late probe per listed row: a burst of turns on a newly bound model shares one. Keyed by the row object, so a
  // refreshed list (new rows) never joins, or is overwritten by, a probe that started on the list it replaced.
  const modelProbes = new WeakMap<EndpointModel, Promise<void>>();
  const probeUnprobedModel = (mirror: Mirror<EndpointModel[]>, args: EndpointFetchArgs, model: string): Promise<void> => {
    const listed = mirror.get();
    const row = listed === null ? undefined : findModel(listed, model);
    if (row === undefined || row.probed === true) {
      return Promise.resolve();
    }
    const pending = modelProbes.get(row);
    if (pending !== undefined) {
      return pending;
    }
    const run = probeListedModel(args, row)
      .then((probed) => mirror.amend((rows) => rows.map((candidate) => (candidate === row ? probed : candidate))))
      .finally(() => modelProbes.delete(row));
    modelProbes.set(row, run);
    return run;
  };
  /** What the proxy at `baseUrl` says about this connection's model. A proxy that does not answer is reported, and the
   *  caller reads it as not loaded, so the connection keeps working on what it already holds. */
  const upstreamReadiness = async (
    { model, headers }: { readonly model: string; readonly headers: Readonly<Record<string, string>> | undefined },
    baseUrl: string,
    secret: string | null,
    warn: (message: string) => void,
  ): Promise<ProxyReadiness> => {
    const args = {
      fetch: fetchImpl,
      baseUrl,
      secret,
      headers,
      scheduleTimeout: deps.scheduleTimeout,
      signal: sharedWarmSignal(),
    };
    try {
      return (await proxyModelReady(args, model)) ? "ready" : "stopped";
    } catch (error) {
      warn(`${proxySilentLine(model)}: ${error instanceof Error ? error.message : String(error)}`);
      return "silent";
    }
  };
  /** The fetch that reaches a model's own server. Behind a proxy each request (the list, each probe) asks first whether the
   *  model is still loaded: the model can stop between two requests, and the pass-through would start it again. */
  const modelServerFetch = (
    behindProxy: boolean,
    proxy: { readonly baseUrl: string; readonly secret: string | null; readonly headers: Readonly<Record<string, string>> | undefined },
    model: string,
  ): typeof fetch =>
    behindProxy ? whileLoaded({ ...proxy, fetch: fetchImpl, scheduleTimeout: deps.scheduleTimeout, signal: sharedWarmSignal() }, model) : fetchImpl;
  // An authenticated list is its key's: a warm that listed with a secret the key no longer holds publishes nothing, so a
  // replace's release is not re-seeded by a warm already in flight. The key is re-read and compared in memory, so no stamp
  // or hash of it is held. A list no key signs in to has no secret to go stale.
  const endpointListedWithCurrentSecret = (connection: UserConnection, provider: ProviderDef, secret: string | null): (() => Promise<boolean>) | undefined => {
    const { credentialId } = connection;
    if (credentialId === null) {
      return undefined;
    }
    return async () => (await deps.resolveCredential({ credentialId, ownerId: connection.ownerId, providerId: provider.id })).secret === secret;
  };
  const warmEndpoint: ResolverContext["warmEndpoint"] = async (connection, provider, secret, { modelProbes: probing }) => {
    const baseUrl = provider.baseUrl ?? connection.baseUrl;
    if (baseUrl === null) {
      return;
    }
    const secrets = resolvedScrubSet({ credential: { secret }, transport: connection.transport });
    const modelInfoApi = modelInfoApiOf({ detectedServer }, provider, connection);
    const tenant = endpointMirrorTenant(connection);
    const listUrl = catalogUrl({ detectedServer }, provider, connection) ?? baseUrl;
    const warn = (message: string): void => {
      deps.log.warn({ providerId: provider.id }, message);
    };
    const behindProxy = listUrl !== baseUrl;
    const endpointArgs: EndpointFetchArgs = {
      scheduleTimeout: deps.scheduleTimeout,
      fetch: modelServerFetch(behindProxy, { baseUrl, secret, headers: connection.transport?.headers }, connection.model),
      baseUrl: listUrl,
      secret,
      headers: connection.transport?.headers,
      secrets,
      signal: sharedWarmSignal(),
      modelInfoApi,
      ...(probing ? { probeModel: connection.model } : {}),
      warn,
    };
    // The Anthropic list needs its `anthropic-version` header, which only the provider's own lister sends.
    const wire = providerWire(provider);
    const fetchRows = (): Promise<EndpointModel[]> => {
      if (wire === "google-generative-ai") {
        return fetchGoogleModels({ baseUrl, secret, secrets, label: "Google models", signal: endpointArgs.signal, warn }, fetchImpl, provider.id);
      }
      if (wire === "anthropic-messages") {
        return fetchAnthropicModels({ baseUrl, secret, secrets, label: "Anthropic models", signal: endpointArgs.signal }, fetchImpl);
      }
      return fetchEndpointModels(endpointArgs);
    };
    const mirror = endpointModels(listUrl, modelInfoApi, tenant);
    // Behind a proxy every dial that can reach the model's server (the list, its probe) waits on the proxy saying
    // the model is loaded, because its pass-through starts a stopped one; until then only the stored list is read, so a
    // restarted process keeps the window a loaded model stated.
    const hydrated = await mirror.hydrate();
    const held = hydrated === null ? undefined : findModel(hydrated, connection.model);
    if (
      behindProxy &&
      held?.probed !== true &&
      (await upstreamReadiness({ model: connection.model, headers: connection.transport?.headers }, baseUrl, secret, warn)) !== "ready"
    ) {
      return;
    }
    const warm = await mirror.warm(async () => ({ complete: await fetchRows() }), secrets, endpointListedWithCurrentSecret(connection, provider, secret));
    await fillStatedLane({
      warm,
      detected: detectedServer(baseUrl).get(),
      probe: {
        fetch: fetchImpl,
        baseUrl,
        secret,
        headers: connection.transport?.headers,
        scheduleTimeout: deps.scheduleTimeout,
        signal: sharedWarmSignal(),
      },
      model: connection.model,
      mirror,
      warn,
    });
    // A list warmed for another model on this server, or without probes, carries none of this model's own.
    if (warm.ok && probing && wire === "openai-compat") {
      await probeUnprobedModel(mirror, endpointArgs, connection.model);
    }
  };
  // The daemon runs under the USER's token (`identity.credential`, re-read by id through the credentials door,
  // never hand-minted), and the warm's failure reason is scrubbed of that same token. Its answer is held in that
  // owner's mirror for that key only.
  const warmAgentSdkCatalog = async (identity: SpawnIdentity, signal: AbortSignal): Promise<MirrorWarm<AgentSdkModel[]>> => {
    const agentSdkBackend = built.agentSdk;
    if (agentSdkBackend === undefined) {
      return { ok: false, reason: "The Claude runtime is not installed.", partial: null, missing: [] };
    }
    const secrets = resolvedScrubSet({ credential: identity.credential, transport: null });
    const listModels = (spawnSignal: AbortSignal): Promise<AgentSdkModel[]> => agentSdkBackend.catalog(identity, spawnSignal);
    const { credentialId } = identity.credential;
    const mirror = agentSdkCatalog({ ownerId: identity.ownerId, provider: identity.provider, credentialId });
    if (mirror !== undefined) {
      // The secret is the key's version: the key is re-read through the credentials door and compared in memory, so no
      // stamp or hash of it is held, logged or stored. A key that no longer resolves throws into the warm's failure.
      const listedWithCurrentSecret = async (): Promise<boolean> =>
        (await deps.resolveCredential({ credentialId, ownerId: identity.ownerId, providerId: identity.provider.id })).secret === identity.credential.secret;
      // Every caller asking this key while the daemon answers joins one spawn; the last waiter to abort ends it.
      return await joinAgentSdkWarm(mirror.key, signal, (warmSignal) =>
        mirror.warm(async () => ({ complete: await listModels(warmSignal) }), secrets, listedWithCurrentSecret),
      );
    }
    // No sign-in scope: no key, or a sign-in the wire refuses. The spawn states that refusal, and nothing is held for it
    // or shared, so it runs under this caller's own abort, which is a cancellation, never the refusal.
    try {
      return { ok: true, value: await listModels(signal) };
    } catch (err) {
      if (signal.aborted) {
        throw err;
      }
      return { ok: false, reason: scrubbedReason(err, secrets), partial: null, missing: [] };
    }
  };
  const warmAgentSdk = async (identity: SpawnIdentity, signal: AbortSignal): Promise<void> => {
    await warmAgentSdkCatalog(identity, signal);
  };
  // A draft listing is the owner's check of the key itself, so it asks the daemon every time: a held success would list
  // a key the account has since refused, or one cleared after a revoke, as healthy. A success is still held for the
  // resolves that follow, and a refusal leaves nothing of the earlier answer held.
  const listAgentSdkCatalog = async (identity: SpawnIdentity, signal: AbortSignal): Promise<MirrorWarm<AgentSdkModel[]>> => {
    agentSdkCatalog({ ownerId: identity.ownerId, provider: identity.provider, credentialId: identity.credential.credentialId })?.invalidate();
    return await warmAgentSdkCatalog(identity, signal);
  };
  const warmDetect = async (connection: UserConnection, provider: ProviderDef, secret: string | null): Promise<boolean> => {
    const baseUrl = detectionUrl(provider, connection);
    if (baseUrl === null) {
      return true;
    }
    const secrets = resolvedScrubSet({ credential: { secret }, transport: connection.transport });
    const args = { fetch: fetchImpl, secret, headers: connection.transport?.headers, scheduleTimeout: deps.scheduleTimeout };
    const warmed = await detectedServer(baseUrl).warm(
      async () => ({ complete: await detectServer({ ...args, baseUrl, signal: sharedWarmSignal() }) }),
      secrets,
    );
    const upstream = serverDetectUrl({ detectedServer }, provider, connection);
    // Behind a proxy the model's server is asked only while the proxy reports that model loaded, before every probe:
    // its pass-through would start a stopped model. Otherwise the answer is partial, so nothing is cached, the
    // connection reads its own row, and a later warm asks again.
    if (warmed.ok && upstream !== null && upstream !== baseUrl) {
      const proxied = { ...args, fetch: whileLoaded({ ...args, baseUrl, signal: sharedWarmSignal() }, connection.model) };
      await detectedServer(upstream).warm(async () => {
        try {
          return { complete: await detectServer({ ...proxied, baseUrl: proxyUpstreamBase(upstream), signal: sharedWarmSignal() }) };
        } catch (error) {
          if (!(error instanceof ProxyModelNotLoaded)) {
            throw error;
          }
          return { partial: { server: null }, reason: error.message, missing: [] };
        }
      }, secrets);
    }
    return warmed.ok;
  };

  const ctx: ResolverContext = {
    deps,
    registry,
    openRouterCatalog,
    endpointModels,
    agentSdkCatalog,
    warmOpenRouter,
    warmEndpoint,
    warmAgentSdk,
    detectedServer,
    readsFacts,
    oneFactsChange,
    warmDetect,
  };
  const ownedConnection = async (connectionId: UserConnection["id"], ownerId: UserId): Promise<UserConnection> => {
    const connection = await deps.connections.get(connectionId);
    if (connection === null) {
      throw connectionNotFound(connectionId);
    }
    requireOwned(connection.ownerId, connectionId, ownerId);
    return connection.parse();
  };

  const executor = createProviderExecutor({
    registry: built.registry,
    span: deps.span,
    beginEmbeddingAccounting: deps.beginEmbeddingAccounting,
    readOwnedConnection: ownedConnection,
    resolveCredential: deps.resolveCredential,
    log: deps.log,
    onAuthFailed: deps.onAuthFailed,
  });
  const diagnostics = createProviderDiagnostics(built.registry);
  const roleClientsFor = createRoleClientsFor({ ctx, executor, log: deps.log });
  const probe = built.openAiCompat.reachability.probe;

  const catalogModels = createCatalogListing({
    scheduleTimeout: deps.scheduleTimeout,
    registry,
    resolveCredential: deps.resolveCredential,
    fetch: fetchImpl,
    warn: (fields, message) => {
      deps.log.warn(fields, message);
    },
    warmOpenRouter: warmOpenRouterCatalog,
    get listAgentSdk(): typeof listAgentSdkCatalog | undefined {
      return built.agentSdk === undefined ? undefined : listAgentSdkCatalog;
    },
    listModels: diagnostics.listModels,
  });

  return {
    resolve: (args) => resolveTask(ctx, args),
    availability: (args) => checkAvailability(ctx, built.registry, { probe, loadFailed: built.localLight.loadFailed }, args),
    loadVerdict: (resolved) => loadVerdict(built.localLight.loadFailed, resolved),
    modelKind: async (connection, signal): Promise<ModelKind> => (await discoveredKind(ctx, connection, "full", signal)) ?? DEFAULT_MODEL_KIND,
    executor,
    wireCapture,
    embeddingExecution,
    modelTasks: (connection, read) => modelTasks(ctx, connection, read),
    capabilities: {
      for: async ({ connectionId, principal, signal, reach }): Promise<CapabilityRead> => {
        const connection = await ownedConnection(connectionId, principal.userId);
        const provider = requireProvider(registry.get(connection.providerId, connection.ownerId), connection.providerId);
        // The same discovered kind the resolve below reads, so the task it picks is one the row serves.
        const kind = (await discoveredKind(ctx, connection, reach, signal)) ?? DEFAULT_MODEL_KIND;
        // The ceiling is the registered row's; the detected server states facts, never what the row serves.
        const tasks = connectionTasks(provider, kind);
        const task = tasks[0];
        if (task === undefined) {
          throw new ProviderError({
            kind: "forbidden",
            retryable: false,
            message: `connection "${connection.label}" (${provider.id}, ${kind}) serves no task`,
          });
        }
        const outcome = await resolveTaskWithBaseline(ctx, {
          task,
          principal,
          connectionId,
          signal,
          reach,
        });
        const detected = behaveAs(ctx, provider, connection);
        return {
          capability: outcome.resolved.capability,
          facts: outcome.resolved.facts,
          cacheContext: cachePolicyContextOf(outcome.resolved, responseReplaySupportedFor(outcome.resolved)),
          baseline: outcome.baseline,
          warnings: outcome.warnings,
          tasks: await modelTasks(ctx, connection, { reach: "held" }),
          ...(detected === provider ? {} : { detectedProviderId: detected.id }),
          ownServerFeatures: ownServerFeaturesOffered(outcome.resolved),
        };
      },
      explain: async ({ connectionId, task, principal, signal }): Promise<CapabilityExplanation> => {
        await ownedConnection(connectionId, principal.userId);
        return (await resolveTaskExplanation(ctx, { task, principal, connectionId, signal, reach: "full" })).explanation;
      },
    },
    funnel: {
      embed: resolveEmbed,
    },
    roleClientsFor,
    catalogs: {
      models: catalogModels,
      builtin: (providerId, viewer): readonly ModelCatalogEntry[] | null => {
        const provider = requireProvider(registry.get(providerId, viewer), providerId);
        return provider.catalog === "builtin" ? builtinCatalog(provider) : null;
      },
      refresh: async (providerId): Promise<CatalogRefreshOutcome> => {
        const provider = requireProvider(registry.deploymentRow(providerId), providerId);
        if (catalogReaderOf(provider) === "openrouter") {
          openRouterCatalog.invalidate();
          return refreshOutcomeOf(await warmOpenRouterCatalog());
        }
        if (catalogReaderOf(provider) === "agent-sdk") {
          // Every owner's catalog, in memory and in the store: a scope nothing has read since a restart has only its snapshot.
          for (const mirror of agentSdkMirrors.values()) {
            mirror.invalidate();
          }
          await deps.snapshotStore.deletePrefix(AGENT_SDK_CATALOG_PREFIX);
          return { state: "cleared" };
        }
        // A fixed URL names its mirrors across every reader; an endpoint provider has no fixed URL, so every
        // connection's own mirror is invalidated.
        await invalidateEndpointMirrors(provider.baseUrl);
        return { state: "cleared" };
      },
      invalidateEndpoint,
      releaseAgentSdkCatalog,
      // A preview has no turn behind it, so behind a proxy each count first asks whether the model is loaded; a stopped
      // one fails the count and the fit falls back to its estimate.
      passageCounter: (resolved, use) =>
        passageCounterOf(
          planTokenCount(resolved),
          measureTokensFor(
            use === "turn" || resolved.modelServerUrl === undefined || resolved.baseUrl === null
              ? fetchImpl
              : whileLoaded(
                  {
                    fetch: fetchImpl,
                    baseUrl: resolved.baseUrl,
                    secret: resolved.credential.secret,
                    headers: resolved.transport?.headers,
                    scheduleTimeout: deps.scheduleTimeout,
                    signal: sharedWarmSignal(),
                  },
                  resolved.model,
                ),
            resolved,
          ),
        ),
      tokenize: async (resolved, words, signal): Promise<TokenizeResult> => {
        const target = tokenTargetOf(resolved);
        if (target === null) {
          return { available: false, words: [] };
        }
        // No turn stands behind an editor read, so it never starts a stopped model behind a proxy: each word's request
        // asks the proxy first, and a word not held fails with what the proxy said. Held words still show.
        const proxyBase = resolved.modelServerUrl === undefined ? null : resolved.baseUrl;
        const gate =
          proxyBase === null
            ? undefined
            : async (): Promise<string | undefined> => {
                const readiness = await upstreamReadiness(
                  { model: resolved.model, headers: resolved.transport?.headers },
                  proxyBase,
                  resolved.credential.secret,
                  (message) => {
                    deps.log.warn({ providerId: resolved.providerId }, message);
                  },
                );
                return TOKENIZER_GATE_REASONS[readiness];
              };
        return { available: true, words: [...(await built.openAiCompat.tokens.lookup(target, words, signal, gate))] };
      },
    },
    diagnostics,
    providers: {
      registry,
      available: (principal): readonly ProviderAvailability[] =>
        registry.list(principal.userId).map((provider) => {
          const wire = providerWire(provider);
          const skipped = built.skipped.get(wire);
          if (skipped === undefined) {
            return { provider, available: true };
          }
          return { provider, available: false, cause: wire === "agent-sdk" ? "runtime-missing" : "unavailable" };
        }),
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
