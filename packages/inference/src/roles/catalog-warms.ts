// The runtime's catalog warms: each HTTP or daemon read is one flight per mirror key, shared by its waiters and ended
// by the last waiter's abort (`catalog/joined-warm.ts`). A read shared across turns (the late probe, a proxy's
// readiness, the stated-lane fill) runs under its own signal, so no one caller's abort ends it.

import type { AgentSdkModel, CatalogSource, ModelCatalogEntry, ModelKind, ProviderDef, UserConnection } from "@orb/contracts/inference";
import { catalogSourceOf, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import type { ModelId } from "@orb/kit/ids";
import { NO_PROVIDER_SECRETS, quotedText, resolvedScrubSet, scrubbedText } from "#backends/http";
import type { ProxyReadiness } from "#backends/openai-compat";
import { proxySilentLine } from "#backends/openai-compat";
import { modelsDialOf, scrubbedReason } from "#backends/wire";
import {
  detectServer,
  fetchAnthropicModels,
  fetchEndpointModels,
  fetchGoogleModels,
  fetchOpenRouterCatalog,
  fetchOpenRouterUpstreams,
  fetchProxyLane,
  joinedWarms,
  ProxyModelNotLoaded,
  probeListedModel,
  proxyModelReady,
  proxyUpstreamBase,
  whileLoaded,
} from "#catalog";
import type { ScrubbedText } from "#contract";
import { ownText } from "#contract";
import { findModel } from "#identity";
import { abortableWait } from "#src/contract/abort-wait.ts";
import type { CatalogListingDeps, DetectArgs, EndpointFetchArgs, Mirror } from "../contract/catalog.ts";
import type { ProviderScrubSet } from "../contract/errors.ts";
import { ProviderError } from "../contract/errors.ts";
import type { ProviderRegistry } from "../contract/registry.ts";
import type { DetectedServer, EndpointModel, InferenceDeps, MirrorWarm, SpawnIdentity } from "../contract/runtime.ts";
import type { ResolverContext } from "../contract/task-resolution.ts";
import { endpointMirrorTenant, modelInfoApiOf, modelServerUrl, serverDetectUrl } from "../resolve/index.ts";
import type { BuiltBackends } from "./backends.ts";
import type { CatalogMirrors } from "./catalog-mirrors.ts";

/** The warn line for a model whose per-upstream list names no upstream. */
export function upstreamListEmptyLine(model: string): string {
  return `${model}: the per-upstream list names no upstream, so its model-level facts stand`;
}

/** The start of the warn line for a model whose per-upstream list did not answer; the failure's reason follows it. */
export function upstreamListUnansweredLine(model: string): string {
  return `${model}: the per-upstream list did not answer, so its model-level facts stand`;
}

// What a caller that stops waiting on the daemon catalog is told.
const AGENT_SDK_WARM_CANCELLED = ownText`the Claude runtime model listing was cancelled`;
// What a caller that stops waiting on a server's model list, its detect answer or the OpenRouter catalog is told.
const ENDPOINT_WARM_CANCELLED = ownText`the model list read was cancelled`;
const DETECT_WARM_CANCELLED = ownText`the server detection was cancelled`;
const OPENROUTER_WARM_CANCELLED = ownText`the OpenRouter catalog read was cancelled`;

/** The warm verbs the resolver and the listing call, and the proxy read a token read shares. */
export interface CatalogWarms {
  readonly warmOpenRouterCatalog: CatalogListingDeps["warmOpenRouter"];
  readonly warmOpenRouter: ResolverContext["warmOpenRouter"];
  readonly warmEndpoint: ResolverContext["warmEndpoint"];
  readonly warmAgentSdk: ResolverContext["warmAgentSdk"];
  readonly warmDetect: ResolverContext["warmDetect"];
  readonly listAgentSdkCatalog: (identity: SpawnIdentity, signal: AbortSignal) => Promise<MirrorWarm<AgentSdkModel[]>>;
  readonly upstreamReadiness: UpstreamReadiness;
}

// One catalog source's endpoint warm: its list read, and whether a listed model is probed on its own server.
interface WarmSource {
  readonly fetch: (warmSignal: AbortSignal) => Promise<EndpointModel[]>;
  readonly probesModels: boolean;
}

// What the proxy at `baseUrl` says about one model. A proxy that does not answer is reported through `warn`, and the
// caller reads it as not loaded, so the connection keeps working on what it already holds.
type UpstreamReadiness = (
  target: { readonly model: string; readonly headers: Readonly<Record<string, string>> | undefined },
  baseUrl: string,
  secret: string | null,
  warn: (message: ScrubbedText) => void,
) => Promise<ProxyReadiness>;

/** A signal no caller holds, for a read shared by every caller coalesced onto it: each caller races its own signal
 *  against the shared answer (`contract/abort-wait.ts`), and each dial keeps its own deadline. */
export function sharedWarmSignal(): AbortSignal {
  return new AbortController().signal;
}

// Whether the warmed list already states this model's window.
function statesWindow(rows: readonly EndpointModel[], model: ModelId): boolean {
  return typeof findModel(rows, model)?.contextLength === "number";
}

// The warmed list with the proxy's stated window filled into this model's row, or the lane's row appended when the
// list names none for it.
function withStatedLane(rows: readonly EndpointModel[], lane: EndpointModel, model: ModelId): EndpointModel[] {
  const named = findModel(rows, model);
  return named === undefined ? [...rows, lane] : rows.map((row) => (row === named ? { ...row, contextLength: lane.contextLength } : row));
}

// A lane the proxy's OpenAI card leaves out is still a lane the engine serves: its own lane list names every configured
// lane and states each window, without starting one. Fills that window into the warmed list, for a proxy only — any
// other server's root is not a lane list. A list that already states the window keeps it: the model server's own card
// is the closer fact, and a read served from memory still owes the one it lacks.
async function fillStatedLane(args: {
  readonly warm: MirrorWarm<EndpointModel[]>;
  readonly detected: DetectedServer | null;
  readonly probe: DetectArgs;
  readonly model: ModelId;
  readonly mirror: Mirror<EndpointModel[]>;
  readonly secrets: ProviderScrubSet;
  readonly warn: (message: ScrubbedText) => void;
}): Promise<void> {
  if (!args.warm.ok || args.detected?.proxy === undefined || statesWindow(args.warm.value, args.model)) {
    return;
  }
  let lane: EndpointModel | undefined;
  try {
    lane = await fetchProxyLane({ ...args.probe, model: args.model });
  } catch (error) {
    args.warn(ownText`the engine's lane list did not answer: ${scrubbedReason(error, args.secrets)}`);
    return;
  }
  if (lane !== undefined) {
    await args.mirror.amend((rows) => withStatedLane(rows, lane, args.model));
  }
}

export function createCatalogWarms(deps: InferenceDeps, registry: ProviderRegistry, built: BuiltBackends, mirrors: CatalogMirrors): CatalogWarms {
  const fetchImpl = deps.sdkFetch;
  const { openRouterCatalog, detectedServer, endpointModels, agentSdkCatalog, mirrorDeps } = mirrors;
  const openRouterBaseUrl = (): string => {
    const row = registry.deploymentRow(OPENROUTER_PROVIDER_ID);
    if (row?.baseUrl === undefined) {
      throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`the openrouter provider row carries no baseUrl` });
    }
    return row.baseUrl;
  };
  const joinAgentSdkWarm = joinedWarms<MirrorWarm<AgentSdkModel[]>>(AGENT_SDK_WARM_CANCELLED);
  const joinEndpointWarm = joinedWarms<MirrorWarm<EndpointModel[]>>(ENDPOINT_WARM_CANCELLED);
  const joinDetectWarm = joinedWarms<MirrorWarm<DetectedServer>>(DETECT_WARM_CANCELLED);
  const joinOpenRouterWarm = joinedWarms<MirrorWarm<ModelCatalogEntry[], ModelKind>>(OPENROUTER_WARM_CANCELLED);
  // The OpenRouter catalog is keyless: nothing secret rides the dial, so nothing is scrubbed from its reason. A
  // catalog that lost its embeddings or rerank list comes back `partial`, which the mirror serves to the read that
  // asked and never holds or stores. A row the schema cannot read is skipped on the same warn line, and the
  // survivors are held as the complete catalog they are.
  const warmOpenRouterCatalog = (signal: AbortSignal): Promise<MirrorWarm<ModelCatalogEntry[], ModelKind>> =>
    joinOpenRouterWarm(openRouterCatalog.key, signal, (warmSignal) =>
      openRouterCatalog.warm(
        warmSignal,
        () =>
          fetchOpenRouterCatalog({
            fetch: fetchImpl,
            baseUrl: openRouterBaseUrl(),
            signal: warmSignal,
            warn: (message) => mirrorDeps.warn({ providerId: OPENROUTER_PROVIDER_ID }, message),
          }),
        NO_PROVIDER_SECRETS,
      ),
    );
  // One upstream read per catalog row, kept after a failure too: a model whose list will not answer is not asked again
  // on every turn. A refreshed catalog has new rows, so it reads each model's upstreams afresh.
  const upstreamReads = new WeakMap<ModelCatalogEntry, Promise<void>>();
  const readUpstreams = (model: ModelId): Promise<void> => {
    const row = openRouterCatalog.get()?.find((entry) => entry.id === model);
    if (row === undefined || row.upstreams !== undefined) {
      return Promise.resolve();
    }
    const pending = upstreamReads.get(row);
    if (pending !== undefined) {
      return pending;
    }
    const warn = (message: ScrubbedText): void => mirrorDeps.warn({ providerId: OPENROUTER_PROVIDER_ID }, message);
    // The read is shared by every caller of this row, so it runs under its own deadline, never one caller's abort.
    const args = { fetch: fetchImpl, baseUrl: openRouterBaseUrl(), signal: sharedWarmSignal(), warn, scheduleTimeout: deps.scheduleTimeout };
    const run = fetchOpenRouterUpstreams(args, model).then(
      async (upstreams) => {
        if (upstreams.endpoints.length === 0) {
          warn(quotedText(upstreamListEmptyLine(model), NO_PROVIDER_SECRETS));
        }
        await openRouterCatalog.amend((rows) => rows.map((candidate) => (candidate === row ? { ...row, upstreams } : candidate)));
      },
      (error: unknown) => {
        warn(scrubbedText(`${upstreamListUnansweredLine(model)}: ${errorMessage(error)}`, NO_PROVIDER_SECRETS));
      },
    );
    upstreamReads.set(row, run);
    return run;
  };
  const warmOpenRouter: ResolverContext["warmOpenRouter"] = async (signal, upstreamsOf) => {
    const warm = await warmOpenRouterCatalog(signal);
    if (warm.ok && upstreamsOf !== undefined) {
      await abortableWait(readUpstreams(upstreamsOf), signal, OPENROUTER_WARM_CANCELLED);
    }
  };
  // One late probe per listed row: a burst of turns on a newly bound model shares one. Keyed by the row object, so a
  // refreshed list (new rows) never joins, or is overwritten by, a probe that started on the list it replaced.
  const modelProbes = new WeakMap<EndpointModel, Promise<void>>();
  const probeUnprobedModel = (mirror: Mirror<EndpointModel[]>, args: EndpointFetchArgs, model: ModelId): Promise<void> => {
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
  const upstreamReadiness: UpstreamReadiness = async ({ model, headers }, baseUrl, secret, warn) => {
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
      warn(
        scrubbedText(
          `${proxySilentLine(model)}: ${errorMessage(error)}`,
          resolvedScrubSet({ credential: { secret }, transport: headers === undefined ? null : { headers } }),
        ),
      );
      return "silent";
    }
  };
  // The fetch that reaches a model's own server. Behind a proxy each request (the list, each probe) asks first whether the
  // model is still loaded: the model can stop between two requests, and the pass-through would start it again.
  const modelServerFetch = (
    behindProxy: boolean,
    proxy: { readonly baseUrl: string; readonly secret: string | null; readonly headers: Readonly<Record<string, string>> | undefined },
    model: string,
    signal: AbortSignal,
  ): typeof fetch => (behindProxy ? whileLoaded({ ...proxy, fetch: fetchImpl, scheduleTimeout: deps.scheduleTimeout, signal }, model) : fetchImpl);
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
  const warmEndpoint: ResolverContext["warmEndpoint"] = async (connection, provider, secret, { modelProbes: probing, signal }) => {
    const baseUrl = provider.baseUrl ?? connection.baseUrl;
    if (baseUrl === null) {
      return;
    }
    const secrets = resolvedScrubSet({ credential: { secret }, transport: connection.transport });
    const modelInfoApi = modelInfoApiOf({ detectedServer }, provider, connection);
    const tenant = endpointMirrorTenant(connection);
    const listUrl = modelServerUrl({ detectedServer }, provider, connection) ?? baseUrl;
    const warn = (message: ScrubbedText): void => {
      deps.log.warn({ providerId: provider.id }, message);
    };
    const behindProxy = listUrl !== baseUrl;
    const argsUnder = (dialSignal: AbortSignal): EndpointFetchArgs => ({
      scheduleTimeout: deps.scheduleTimeout,
      fetch: modelServerFetch(behindProxy, { baseUrl, secret, headers: connection.transport?.headers }, connection.model, dialSignal),
      baseUrl: listUrl,
      secret,
      headers: connection.transport?.headers,
      secrets,
      signal: dialSignal,
      modelInfoApi,
      ...(probing ? { probeModel: connection.model } : {}),
      warn,
    });
    const endpointRows: WarmSource = { fetch: (warmSignal) => fetchEndpointModels(argsUnder(warmSignal)), probesModels: false };
    // Each source's list read, and whether a listed model is probed on its own server. Only an OpenAI-shape server
    // answers a model's probes; the Anthropic list needs its `anthropic-version` header, which only its own lister sends.
    const sources: Readonly<Record<CatalogSource, WarmSource>> = {
      "openai-compat": { ...endpointRows, probesModels: true },
      "google-generative-ai": {
        fetch: (warmSignal) =>
          fetchGoogleModels(
            modelsDialOf({ baseUrl, secret, transport: connection.transport, label: ownText`Google models`, signal: warmSignal, warn }),
            fetchImpl,
            provider.id,
          ),
        probesModels: false,
      },
      "anthropic-messages": {
        fetch: (warmSignal) =>
          fetchAnthropicModels(
            modelsDialOf({ baseUrl, secret, transport: connection.transport, label: ownText`Anthropic models`, signal: warmSignal, warn }),
            fetchImpl,
          ),
        probesModels: false,
      },
      // The resolver warms no endpoint list for these sources (`listsEndpointMirror` in `READER_FACTS`); a call reads the generic list,
      // over the wire each one's list is read on.
      openrouter: { ...endpointRows, probesModels: true },
      "agent-sdk": endpointRows,
      "local-light": endpointRows,
    };
    const source = sources[catalogSourceOf(provider)];
    const fetchRows = source.fetch;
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
    const listedWithCurrentSecret = endpointListedWithCurrentSecret(connection, provider, secret);
    const warm = await joinEndpointWarm(mirror.key, signal, (warmSignal) =>
      mirror.warm(warmSignal, async () => ({ complete: await fetchRows(warmSignal) }), secrets, listedWithCurrentSecret),
    );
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
      secrets,
      warn,
    });
    // A list warmed for another model on this server, or without probes, carries none of this model's own.
    if (warm.ok && probing && source.probesModels) {
      await probeUnprobedModel(mirror, argsUnder(sharedWarmSignal()), connection.model);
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
      return await joinAgentSdkWarm(mirror.key, signal, (warmSignal) =>
        mirror.warm(warmSignal, async () => ({ complete: await listModels(warmSignal) }), secrets, listedWithCurrentSecret),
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
  const warmDetect: ResolverContext["warmDetect"] = async (connection, provider, { baseUrl, secret }, signal) => {
    const secrets = resolvedScrubSet({ credential: { secret }, transport: connection.transport });
    const args = { fetch: fetchImpl, secret, headers: connection.transport?.headers, scheduleTimeout: deps.scheduleTimeout };
    const own = detectedServer(baseUrl);
    const warmed = await joinDetectWarm(own.key, signal, (warmSignal) =>
      own.warm(warmSignal, async () => ({ complete: await detectServer({ ...args, baseUrl, signal: warmSignal }) }), secrets),
    );
    const upstream = serverDetectUrl({ detectedServer }, provider, connection);
    // Behind a proxy the model's server is asked only while the proxy reports that model loaded, before every probe:
    // its pass-through would start a stopped model. Otherwise the answer is partial, so nothing is cached, the
    // connection reads its own row, and a later warm asks again.
    if (warmed.ok && upstream !== null && upstream !== baseUrl) {
      const behind = detectedServer(upstream);
      await joinDetectWarm(behind.key, signal, (warmSignal) =>
        behind.warm(
          warmSignal,
          async () => {
            const proxied = { ...args, fetch: whileLoaded({ ...args, baseUrl, signal: warmSignal }, connection.model) };
            try {
              return { complete: await detectServer({ ...proxied, baseUrl: proxyUpstreamBase(upstream), signal: warmSignal }) };
            } catch (error) {
              if (!(error instanceof ProxyModelNotLoaded)) {
                throw error;
              }
              return { partial: { server: null }, reason: error.message, missing: [] };
            }
          },
          secrets,
        ),
      );
    }
    return warmed.ok;
  };
  return { warmOpenRouterCatalog, warmOpenRouter, warmEndpoint, warmAgentSdk, warmDetect, listAgentSdkCatalog, upstreamReadiness };
}
