// The runtime's catalog mirrors: one per key, shared by every reader of that key, with the fact readers each change is
// told to. Invalidation forgets a mirror in memory and in the store, so a restart cannot read a forgotten row back.

import { AsyncLocalStorage } from "node:async_hooks";
import type { AgentSdkModel, ModelCatalogEntry, ModelInfoApi, ModelKind, UserConnection } from "@orb/contracts/inference";
import { agentSdkModelSchema, modelCatalogEntrySchema } from "@orb/contracts/inference";
import type { UserConnectionId, UserCredentialId, UserId } from "@orb/kit/ids";
import { z } from "zod";
import { claudeRuntimeScopeOf } from "#backends/agent-sdk";
import { createMirror, proxyUpstreamBase, proxyUpstreamUrl } from "#catalog";
import type { InferenceRuntime } from "../contract/api.ts";
import type { Mirror, MirrorDeps } from "../contract/catalog.ts";
import type { CatalogDial } from "../contract/catalog-dial.ts";
import { sharedCatalogDial } from "../contract/catalog-dial.ts";
import type { AgentSdkCatalogKey } from "../contract/catalog-keys.ts";
import {
  AGENT_SDK_CATALOG_PREFIX,
  agentSdkCatalogKey,
  ENDPOINT_CATALOG_PREFIX,
  endpointCatalogKey,
  endpointCatalogPrefix,
  endpointDetectKey,
  OPENROUTER_CATALOG_KEY,
} from "../contract/catalog-keys.ts";
import type { ProviderRegistry } from "../contract/registry.ts";
import type { DetectedServer, EndpointModel, InferenceDeps } from "../contract/runtime.ts";
import { detectedServerSchema, endpointModelsSchema } from "../contract/runtime.ts";
import type { ResolverContext } from "../contract/task-resolution.ts";
import { behaveAs, catalogUrl, connectionRow, detectionUrl, endpointMirrorTenant, hydrateDetect, modelInfoApiOf, serverDetectUrl } from "../resolve/index.ts";
import type { BuiltBackends } from "./backends.ts";

/** The runtime's mirrors, the fact-reader hooks the resolver calls, and the verbs that forget a mirror. */
export interface CatalogMirrors {
  readonly mirrorDeps: MirrorDeps;
  /** A dial for a read shared by every caller coalesced onto it (a late model probe, an upstream list, a proxy's
   *  readiness), on a cancel no caller holds. A warm's own read never takes one: it dials through the dial it is handed. */
  readonly sharedDial: () => CatalogDial;
  readonly readsFacts: ResolverContext["readsFacts"];
  readonly oneFactsChange: ResolverContext["oneFactsChange"];
  readonly openRouterCatalog: Mirror<ModelCatalogEntry[], ModelKind>;
  readonly agentSdkCatalog: ResolverContext["agentSdkCatalog"];
  readonly endpointModels: ResolverContext["endpointModels"];
  readonly detectedServer: ResolverContext["detectedServer"];
  readonly releaseAgentSdkCatalog: InferenceRuntime["catalogs"]["releaseAgentSdkCatalog"];
  readonly clearAgentSdkCatalogs: () => Promise<void>;
  readonly invalidateEndpointMirrors: (baseUrl: string | undefined) => Promise<void>;
  readonly invalidateEndpoint: InferenceRuntime["catalogs"]["invalidateEndpoint"];
}

// A proxy's per-model answers (its models' servers and their lists) live under its root, so forgetting the proxy's URL
// forgets them too.
function urlDropped(baseUrl: string | undefined, url: string): boolean {
  return baseUrl === undefined || url === baseUrl || url.startsWith(proxyUpstreamUrl(baseUrl, ""));
}
function detectStorePrefixes(baseUrl: string | undefined): readonly string[] {
  return baseUrl === undefined ? [ENDPOINT_CATALOG_PREFIX] : [endpointCatalogPrefix(baseUrl), `${ENDPOINT_CATALOG_PREFIX}${proxyUpstreamUrl(baseUrl, "")}`];
}

export function createCatalogMirrors(deps: InferenceDeps, registry: ProviderRegistry, built: BuiltBackends): CatalogMirrors {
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
    fetch: deps.sdkFetch,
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
    credentialId === null || claudeRuntimeScopeOf(provider, credentialId) === undefined ? undefined : agentSdkMirror(ownerId, credentialId);
  // Forget one key's catalog in memory and in the store. The mirror is invalidated first and kept, so a warm in flight
  // for the old secret cannot publish after the delete, and the next read asks the new secret without the snapshot. A
  // warm that read the old secret and starts after the release is dropped by the secret check in the agent-sdk warm.
  const releaseAgentSdkCatalog = async (ownerId: UserId, credentialId: UserCredentialId): Promise<void> => {
    const key = agentSdkCatalogKey(ownerId, credentialId);
    agentSdkMirrors.get(key)?.invalidate();
    await deps.snapshotStore.deletePrefix(key);
  };
  // Every owner's catalog, in memory and in the store: a scope nothing has read since a restart has only its snapshot.
  const clearAgentSdkCatalogs = async (): Promise<void> => {
    for (const mirror of agentSdkMirrors.values()) {
      mirror.invalidate();
    }
    await deps.snapshotStore.deletePrefix(AGENT_SDK_CATALOG_PREFIX);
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

  // Every reader's mirror on one URL (or every endpoint mirror), and its detect answer, in memory AND in the store: a
  // mirror that only forgot its cache would read the persisted row back on the next restart.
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
  // ONE connection's (URL × reader) mirror and its URL's detect answer, in memory and in the store; a sibling reader's
  // facts on the same URL are another row's and stay. The reader is read BEFORE the detect answer is forgotten, so the
  // mirror of the server it detected is the one dropped.
  const invalidateEndpoint = async (connection: UserConnection): Promise<void> => {
    const provider = connectionRow(registry, connection);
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

  return {
    mirrorDeps,
    sharedDial: () => sharedCatalogDial(deps.sdkFetch),
    readsFacts,
    oneFactsChange,
    openRouterCatalog,
    agentSdkCatalog,
    endpointModels,
    detectedServer,
    releaseAgentSdkCatalog,
    clearAgentSdkCatalogs,
    invalidateEndpointMirrors,
    invalidateEndpoint,
  };
}
