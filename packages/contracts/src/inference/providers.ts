// The provider axis: registry rows, data. Each is a `ProviderDef` parsed through one schema: the built-ins from
// `builtin-providers.ts`, a plugin's from its manifest, an admin's from `provider_rows`. Adding a provider is a row edit,
// never a `Record` entry.
//
// The id is half of the credential AAD (`${userId}|${provider}`), which is why built-ins are bare and runtime rows are
// namespaced (`plugin:<name>/<id>`): a plugin row can never shadow a built-in id and inherit its sealed rows. A rename
// orphans the credentials sealed under the old id by construction; the pane says so.

import type { Branded, LookupText } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { stableStringify } from "@orb/kit/stable-stringify";
import { z } from "zod";
import type { ChatApi } from "./apis.ts";
import type { BuiltinRowId } from "./builtin-providers.ts";
import { BUILTIN_EXAMPLE_BASE_URLS, BUILTIN_IMAGE_BASE_URLS, BUILTIN_PROVIDER_ROWS } from "./builtin-providers.ts";
import type { DeclaredPath, EndpointFeatures, ServerFeatures } from "./features.ts";
import { foldFeatures, foldRouteFeatures } from "./features.ts";
import type { ProviderId, ProviderOrigin } from "./provider-id.ts";
import { isPluginProviderId, PLUGIN_PROVIDER_ID_PREFIX, pluginNameOfProviderId } from "./provider-id.ts";
import type { Dialect, ProviderDef, ProviderDefInput, ProviderRoute } from "./provider-schema.ts";
import { providerDefSchema } from "./provider-schema.ts";
import type { DeclaredRouteKey, RouteKey } from "./route-key.ts";
import { declaredRouteKeyOf, routeKeyOf, sameDeclaredRoute } from "./route-key.ts";
import type { Task } from "./tasks.ts";
import { taskDef } from "./tasks.ts";
import { parseUrl } from "./url-parse.ts";
import type { CatalogReader, OwnCatalogSource, ServerDiagnostics, Wire } from "./wires.ts";
import { CATALOG_READER_DEFS, DIAGNOSTICS_ROUTES, inspectsOnRoute, SERVER_DIAGNOSTICS, WIRE_DEFS } from "./wires.ts";

// A built-in row's id is bare and a plugin row's is namespaced. The parse refuses the other spelling in each place, so
//  the two populations can never cross.
const builtinProviderDefSchema = providerDefSchema.refine((row) => !isPluginProviderId(row.id), {
  message: `a built-in provider id is bare, never ${PLUGIN_PROVIDER_ID_PREFIX}-namespaced`,
  path: ["id"],
}) satisfies z.ZodType<ProviderDef, ProviderDefInput>;

/** The id of a shipped row. A reader keyed by built-in row takes this, so a renamed row fails where it is named. */
export type BuiltinProviderId = BuiltinRowId;

/** The shipped rows, parsed ONCE at module load through the same schema a plugin or admin row goes
 *  through. A malformed row is a boot failure, not a runtime surprise. */
export const BUILTIN_PROVIDERS: readonly ProviderDef[] = z.array(builtinProviderDefSchema).parse(BUILTIN_PROVIDER_ROWS);

const BUILTIN_BY_ID: ReadonlyMap<LookupText<ProviderId>, ProviderDef> = new Map(BUILTIN_PROVIDERS.map((row) => [row.id, row]));

export function builtinProvider(id: LookupText<ProviderId>): ProviderDef | undefined {
  return BUILTIN_BY_ID.get(id);
}

/** The shipped row of a built-in id. The table parses at module load with every row in it, so a missing row is a build
 *  fault: it throws, where a reader that must run on the row has nothing to fall back to. */
export function requireBuiltinProvider(id: BuiltinProviderId): ProviderDef {
  const row = builtinProvider(id);
  if (row === undefined) {
    throw new Error(`the built-in providers carry no "${id}" row`);
  }
  return row;
}

/** A row's origin, read off its id: the admin door refuses a shipped id and a plugin row's id is namespaced, so an id the
 *  shipped table does not hold is an authored row's. */
export function providerOriginOf(id: LookupText<ProviderId>): ProviderOrigin {
  return builtinProvider(id) === undefined ? "authored" : "builtin";
}

/** Whether a connection's turn cells come from its own declaration on this row: an endpoint row that names no server of
 *  its own (an authored row, or one that states `declaredTurns`). A shipped row for such a model describes a vendor's
 *  API, so it only suggests; a shipped endpoint row for a named server (vLLM, Ollama) keeps its measured and curated
 *  cells as stated. `server` is the row's server-level block as the connection folds it. */
