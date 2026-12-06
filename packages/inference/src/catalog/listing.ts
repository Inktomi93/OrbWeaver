// THE ONE model-list read (§7.4): what a provider can list, for a connection being AUTHORED (no row yet) or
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
import type { CatalogRefreshOutcome, ModelCatalogEntry, ModelKind, ModelListing, ProviderDef } from "@orb/contracts/inference";
import { providerDialect, providerWire, TOOLS_PARAMETER } from "@orb/contracts/inference";
import { agentSdkCatalogEntry } from "../backends/agent-sdk/index.ts";
import { listAnthropicModels } from "../backends/anthropic-messages/index.ts";
import { deadlineSignal } from "../backends/http/abort-flatten.ts";
import { abortableWait } from "../backends/http/abort-wait.ts";
import { judgesTheKey } from "../backends/http/error-classify.ts";
import { authHeaders, fetchJson, keyCheckUrl, SERVER_READ_TIMEOUT_MS } from "../backends/http/fetch-json.ts";
import { resolvedScrubSet } from "../backends/http/sanitize.ts";
import type { ListingDoor } from "../backends/wire/model-listing.ts";
import { bareCatalogEntry, failedListing, listingOf } from "../backends/wire/model-listing.ts";
import { curatedIdsFor, curatedKind, curatedRows } from "../capability/sources/curated/loader.ts";
import type { CatalogListingDeps } from "../contract/catalog.ts";
import type { ProviderScrubSet } from "../contract/errors.ts";
import { assertNever, ProviderError } from "../contract/errors.ts";
import type { CatalogDraft, EndpointModel, MirrorWarm } from "../contract/runtime.ts";
import { fetchEndpointModels } from "./endpoint.ts";
import { listGoogleModels } from "./google.ts";

const AGENT_SDK_LISTING_CANCELLED = "the Claude runtime model listing was cancelled";

/** A provider's curated rows: the whole of what the in-process runtime can run for it, named and described as
 *  the rows present them. */
