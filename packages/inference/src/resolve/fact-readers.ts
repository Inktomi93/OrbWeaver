// What a row's facts read from the warmed mirrors, and the registration of the row's owner as a reader of each: the
// kind the evidence states, the endpoint list's row for a model, the mirror a warm fills and whether the held mirrors
// already carry every fact a warm would read. Nothing here dials.

import type { AgentSdkModel, CatalogReader, ModelInfoApi, ModelKind, ProviderDef, UserConnection } from "@orb/contracts/inference";
import { catalogReaderOf, routeKeysOf } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { findModel } from "#identity";
import { googleModelId } from "../backends/google/model.ts";
import { curatedKind } from "../capability/sources/curated/loader.ts";
import type { Mirror } from "../contract/catalog.ts";
import type { EndpointModel } from "../contract/runtime.ts";
import type { ResolverContext } from "../contract/task-resolution.ts";
import { behaveAs, behavedServerFeatures, catalogUrl, detectionUrl, serverDetectUrl } from "./behave-as.ts";

/** The kind the evidence states: the row's declaration, the provider's catalog (read from the warmed mirror), the
 *  curated rows; `undefined` when none states one. */
export function statedKind(
  ctx: ResolverContext,
  args: { readonly provider: ProviderDef; readonly connection: UserConnection; readonly includeDeclared?: boolean | undefined },
): ModelKind | undefined {
  const { provider, connection } = args;
  const reader = catalogReaderOf(provider);
  let catalogKind: ModelKind | undefined;
  if (reader === "openrouter") {
    catalogKind = ctx.openRouterCatalog.get()?.find((entry) => entry.id === connection.model)?.kind;
  } else if (KIND_LIST_READERS.has(reader)) {
    // Native discovery (Google's method list, a local server's model-info API) states a kind the generic list lacks.
    catalogKind = endpointEntryFor(ctx, { provider, connection, model: connection.model }).entry?.kind;
  }
  return (args.includeDeclared === false ? undefined : connection.declared?.kind) ?? catalogKind ?? curatedRouteKind(provider, connection.model);
}

/** The readers whose list the endpoint mirror holds. */
const ENDPOINT_LIST_READERS: ReadonlySet<CatalogReader> = new Set<CatalogReader>(["google", "openai-models", "anthropic"]);

/** The endpoint-mirror readers whose list can state a model's kind; the Anthropic list states none. */
const KIND_LIST_READERS: ReadonlySet<CatalogReader> = new Set<CatalogReader>(["google", "openai-models"]);

/** The curated kind for a model, asked on each of the row's routes in row order, before a route is chosen: a kind is
 *  read under every route the row speaks, never the first one alone. */
function curatedRouteKind(provider: ProviderDef, model: ModelId): ModelKind | undefined {
  for (const route of routeKeysOf(provider)) {
    const kind = curatedKind({ model, route });
    if (kind !== undefined) {
      return kind;
    }
  }
  return undefined;
}

/** The daemon catalog this row reads: its owner's, for the row's own key, the one its warm fills. */
function agentSdkCatalogOf(ctx: ResolverContext, provider: ProviderDef, connection: UserConnection): Mirror<AgentSdkModel[]> | undefined {
  return ctx.agentSdkCatalog({ ownerId: connection.ownerId, provider, credentialId: connection.credentialId });
}

/** The rows that catalog holds, or `null` when it holds none. */
export function agentSdkRowsOf(ctx: ResolverContext, provider: ProviderDef, connection: UserConnection): AgentSdkModel[] | null {
  return agentSdkCatalogOf(ctx, provider, connection)?.get() ?? null;
}

/** The endpoint mirror's row for this connection's model, for the two readers whose list the mirror holds, beside
 *  whether a list was there to read: a cold mirror or a row with no endpoint list states `listRead: false` and no row. */
export function endpointEntryFor(
  ctx: ResolverContext,
  { provider, connection, model }: { readonly provider: ProviderDef; readonly connection: UserConnection; readonly model: ModelId },
): { readonly entry: EndpointModel | undefined; readonly listRead: boolean } {
  const catalog = catalogReaderOf(provider);
  const baseUrl = ENDPOINT_LIST_READERS.has(catalog) ? catalogUrl(ctx, provider, connection) : null;
  if (baseUrl === null) {
    return { entry: undefined, listRead: false };
  }
  const catalogId = catalog === "google" ? googleModelId(model) : model;
  const reader = modelInfoApiOf(ctx, provider, connection);
  const list = ctx.endpointModels(baseUrl, reader, endpointMirrorTenant(connection)).get();
  return {
    entry: list === null ? undefined : findModel(list, catalogId),
    listRead: list !== null,
  };
}