export function declaresTurns(provider: Pick<ProviderDef, "id" | "auth">, server: ServerFeatures): boolean {
  return provider.auth === "endpoint" && (server.declaredTurns ?? providerOriginOf(provider.id) === "authored");
}

/** The separator inside a minted connection label, between the provider's name and the model or the qualifier. The server
 *  mints labels with it, the client splits them on it to tell whether a label already names the connection's model, and the
 *  admin label refusal guards it. */
export const CONNECTION_LABEL_SEPARATOR = " \u00B7 ";

/** What a row with no fixed server of its own says after its label, once an admin added it: the one word that keeps it apart from the built-in row of that name. */
export const ADMIN_PROVIDER_LABEL_MARKER = "added by an admin";

/** The name a person sees for a provider row. A label is free text, so only a built-in row shows it bare: a plugin row
 *  adds its plugin's name, an admin row with a fixed base URL adds that URL's host, and an admin row with none (its
 *  connections name the server) says an admin added it. A plugin or admin row labelled "Anthropic" then never reads as
 *  the built-in row of that name, which matters because a key typed under it goes to that row's server. */
export function providerDisplayLabel(provider: Pick<ProviderDef, "id" | "label" | "baseUrl">): string {
  return qualifiedLabel(provider, ADMIN_PROVIDER_LABEL_MARKER);
}

/** The provider's part of a minted connection name. It is {@link providerDisplayLabel} without the admin marker: an admin row's
 *  connections name their own server, so "added by an admin" would travel into every connection's stored name, where it says
 *  nothing about that connection. */
export function providerConnectionName(provider: Pick<ProviderDef, "id" | "label" | "baseUrl">): string {
  return qualifiedLabel(provider, null);
}

/** `noServer` is what follows the label of an admin row with no fixed base URL; `null` follows it with nothing. */
function qualifiedLabel(provider: Pick<ProviderDef, "id" | "label" | "baseUrl">, noServer: string | null): string {
  const plugin = pluginNameOfProviderId(provider.id);
  if (plugin !== undefined) {
    return `${provider.label}${CONNECTION_LABEL_SEPARATOR}plugin ${plugin}`;
  }
  if (providerOriginOf(provider.id) === "builtin") {
    return provider.label;
  }
  // The parser `fetch` dials through names the host, so the label never names one the key does not go to.
  const host = provider.baseUrl === undefined ? undefined : parseUrl(provider.baseUrl)?.host;
  const qualifier = host ?? noServer;
  return qualifier === null ? provider.label : `${provider.label}${CONNECTION_LABEL_SEPARATOR}${qualifier}`;
}

// A row with no value holds null, which the lookups answer as absent.
const presentUrls = (table: Readonly<Record<string, string | null>>): ReadonlyMap<string, string> =>
  new Map(Object.entries(table).flatMap(([id, url]): [string, string][] => (url === null ? [] : [[id, url]])));

const EXAMPLE_BASE_BY_ID = presentUrls(BUILTIN_EXAMPLE_BASE_URLS);

/** The placeholder Server URL for a built-in endpoint row; `undefined` for any other row. */
export function exampleBaseUrl(providerId: ProviderId): string | undefined {
  return EXAMPLE_BASE_BY_ID.get(providerId);
}

const IMAGE_BASE_BY_ID = presentUrls(BUILTIN_IMAGE_BASE_URLS);

/** The base URL a connection's image generation is sent to when its built-in row names one apart from the chat base
 *  URL; `undefined` for every other row, a plugin, admin or Custom row included. */
export function builtinImageBaseUrl(providerId: LookupText<ProviderId>): string | undefined {
  return IMAGE_BASE_BY_ID.get(providerId);
}

/** The base URL one route dials: the server's base, with the route's own path resolved against its ORIGIN, so
 *  `/beta` on `https://api.deepseek.com` reads `https://api.deepseek.com/beta`. No base stays none. */
export function routeBaseUrl(base: string | null, path: DeclaredPath | undefined): string | null {
  return base === null || path === undefined ? base : (parseUrl(path, base)?.href ?? base);
}

/** The route a row leads with, in authored order. A row-wide reader (a picker's example label, the catalog's
 *  list reader) names its wire here; a resolve names the route it selected, never this one. The row schema
 *  refuses an empty `routes` list, so every parsed row carries this one. */