export function builtinCatalog(provider: ProviderDef): ModelCatalogEntry[] {
  return curatedIdsFor(provider.id).map((id) => {
    const query = { model: id, route: { provider: provider.id, wire: providerWire(provider) } };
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

function builtinListing(provider: ProviderDef, door: ListingDoor): ModelListing {
  return listingOf(builtinCatalog(provider), door);
}

/** An endpoint list row as a catalog entry: the facts its reader stated, every other field unknown. Stated tool support
 *  rides `supportedParameters` as OpenRouter's entries carry it, so the picker reads one seat. */
function endpointCatalogEntry(row: EndpointModel): ModelCatalogEntry {
  return {
    ...bareCatalogEntry(row),
    ...(row.listedPrice?.prompt === undefined ? {} : { promptPrice: row.listedPrice.prompt }),
    ...(row.listedPrice?.completion === undefined ? {} : { completionPrice: row.listedPrice.completion }),
    ...(row.input === undefined ? {} : { inputModalities: [...row.input] }),
    ...(row.output === undefined ? {} : { outputModalities: [...row.output] }),
    ...(row.tools === undefined ? {} : { supportedParameters: [TOOLS_PARAMETER] }),
    ...(row.maxCompletionTokens === undefined ? {} : { maxCompletionTokens: row.maxCompletionTokens }),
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

/** A wire whose list authenticates only through a branded `ResolvedSecret` cannot take a raw draft key. */
function savedCredentialOnly(provider: ProviderDef): ModelListing {
  return { listed: false, reason: `${provider.label} lists its models only under a saved credential` };
}

interface KeyVerdictTarget {
  readonly provider: ProviderDef;
  readonly baseUrl: string;
  readonly secret: string | null;
  readonly headers: Readonly<Record<string, string>> | undefined;
  readonly secrets: ProviderScrubSet;
  readonly signal: AbortSignal;
}

export function createCatalogListing(deps: CatalogListingDeps): (draft: CatalogDraft) => Promise<ModelListing> {
  // A row whose models list answers without a key (NanoGPT) states its key check (`features.keyCheckPath`, a free keyed
  // read), so a draft key is judged there by the rule a chat turn strikes by: a refusal names the key, and a check
  // that got no verdict (a timeout, a 5xx, the network) marks the list unchecked and never blocks the add.
  const withKeyVerdict = async (listing: ModelListing, target: KeyVerdictTarget): Promise<ModelListing> => {
    const path = target.provider.features?.keyCheckPath;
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
        label: `${target.provider.id} key check`,
        wire: providerWire(target.provider),
        signal: read.signal,
      });
      return listing;
    } catch (err) {
      const forbiddenIsNotCredentialVerdict = target.provider.features?.forbiddenIsNotCredentialVerdict === true;
      if (err instanceof ProviderError && judgesTheKey(err, forbiddenIsNotCredentialVerdict)) {
        return failedListing(err, target.secrets, forbiddenIsNotCredentialVerdict);
      }
      return { ...listing, keyUnchecked: true };
    } finally {
      read.dispose();
    }
  };

  /** Where a draft's list is read: the provider's leading wire, which every route's list shares. */
  const doorOf = (provider: ProviderDef): ListingDoor => ({
    route: { provider: provider.id, wire: providerWire(provider) },
    label: `${provider.id} models`,
    warn: (message): void => {
      deps.warn({ providerId: provider.id }, message);
    },
  });

  const credentialFor = (draft: CatalogDraft, provider: ProviderDef, credentialId: ResolvedSecret["credentialId"]): Promise<ResolvedSecret> =>
    deps.resolveCredential({ credentialId, ownerId: draft.principal.userId, providerId: provider.id });

  const agentSdkListing = async (draft: CatalogDraft, provider: ProviderDef): Promise<ModelListing> => {
    if (!("credentialId" in draft.secret)) {
      return savedCredentialOnly(provider);
    }
    if (deps.listAgentSdk === undefined) {
      return { listed: false, reason: `${provider.label} needs the bundled Claude runtime, which this server does not have` };
    }
    const credential = await credentialFor(draft, provider, draft.secret.credentialId);
    // The daemon's listing is a shared warm no one caller ends, so this caller stops waiting on its own abort.
    const warmed = await abortableWait(deps.listAgentSdk({ ownerId: draft.principal.userId, credential, provider }), draft.signal, AGENT_SDK_LISTING_CANCELLED);
    return warmed.ok ? listingOf(warmed.value.map(agentSdkCatalogEntry), doorOf(provider)) : { listed: false, reason: warmed.reason };
  };

  const anthropicListing = async (draft: CatalogDraft, provider: ProviderDef): Promise<ModelListing> => {
    if ("key" in draft.secret) {
      // A key typed into the add dialog, before anything is saved: a plain read, no row and no decrypt.
      const { key } = draft.secret;
      const dial = {
        baseUrl: provider.baseUrl ?? draft.baseUrl,
        secret: key,
        secrets: resolvedScrubSet({ credential: { secret: key }, transport: null }),
        label: `${provider.id} models`,
        signal: draft.signal,
        warn: (message: string): void => deps.warn({ providerId: provider.id }, message),
      };
      return providerWire(provider) === "google-generative-ai"
        ? await listGoogleModels(dial, deps.fetch, provider.id)
        : await listAnthropicModels(dial, deps.fetch, provider.id);
    }
    const credential = await credentialFor(draft, provider, draft.secret.credentialId);
    return deps.listModels({
      connection: {
        wire: providerWire(provider),
        dialect: providerDialect(provider) ?? "openai-compatible",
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

  const endpointListing = async (draft: CatalogDraft, provider: ProviderDef): Promise<ModelListing> => {
    const baseUrl = provider.baseUrl ?? draft.baseUrl;
    if (baseUrl === null) {
      return { listed: false, reason: `${provider.label} needs a server URL to list its models` };
    }
    const secret = "key" in draft.secret ? draft.secret.key : (await credentialFor(draft, provider, draft.secret.credentialId)).secret;
    const secrets = resolvedScrubSet({ credential: { secret }, transport: draft.headers === undefined ? null : { headers: draft.headers } });
    try {
      // The provider row's reader (a draft has no `declared` block yet), so an Ollama embedder lists as one.
      const rows = await fetchEndpointModels({
        scheduleTimeout: deps.scheduleTimeout,
        fetch: deps.fetch,
        baseUrl,
        secret,
        headers: draft.headers,
        secrets,
        signal: draft.signal,
        modelInfoApi: provider.features?.modelInfoApi,
        warn: (message) => {
          deps.warn({ providerId: provider.id }, message);
        },
      });
      return await withKeyVerdict(listingOf(rows.map(endpointCatalogEntry), doorOf(provider)), {
        provider,
        baseUrl,
        secret,
        headers: draft.headers,
        secrets,
        signal: draft.signal,
      });
      // a failed dial is returned as `failedListing(err, secrets)`, i.e. `{ listed: false, reason }` with the scrubbed reason (backends/wire/model-listing.ts); the model picker (client credentials/lib/model-picker-model.ts) turns it into its failed arm with the reason and a retry, and the pane offers a typed id. Ends if callers require a successful catalog.
    } catch (err) {
      return failedListing(err, secrets, provider.features?.forbiddenIsNotCredentialVerdict === true);
    }
  };

  return async (draft): Promise<ModelListing> => {
    const provider = deps.registry.get(draft.providerId, draft.principal.userId);
    if (provider === undefined) {
      throw new ProviderError({ kind: "invalid", retryable: false, message: `provider "${draft.providerId}" is not registered` });
    }
    if (provider.catalog === "builtin") {
      return builtinListing(provider, doorOf(provider));
    }
    if (providerDialect(provider) === "openrouter") {
      const warmed = await deps.warmOpenRouter();
      if (warmed.ok) {
        return listingOf(warmed.value, doorOf(provider));
      }
      // A catalog that lost only its embeddings or rerank list still lists the chat models it holds, and names the kinds it lacks.
      return warmed.partial === null ? { listed: false, reason: warmed.reason } : listingOf(warmed.partial, doorOf(provider), warmed.missing);
    }
    // A draft has no `api` pin yet, so the leading route is the one its list reads: a row's routes differ in
    // protocol, never in what its model list is.
    const wire = providerWire(provider);
    switch (wire) {
      case "agent-sdk":
        return await agentSdkListing(draft, provider);
      case "google-generative-ai":
      case "anthropic-messages":
        return await anthropicListing(draft, provider);
      case "openai-compat":
        return await endpointListing(draft, provider);
      case "local-light":
        // The in-process tier serves only what it bundles, whatever the row's strategy says.
        return builtinListing(provider, doorOf(provider));
      default:
        return assertNever(wire, "catalog listing wire");
    }
  };
}