/** Whose list a row's endpoint mirror holds. A server that authenticates the caller may answer each credential with a
 *  different model list, so an authenticated row keeps its own mirror, named by the credential row's id (never the
 *  secret) or, for a row that authenticates only through its own headers, by the row. An anonymous server answers
 *  everyone alike, so its rows share one mirror (`null`). */
export function endpointMirrorTenant(connection: UserConnection): string | null {
  if (connection.credentialId !== null) {
    return connection.credentialId;
  }
  return Object.keys(connection.transport?.headers ?? {}).length > 0 ? connection.id : null;
}

/** The reader this row dials beside `/v1/models`: the folded `features.modelInfoApi` (wire ← registered row ←
 *  detected row ← declared), so the models mirror keys on the detected reader. */
export function modelInfoApiOf(ctx: Pick<ResolverContext, "detectedServer">, provider: ProviderDef, connection: UserConnection): ModelInfoApi | undefined {
  return behavedServerFeatures(provider, behaveAs(ctx, provider, connection), connection).modelInfoApi;
}

/** The id OpenRouter's catalog row says this model shares its facts with (a floating alias's target, a `:batch`
 *  variant's base), read off the row the connection names exactly: the alias is a statement about that served row.
 *  The advertised tier stays keyed on the connection's own id for the same reason. */
export function catalogAliasOf(ctx: ResolverContext, provider: ProviderDef, model: ModelId): string | undefined {
  return catalogReaderOf(provider) === "openrouter" ? ctx.openRouterCatalog.get()?.find((entry) => entry.id === model)?.aliasOf : undefined;
}

/** Record the row's owner as a reader of every mirror the row's facts read now, and of no other: its detect answers (the
 *  URL's, and the model's own server behind a proxy), its catalog, and the router's catalog, which the sibling-route
 *  tier reads on every route. */
export function noteFactReader(ctx: ResolverContext, provider: ProviderDef, connection: UserConnection): void {
  const detectUrl = detectionUrl(provider, connection);
  const serverUrl = serverDetectUrl(ctx, provider, connection);
  const catalog = catalogMirrorOf(ctx, behaveAs(ctx, provider, connection), connection);
  ctx.readsFacts(connection, [
    ...(detectUrl === null ? [] : [ctx.detectedServer(detectUrl)]),
    ...(serverUrl === null || serverUrl === detectUrl ? [] : [ctx.detectedServer(serverUrl)]),
    ...(catalog === undefined ? [] : [catalog]),
    ctx.openRouterCatalog,
  ]);
}

/** The mirror `warmFor` fills for this row, or `undefined` where no catalog is read (a builtin row's closed set). */
export function catalogMirrorOf(ctx: ResolverContext, provider: ProviderDef, connection: UserConnection): Pick<Mirror<unknown>, "hydrate" | "key"> | undefined {
  if (provider.catalog === "builtin") {
    return;
  }
  const reader = catalogReaderOf(provider);
  if (reader === "agent-sdk") {
    return agentSdkCatalogOf(ctx, provider, connection);
  }
  if (reader === "openrouter") {
    return ctx.openRouterCatalog;
  }
  const baseUrl = catalogUrl(ctx, provider, connection);
  return baseUrl === null ? undefined : ctx.endpointModels(baseUrl, modelInfoApiOf(ctx, provider, connection), endpointMirrorTenant(connection));
}

/** Whether the held mirrors carry every fact a warm would read for this row's kind: the detect answer, the catalog,
 *  and, for a listed model a server's native API describes, that model's own probe. */
export function kindFactsHeld(ctx: ResolverContext, registered: ProviderDef, behaved: ProviderDef, connection: UserConnection): boolean {
  const detectUrl = detectionUrl(registered, connection);
  if (detectUrl !== null && ctx.detectedServer(detectUrl).get() === null) {
    return false;
  }
  if (behaved.catalog === "builtin") {
    return true;
  }
  const catalog = catalogReaderOf(behaved);
  if (catalog === "openrouter") {
    return ctx.openRouterCatalog.get() !== null;
  }
  const baseUrl = catalogUrl(ctx, behaved, connection);
  if (!KIND_LIST_READERS.has(catalog) || baseUrl === null) {
    return true;
  }
  const reader = modelInfoApiOf(ctx, behaved, connection);
  if (ctx.endpointModels(baseUrl, reader, endpointMirrorTenant(connection)).get() === null) {
    return false;
  }
  const { entry } = endpointEntryFor(ctx, { provider: behaved, connection, model: connection.model });
  // Only a native reader's probe can state a kind, and only where the list did not.
  return entry === undefined || reader === undefined || entry.probed === true || entry.kind !== undefined;
}
