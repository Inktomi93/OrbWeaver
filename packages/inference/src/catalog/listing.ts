// THE ONE model-list read: what a provider can list, for a connection being AUTHORED (no row yet) or
// for a saved row read through the same draft shape. The provider's `catalog` strategy picks the arm:
//   • `builtin` — the curated rows, no dial;
//   • the OpenRouter dialect — the keyless enriched catalog, through its process-wide mirror;
//   • `agent-sdk` — the daemon's `supportedModels()` under the CALLER's token, through its mirror;
//   • `anthropic-messages` — the backend's own authenticated `GET /v1/models`, under a saved or a typed key;
//   • `openai-compat` — `GET <baseUrl>/v1/models`: a hosted row's fixed URL or the draft's own server.
// A secret is the caller's saved credential, re-read by id through the credentials door (`ResolvedSecret` is
// branded there and never minted here), or a raw draft key where the wire can take one. A credential the
// caller does not hold is a THROWN refusal before any dial; a dial that fails is `listed: false` with its
// scrubbed reason, never an empty list.

import type { ResolvedSecret } from "@orb/contracts/credentials";
import type { CatalogRefreshOutcome, CatalogSource, ModelCatalogEntry, ModelKind, ProviderDef, ProviderId } from "@orb/contracts/inference";
import { catalogWire, DIALECT, leadingRouteKey, providerDialect, serverFeaturesOf, serverTypeRowOf, TOOLS_PARAMETER } from "@orb/contracts/inference";
import { authHeaders, deadlineSignal, fetchJson, judgesTheKey, keyCheckUrl, resolvedScrubSet, SERVER_READ_TIMEOUT_MS } from "#backends/http";
import type { ListingDoor } from "#backends/wire";
import {
  bareCatalogEntry,
  failedListing,
  listingOf,
  modelsDialOf,
  needsServerUrlReason,
  runtimeAbsentReason,
  savedCredentialOnlyReason,
  scrubbedReason,
} from "#backends/wire";
import { curatedIdsFor, curatedKind, curatedRows } from "#capability";
import type { ScrubbedListing, ScrubbedText } from "#contract";
import { ownText } from "#contract";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import { agentSdkCatalogEntries } from "../backends/agent-sdk/index.ts";
import type { CatalogListingDeps, DetectArgs } from "../contract/catalog.ts";
import { mintCatalogDial } from "../contract/catalog-dial.ts";
import type { ProviderScrubSet } from "../contract/errors.ts";
import { ProviderError } from "../contract/errors.ts";
import type { CatalogDraft, EndpointModel, MirrorWarm } from "../contract/runtime.ts";
import { detectServer, ProxyModelNotLoaded, proxyUpstreamBase, proxyUpstreamUrl, rowDetectsServer, whileLoaded } from "./detect.ts";
import { fetchEndpointModels } from "./endpoint.ts";
import { catalogSourceOf } from "./providers.ts";
import { listAnthropicModels, listGoogleModels } from "./readers/index.ts";

/** A provider's curated rows: the whole of what the in-process runtime can run for it, named and described as
 *  the rows present them. */
export function builtinCatalog(provider: ProviderDef): ModelCatalogEntry[] {
  return curatedIdsFor(provider.id).map((id) => {
    const query = { model: id, route: leadingRouteKey(provider) };
    const kind = curatedKind(query);
    const presentation = curatedRows(query).find((row) => row.catalog !== undefined)?.catalog;
    return {
      ...bareCatalogEntry({ id }),
      ...(presentation?.name !== undefined ? { name: presentation.name } : {}),
      ...(presentation?.description !== undefined ? { description: presentation.description } : {}),
      ...(kind !== undefined ? { kind } : {}),
    };
  });
}

function builtinListing(provider: ProviderDef, door: ListingDoor): ScrubbedListing {
  return listingOf(builtinCatalog(provider), door);
}