export function primaryRoute(provider: ProviderDef): ProviderRoute {
  const route = provider.routes[0];
  if (route === undefined) {
    throw new Error(`provider "${provider.id}" parsed with no route; the row schema refuses an empty list`);
  }
  return route;
}

/** A provider definition's identity: two definitions are the same provider exactly when their keys are equal. */
export type ProviderDefinitionKey = Branded<"ProviderDefinitionKey">;
const providerDefinitionKeySchema = brandedId("ProviderDefinitionKey");

/** The one spelling of a definition's identity, which the owner's provider claim hashes and a plugin upgrade compares.
 *  Object keys are sorted at every depth, because a record leaf (`samplerKeys`, a price's `inputByModality`) keeps the
 *  order its author wrote, and a reordered release is the same provider; route and list order stay part of the
 *  definition. */
export function providerDefinitionKey(def: ProviderDef): ProviderDefinitionKey {
  return providerDefinitionKeySchema.parse(stableStringify(def));
}

/** The wire a row-wide reader names: the leading route's. */
export function providerWire(provider: ProviderDef): Wire {
  return primaryRoute(provider).wire;
}

/** The model list a server's facts read: its stated `features.catalogReader`, else the one reader its routes' wires
 *  imply. A row whose routes imply two readers states one; the row schema refuses it otherwise. */
export function catalogReaderOf(provider: Pick<ProviderDef, "features" | "routes">): CatalogReader {
  return provider.features?.catalogReader ?? impliedCatalogReader(provider.routes) ?? "none";
}

/** The wire a row's model list is read over: the first route's whose wire implies the row's catalog reader, else the
 *  leading route's. Route order is preference, so a row may lead with a route whose wire lists nothing it reads. */
export function catalogWire(provider: ProviderDef): Wire {
  const reader = catalogReaderOf(provider);
  return provider.routes.find((route) => WIRE_DEFS[route.wire].catalogReader === reader)?.wire ?? providerWire(provider);
}

/** Where a row's model list comes from, the key every catalog table reads: OpenRouter's own catalog, else the wire the
 *  list is read over ({@link catalogWire}). A `modelInfoApi` refines the `openai-compat` list one stage further. */
export type CatalogSource = Wire | OwnCatalogSource;

export function catalogSourceOf(provider: ProviderDef): CatalogSource {
  return CATALOG_READER_DEFS[catalogReaderOf(provider)].ownSource ?? catalogWire(provider);
}

/** The one reader a row's routes imply, or `undefined` when they imply none or two. */
function impliedCatalogReader(routes: readonly Pick<ProviderRoute, "wire">[]): CatalogReader | undefined {
  const readers = new Set(routes.map((route) => WIRE_DEFS[route.wire].catalogReader).filter((reader) => CATALOG_READER_DEFS[reader].namesList));
  const [only, ...rest] = readers;
  return rest.length > 0 ? undefined : only;
}

/** The protocol a server's diagnostics speak: the folded statement (a connection's or a detected server's) where one
 *  is given, else the row's, else the one its routes' wires imply. `undefined`: the routes speak several and nothing
 *  states which, so no diagnostic picks one; every shipped row states its own. */
export function diagnosticsOf(provider: Pick<ProviderDef, "features" | "routes">, stated?: ServerDiagnostics): ServerDiagnostics | undefined {
  if (stated !== undefined || provider.features?.diagnostics !== undefined) {
    return stated ?? provider.features?.diagnostics;
  }
  const [only, ...rest] = diagnosticsOnRoutes(provider.routes);
  return rest.length > 0 ? undefined : (only ?? "none");
}

/** Whether some route answers on a wire that implements inspect ({@link inspectsOnRoute}): the editor offers a test
 *  request only to a connection one of whose routes can carry it. */
export function inspectsOnRoutes(routes: readonly Pick<ProviderRoute, "wire" | "apis">[]): boolean {
  return routes.some((route) => (route.apis.length === 0 ? inspectsOnRoute(route.wire, null) : route.apis.some((api) => inspectsOnRoute(route.wire, api))));
}

/** The diagnostics protocols a row's routes' wires speak, in {@link SERVER_DIAGNOSTICS} order. */
export function diagnosticsOnRoutes(routes: readonly Pick<ProviderRoute, "wire">[]): readonly ServerDiagnostics[] {
  return SERVER_DIAGNOSTICS.filter((protocol) => routes.some((route) => route.wire === DIAGNOSTICS_ROUTES[protocol]?.wire));
}

/** A server's own facts: the row's server block under the layers above it, a detected server's block and then the
 *  connection's declaration. The one reader of a server fact; a draft, which has no declaration yet, reads the row. */