// An endpoint list row as a catalog entry: the facts its reader stated, every other field unknown. Stated tool support
// rides `supportedParameters` as OpenRouter's entries carry it, so the picker reads one seat.
function endpointCatalogEntry(row: EndpointModel): ModelCatalogEntry {
  return {
    ...bareCatalogEntry(row),
    ...(row.pricing === undefined ? {} : { pricing: row.pricing }),
    ...(row.input === undefined ? {} : { inputModalities: [...row.input] }),
    ...(row.output === undefined ? {} : { outputModalities: [...row.output] }),
    ...(row.tools === undefined || row.tools === false ? {} : { supportedParameters: [TOOLS_PARAMETER] }),
    ...(row.maxCompletionTokens === undefined ? {} : { maxCompletionTokens: row.maxCompletionTokens }),
    ...(row.retirement === undefined ? {} : { retirement: row.retirement }),
    ...(row.minimumPlan === undefined ? {} : { minimumPlan: row.minimumPlan }),
  };
}

/** A forced refresh's warm as the outcome an operator reads: every list, some of them with the kinds lost, or none. */
export function refreshOutcomeOf(warm: MirrorWarm<readonly ModelCatalogEntry[], ModelKind>): CatalogRefreshOutcome {
  if (warm.ok) {
    return { state: "complete", models: warm.value.length };
  }
  return warm.partial === null
    ? { state: "failed", reason: warm.reason }
    : { state: "partial", models: warm.partial.length, missingKinds: [...warm.missing], reason: warm.reason };
}

// A wire whose list authenticates only through a branded `ResolvedSecret` cannot take a raw draft key.
function savedCredentialOnly(provider: ProviderDef): ScrubbedListing {
  return { listed: false, reason: quotedText(savedCredentialOnlyReason(provider.label), NO_PROVIDER_SECRETS) };
}

/** What identification found at a draft's URL; see {@link detectedServerOf}. */
interface Detection {
  readonly server?: ProviderId;
  readonly proxy?: true;
  readonly modelNotLoaded?: true;
}

/** The listing fields a detection fills; each is present only when it holds. */
function detectionFields({
  server,
  proxy,
  modelNotLoaded,
}: Detection): Pick<Extract<ScrubbedListing, { listed: true }>, "detectedServer" | "proxy" | "modelNotLoaded"> {
  return {
    ...(server === undefined ? {} : { detectedServer: server }),
    ...(proxy === undefined ? {} : { proxy }),
    ...(modelNotLoaded === undefined ? {} : { modelNotLoaded }),
  };
}

interface KeyVerdictTarget {
  readonly provider: ProviderDef;
  readonly baseUrl: string;
  readonly secret: string | null;
  readonly headers: Readonly<Record<string, string>> | undefined;
  readonly secrets: ProviderScrubSet;
  readonly signal: AbortSignal;
}

export function createCatalogListing(deps: CatalogListingDeps): (draft: CatalogDraft) => Promise<ScrubbedListing> {
  // A row whose models list answers without a key (NanoGPT) states its key check (`features.keyCheckPath`, a free keyed
  // read), so a draft key is judged there by the rule a chat turn strikes by: a refusal names the key, and a check
  // that got no verdict (a timeout, a 5xx, the network) marks the list unchecked and never blocks the add.
  const withKeyVerdict = async (listing: ScrubbedListing, target: KeyVerdictTarget): Promise<ScrubbedListing> => {
    const server = serverFeaturesOf(target.provider);
    const path = server.keyCheckPath;
    if (!listing.listed || path === undefined || target.secret === null || target.secret === "") {
      return listing;
    }
    const read = deadlineSignal(target.signal, SERVER_READ_TIMEOUT_MS, deps.scheduleTimeout);
    try {
      await fetchJson({
        fetch: deps.fetch,
        url: keyCheckUrl(target.baseUrl, path),
        headers: authHeaders(target.secret, target.headers),
        secrets: target.secrets,
        label: ownText`${target.provider.id} key check`,
        wire: catalogWire(target.provider),
        signal: read.signal,
        now: deps.now,
      });
      return listing;
    } catch (err) {
      const forbiddenIsNotCredentialVerdict = server.forbiddenIsNotCredentialVerdict === true;
      if (err instanceof ProviderError && judgesTheKey(err, forbiddenIsNotCredentialVerdict)) {
        return failedListing(err, target.secrets, forbiddenIsNotCredentialVerdict);
      }
      return { ...listing, keyUnchecked: true };
    } finally {
      read.dispose();
    }
  };

  // A list's warn line, named by the provider it read.
  const warnOf =
    (provider: ProviderDef) =>
    (message: ScrubbedText): void => {
      deps.warn({ providerId: provider.id }, message);
    };

  // Where a draft's list is read: the provider's leading route, whose list every route shares, and the literals its
  // report lines are scrubbed of (a keyless or local list states only credential shapes).
  const doorOf = (provider: ProviderDef, secrets: ProviderScrubSet): ListingDoor => ({
    route: leadingRouteKey(provider),
    label: ownText`${provider.id} models`,
    warn: warnOf(provider),
    secrets,
  });

  const credentialFor = (draft: CatalogDraft, provider: ProviderDef, credentialId: ResolvedSecret["credentialId"]): Promise<ResolvedSecret> =>
    deps.resolveCredential({ credentialId, ownerId: draft.principal.userId, providerId: provider.id });

  const agentSdkListing = async (draft: CatalogDraft, provider: ProviderDef): Promise<ScrubbedListing> => {
    if (!("credentialId" in draft.secret)) {
      return savedCredentialOnly(provider);
    }
    if (deps.listAgentSdk === undefined) {
      return { listed: false, reason: quotedText(runtimeAbsentReason(provider.label), NO_PROVIDER_SECRETS) };
    }
    const credential = await credentialFor(draft, provider, draft.secret.credentialId);
    // The daemon's listing is a joined warm: this caller's abort stops its wait, and ends the warm when no one else waits.
    const warmed = await deps.listAgentSdk({ ownerId: draft.principal.userId, credential, provider }, draft.signal);
    if (!warmed.ok) {
      return { listed: false, reason: quotedText(warmed.reason, NO_PROVIDER_SECRETS) };
    }
    const door = doorOf(provider, NO_PROVIDER_SECRETS);
    return listingOf(agentSdkCatalogEntries(warmed.value, door), door);
  };

  // A wire whose backend lists under a saved credential, and whose own reader takes a key typed before anything is saved.
  const keyedListing =
    (listTyped: typeof listAnthropicModels) =>
    async (draft: CatalogDraft, provider: ProviderDef): Promise<ScrubbedListing> => {
      if ("key" in draft.secret) {
        // A key typed into the add dialog, before anything is saved: a plain read, no row and no decrypt.
        const { key } = draft.secret;
        const dial = modelsDialOf({
          baseUrl: provider.baseUrl ?? draft.baseUrl,
          secret: key,
          transport: draft.headers === undefined ? null : { headers: draft.headers },
          label: ownText`${provider.id} models`,
          dial: mintCatalogDial(deps.fetch, draft.signal),
          now: deps.now,
          warn: warnOf(provider),
        });
        return await listTyped(dial, provider.id);
      }
      const credential = await credentialFor(draft, provider, draft.secret.credentialId);
      return deps.listModels({
        connection: {
          wire: catalogWire(provider),
          dialect: providerDialect(provider) ?? DIALECT.openaiCompatible,
          ownerId: draft.principal.userId,
          providerId: provider.id,
          provider,
          baseUrl: provider.baseUrl ?? draft.baseUrl,
          credential,
          transport: draft.headers === undefined ? null : { headers: draft.headers },
        },
        signal: draft.signal,
      });
    };

  // Behind a proxy the server is the model's, asked only while the proxy reports that model loaded: its pass-through
  // would start a stopped one. A model that is not loaded names no server yet, and the answer says so.
  const behindProxy = async (args: DetectArgs, model: string): Promise<Detection> => {
    try {
      const behind = await detectServer({ ...args, dial: whileLoaded(args, model), baseUrl: proxyUpstreamBase(proxyUpstreamUrl(args.baseUrl, model)) });
      const server = behind.server === null ? undefined : serverTypeRowOf(behind.server)?.id;
      return { proxy: true, ...(server === undefined ? {} : { server }) };
    } catch (err) {
      if (err instanceof ProxyModelNotLoaded) {
        return { proxy: true, modelNotLoaded: true };
      }
      throw err;
    }
  };

  // What a draft's URL identifies as: the built-in server row, or none of them or no answer from the probes (a list that
  // already answered is never failed by the identification that follows it). Behind a model proxy it says so, so a caller
  // knows the server is a per-model fact and a pick is worth asking again.
  const detectedServerOf = async (
    draft: CatalogDraft,
    provider: ProviderDef,
    target: { readonly baseUrl: string; readonly secret: string | null; readonly secrets: ProviderScrubSet },
  ): Promise<Detection> => {
    try {
      const args = {
        scheduleTimeout: deps.scheduleTimeout,
        now: deps.now,
        dial: mintCatalogDial(deps.fetch, draft.signal),
        baseUrl: target.baseUrl,
        secret: target.secret,
        headers: draft.headers,
      };
      const { server, proxy } = await detectServer(args);
      if (proxy !== undefined) {
        return draft.model === undefined ? { proxy: true } : await behindProxy(args, draft.model);
      }
      const row = server === null ? undefined : serverTypeRowOf(server)?.id;
      return row === undefined ? {} : { server: row };
    } catch (err) {
      deps.warn({ providerId: provider.id }, ownText`server detection failed: ${scrubbedReason(err, target.secrets)}`);
      return {};
    }
  };

  const endpointListing = async (draft: CatalogDraft, provider: ProviderDef): Promise<ScrubbedListing> => {
    const baseUrl = provider.baseUrl ?? draft.baseUrl;
    if (baseUrl === null) {
      return { listed: false, reason: quotedText(needsServerUrlReason(provider.label), NO_PROVIDER_SECRETS) };
    }
    const secret = "key" in draft.secret ? draft.secret.key : (await credentialFor(draft, provider, draft.secret.credentialId)).secret;
    const secrets = resolvedScrubSet({ credential: { secret }, transport: draft.headers === undefined ? null : { headers: draft.headers } });
    try {
      // A draft has no declaration yet, so the row is its whole server fold: an Ollama embedder lists as one.
      const rows = await fetchEndpointModels({
        scheduleTimeout: deps.scheduleTimeout,
        now: deps.now,
        dial: mintCatalogDial(deps.fetch, draft.signal),
        baseUrl,
        secret,
        headers: draft.headers,
        secrets,
        modelInfoApi: serverFeaturesOf(provider).modelInfoApi,
        warn: warnOf(provider),
      });
      const listing = await withKeyVerdict(listingOf(rows.map(endpointCatalogEntry), doorOf(provider, secrets)), {
        provider,
        baseUrl,
        secret,
        headers: draft.headers,
        secrets,
        signal: draft.signal,
      });
      if (!(listing.listed && draft.detectServer && rowDetectsServer(provider))) {
        return listing;
      }
      return { ...listing, ...detectionFields(await detectedServerOf(draft, provider, { baseUrl, secret, secrets })) };
    } catch (err) {
      return failedListing(err, secrets, serverFeaturesOf(provider).forbiddenIsNotCredentialVerdict === true);
    }
  };

  const openRouterListing = async (draft: CatalogDraft, provider: ProviderDef): Promise<ScrubbedListing> => {
    const warmed = await deps.warmOpenRouter(draft.signal);
    if (warmed.ok) {
      return listingOf(warmed.value, doorOf(provider, NO_PROVIDER_SECRETS));
    }
    // A catalog that lost only its embeddings or rerank list still lists the chat models it holds, and names the kinds it lacks.
    return warmed.partial === null
      ? { listed: false, reason: quotedText(warmed.reason, NO_PROVIDER_SECRETS) }
      : listingOf(warmed.partial, doorOf(provider, NO_PROVIDER_SECRETS), warmed.missing);
  };

  // A draft has no `api` pin yet, so the list is read from the source its catalog reader names: a row's routes differ
  // in protocol, never in what its model list is.
  const Listings: Readonly<Record<CatalogSource, (draft: CatalogDraft, provider: ProviderDef) => Promise<ScrubbedListing>>> = {
    openrouter: openRouterListing,
    "agent-sdk": agentSdkListing,
    "google-generative-ai": keyedListing(listGoogleModels),
    "anthropic-messages": keyedListing(listAnthropicModels),
    "openai-compat": endpointListing,
    // The in-process tier serves only what it bundles, whatever the row's strategy says.
    "local-light": (_draft, provider) => Promise.resolve(builtinListing(provider, doorOf(provider, NO_PROVIDER_SECRETS))),
  };

  return async (draft): Promise<ScrubbedListing> => {
    const { provider } = draft;
    return provider.catalog === "builtin"
      ? builtinListing(provider, doorOf(provider, NO_PROVIDER_SECRETS))
      : await Listings[catalogSourceOf(provider)](draft, provider);
  };
}