export function serverFeaturesOf(provider: Pick<ProviderDef, "features">, ...upper: readonly (EndpointFeatures | undefined)[]): ServerFeatures {
  return foldFeatures(provider.features, ...upper);
}

/** Every route key the row speaks, route by route and api by api in row order: the keys a fact read before a route is
 *  chosen is asked under. A route with no chat api has one key, its api `null`. The row layers fold under the api's
 *  protocol default, as the resolver folds them; the detected server and the connection's declaration do not exist
 *  before a route is chosen, so a key read here covers the row layers only. */
export function routeKeysOf(provider: Pick<ProviderDef, "id" | "routes" | "features">): readonly RouteKey[] {
  return provider.routes.flatMap((route) =>
    (route.apis.length === 0 ? [null] : route.apis).map((api) =>
      routeKeyOf({ provider: provider.id, wire: route.wire, api, path: route.path, features: foldRouteFeatures(api, provider.features, route.features) }),
    ),
  );
}

/** Whether a task's turn is addressed by a chat api ({@link TaskDef}'s `chatApi`). */
export function taskSpeaksChatApi(task: Task): boolean {
  return taskDef(task).chatApi;
}

/** Every key a connection's declaration can hold an entry under, once each, in row order: each api of a route that carries a chat
 *  task, and the route as a whole (api `null`) where it carries a task no chat api reaches or speaks no api. These are
 *  the keys a resolve reads an entry by, so an entry under any other key is a statement nothing reads. A connection that
 *  states its server's own routes (`declared.ownRoutes`) is read on those in place of the row's. */
export function declaredRouteKeysOf(
  provider: Pick<ProviderDef, "routes">,
  declared?: { readonly ownRoutes?: readonly ProviderRoute[] | undefined } | null,
): readonly DeclaredRouteKey[] {
  const keys = (declared?.ownRoutes ?? provider.routes).flatMap((route) => {
    const tasks = routeTasks(route);
    const apis = tasks.some(taskSpeaksChatApi) ? route.apis : [];
    const whole = route.apis.length === 0 || tasks.some((task) => !taskSpeaksChatApi(task)) ? [null] : [];
    return [...apis, ...whole].map((api) => declaredRouteKeyOf(route, api));
  });
  // Two routes of one wire and path (a row's chat and Responses routes) share the route-as-a-whole key.
  return keys.filter((key, index) => keys.findIndex((other) => sameDeclaredRoute(other, key)) === index);
}

/** The key of the row's leading route and api: where a draft, which pins no api, reads its list. Like {@link routeKeysOf}
 *  it folds the row layers only, since a draft has no detected server or declaration yet. */
export function leadingRouteKey(provider: ProviderDef): RouteKey {
  const route = primaryRoute(provider);
  const api = route.apis[0] ?? null;
  return routeKeyOf({ provider: provider.id, wire: route.wire, api, path: route.path, features: foldRouteFeatures(api, provider.features, route.features) });
}

/** The transport package the row's server speaks; `undefined` for a row with no route on a wire that takes one.
 *  Dialect is a property of the wire's transport (`WIRE_DEFS[wire].takesDialect`), so only such a route carries one. */
export function providerDialect(provider: ProviderDef): Dialect | undefined {
  return provider.routes.find((route) => WIRE_DEFS[route.wire].takesDialect)?.dialect;
}

/** What ONE route serves: the wire's ceiling ∩ the route's narrowing. */
export function routeTasks(route: ProviderRoute): readonly Task[] {
  const wire: readonly Task[] = WIRE_DEFS[route.wire].serves;
  return route.serves === undefined ? wire : wire.filter((task) => route.serves?.includes(task) === true);
}

/** The apis a provider's routes may pick, in row order: the one coherence home. The picker offers this, the write
 *  validates against it and resolve re-checks it. */
export function coherentApis(provider: ProviderDef): readonly ChatApi[] {
  const apis: ChatApi[] = [];
  for (const route of provider.routes) {
    for (const api of route.apis) {
      if (!apis.includes(api)) {
        apis.push(api);
      }
    }
  }
  return apis;
}

/** Provider-level: what the PICKER may offer — every route's wire ceiling ∩ its narrowing, in row order. */
export function providerTasks(provider: ProviderDef): readonly Task[] {
  const tasks: Task[] = [];
  for (const route of provider.routes) {
    for (const task of routeTasks(route)) {
      if (!tasks.includes(task)) {
        tasks.push(task);
      }
    }
  }
  return tasks;
}
