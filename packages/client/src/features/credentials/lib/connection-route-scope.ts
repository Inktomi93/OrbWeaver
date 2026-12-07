// The connection editor's route scope: which route of the row a statement is written for, the flat view the fact rows
// read for that route, and the write that puts each part back on its own level of the stored `declared` block. A
// feature leaf the server describes goes to `declared.server`, every other feature leaf, the price among them, to the
// route's entry, and the model facts stay shared by every route. The extra body fields and the request-body pair are the
// route's too; the headers and the reply map stay on the connection's `transport`, because they describe its server.

import type {
  ApiFeatures,
  ConnectionTransportDoc,
  DeclaredCapability,
  DeclaredCapabilityPatch,
  DeclaredRoute,
  DeclaredRouteKey,
  EndpointFeatures,
  ProviderDef,
  RouteBodyTransport,
  RouteKey,
  ServerFeatures,
} from "@orb/contracts/inference";
import { declaredRouteKeysOf, declaredRouteOf, endpointFeaturesSchema, sameDeclaredRoute, serverFeaturesSchema } from "@orb/contracts/inference";
import type { JsonObject } from "@orb/kit/json";
import type { RouteDeclared } from "#src/lib/fact-types.ts";
import { declaredRouteLabel } from "#src/lib/provider-labels.ts";

/** One route a connection can state facts for, and how the editor names it. */
export interface RouteChoice {
  readonly key: DeclaredRouteKey;
  readonly label: string;
}

/** The declared key of a resolved route. */
export function declaredKeyOfRoute(route: Pick<RouteKey, "wire" | "api" | "path">): DeclaredRouteKey {
  return { wire: route.wire, api: route.api, path: route.path };
}

function choiceOf(key: DeclaredRouteKey): RouteChoice {
  return { key, label: declaredRouteLabel(key) };
}

/** Every key a statement can be written for, in route order, with the route the connection resolved on among them: a
 *  pin on a route that serves no chat task still resolves there. The routes are the connection's own where it states
 *  them, as its resolve reads them. */
export function routeChoicesOf(
  provider: Pick<ProviderDef, "routes">,
  resolved: DeclaredRouteKey,
  declared: Pick<DeclaredCapability, "ownRoutes"> | null,
): readonly RouteChoice[] {
  const keys = declaredRouteKeysOf(provider, declared);
  return (keys.some((key) => sameDeclaredRoute(key, resolved)) ? keys : [resolved, ...keys]).map(choiceOf);
}

/** A stored entry for a route the row no longer offers, named, with what it states. */
export interface StaleRoute extends RouteChoice {
  readonly entry: DeclaredRoute;
}

/** The entries the connection stated for a route the row no longer offers. The door keeps them as stored, and no
 *  resolve reads them; the editor names each and offers its removal. */
export function staleRouteEntriesOf(declared: DeclaredCapability | null, choices: readonly RouteChoice[]): readonly StaleRoute[] {
  return (declared?.routes ?? [])
    .filter((entry) => !choices.some((choice) => sameDeclaredRoute(choice.key, entry.route)))
    .map((entry) => ({ ...choiceOf(entry.route), entry }));
}

/** The provider rows' feature layers a route reads, the way the resolver folds them (`behavedFeatures`): the registered
 *  row and its route, then the detected row and its route answering the same api. */
export function routeFeatureLayersOf(
  provider: Pick<ProviderDef, "features" | "routes">,
  detected: Pick<ProviderDef, "features" | "routes"> | undefined,
  route: DeclaredRouteKey,
): readonly (EndpointFeatures | undefined)[] {
  const own = provider.routes.find(
    (candidate) => candidate.wire === route.wire && (candidate.path ?? null) === route.path && (route.api === null || candidate.apis.includes(route.api)),
  );
  const answering = detected?.routes.find((candidate) => own?.apis.some((api) => candidate.apis.includes(api)) === true) ?? detected?.routes[0];
  return [provider.features, own?.features, detected?.features, answering?.features];
}

/** The flat view the fact rows read for one route: the shared model facts, and the server block with the route's own
 *  features over it. */
export function routeDeclaredOf(declared: DeclaredCapability | null, route: DeclaredRouteKey): RouteDeclared | null {
  if (declared === null) {
    return null;
  }
  const { server, routes: _routes, ...shared } = declared;
  const own = declaredRouteOf(declared, route)?.features;
  const features = server === undefined && own === undefined ? undefined : { ...server, ...own };
  return features === undefined ? shared : { ...shared, features };
}

/** An entry with nothing but its key states nothing, so it is dropped. */
function statesSomething(entry: DeclaredRoute): boolean {
  return Object.keys(entry).some((member) => member !== "route");
}

/** The stored block with one route's entry replaced by `next` (`undefined` drops it), every other entry kept as it was;
 *  `null` once the block states nothing at all. */
function withEntry(
  declared: Omit<DeclaredCapability, "routes">,
  routes: readonly DeclaredRoute[],
  route: DeclaredRouteKey,
  next: DeclaredRoute | undefined,
): DeclaredCapability | null {
  const kept = routes.filter((entry) => !sameDeclaredRoute(entry.route, route));
  const entries = next === undefined || !statesSomething(next) ? kept : [...kept, next];
  const block: DeclaredCapability = entries.length === 0 ? declared : { ...declared, routes: entries };
  return Object.keys(block).length === 0 ? null : block;
}

const SERVER_LEAVES: ReadonlySet<string> = new Set(serverFeaturesSchema.keyof().options);

function copyLeaf<K extends keyof EndpointFeatures>(from: Pick<EndpointFeatures, K>, to: Pick<EndpointFeatures, K>, key: K): void {
  to[key] = from[key];
}

/** A block, or nothing when it states no leaf. */
function stated<T extends object>(block: T): T | undefined {
  return Object.keys(block).length === 0 ? undefined : block;
}

/** The view's features apart by level, by key alone: the editor moves each leaf it was given whole, a value the server
 *  would refuse included, so the server's parse is what judges it. */
function featuresByLevel(features: EndpointFeatures | undefined): { readonly server: ServerFeatures | undefined; readonly api: ApiFeatures | undefined } {
  const server: EndpointFeatures = {};
  const api: EndpointFeatures = {};
  for (const key of endpointFeaturesSchema.keyof().options) {
    if (features?.[key] !== undefined) {
      copyLeaf(features, SERVER_LEAVES.has(key) ? server : api, key);
    }
  }
  return { server: stated(server), api: stated(api) };
}

/** The stored block after the editor wrote `view` for one route: the view's features split by level, the server
 *  leaves to `server` and the rest to the route's entry, whose other members stay. */
export function declaredFromRouteView(declared: DeclaredCapability | null, route: DeclaredRouteKey, view: RouteDeclared | null): DeclaredCapability | null {
  const { features, ...shared } = view ?? {};
  const split = featuresByLevel(features);
  const { features: _own, ...entry } = declaredRouteOf(declared, route) ?? { route };
  const base: Omit<DeclaredCapability, "routes"> = split.server === undefined ? shared : { ...shared, server: split.server };
  return withEntry(base, declared?.routes ?? [], route, split.api === undefined ? entry : { ...entry, features: split.api });
}

/** The stored block with one route's entry changed by `change`, every other part kept. */
function withRouteEntry(
  declared: DeclaredCapability | null,
  route: DeclaredRouteKey,
  change: (entry: DeclaredRoute) => DeclaredRoute,
): DeclaredCapability | null {
  const { routes = [], ...rest } = declared ?? {};
  return withEntry(rest, routes, route, change(declaredRouteOf(declared, route) ?? { route }));
}
/** The stored block without one route's entry. */
export function withoutRouteEntry(declared: DeclaredCapability | null, route: DeclaredRouteKey): DeclaredCapability | null {
  return withRouteEntry(declared, route, () => ({ route }));
}

/** Where the editor's model-fact rows write: the facts shared by every route, or the picked route's own entry. */
export const FACT_SCOPES = ["every-route", "route"] as const;
export type FactScope = (typeof FACT_SCOPES)[number];

// The model facts the connection states for one route alone, as the flat view the fact rows read: the shared kind, and
// the entry's own capability patch.
function routeCapabilityOf(declared: DeclaredCapability | null, route: DeclaredRouteKey): RouteDeclared | null {
  const capability = declaredRouteOf(declared, route)?.capability;
  if (capability === undefined) {
    return declared?.kind === undefined ? null : { kind: declared.kind };
  }
  return declared?.kind === undefined ? capability : { kind: declared.kind, ...capability };
}

// The stored block after the fact rows wrote `view` for one route alone: its model facts become the entry's capability
// patch, and every other part of the block stays.
function withRouteCapability(declared: DeclaredCapability | null, route: DeclaredRouteKey, view: RouteDeclared | null): DeclaredCapability | null {
  const patch: DeclaredCapabilityPatch = {
    ...(view?.generation === undefined ? {} : { generation: view.generation }),
    ...(view?.embedding === undefined ? {} : { embedding: view.embedding }),
    ...(view?.rerank === undefined ? {} : { rerank: view.rerank }),
  };
  return withRouteEntry(declared, route, ({ capability: _old, ...entry }) => (Object.keys(patch).length === 0 ? entry : { ...entry, capability: patch }));
}

/** The model facts the fact rows read, and how a view they write lands in the stored block: the picked route's own entry
 *  when `routeOnly`, else the facts every route shares. */
export function factScopeOf(
  declared: DeclaredCapability | null,
  route: DeclaredRouteKey,
  routeView: RouteDeclared | null,
  routeOnly: boolean,
): { readonly facts: RouteDeclared | null; readonly write: (view: RouteDeclared | null) => DeclaredCapability | null } {
  if (routeOnly) {
    return { facts: routeCapabilityOf(declared, route), write: (view) => withRouteCapability(declared, route, view) };
  }
  return { facts: routeView, write: (view) => declaredFromRouteView(declared, route, view) };
}

/** What a connection states about the server it reaches, for another connection on the same key and server: the server
 *  block, the protocols it answers and what runs there, the parameters it takes, and each route's quirks and body fields. The model's kind and facts, a route's model facts, its price and its
 *  extra body fields are the model's or the user's choice for that model, so they stay behind. An entry for a route the
 *  row no longer offers stays behind too: the source keeps it unchanged, but on a new connection it is a statement for
 *  a route the row lacks, which the create refuses. */
export function serverStatementsOf(declared: DeclaredCapability | null, provider: Pick<ProviderDef, "routes">): DeclaredCapability | null {
  const offered = declaredRouteKeysOf(provider, declared);
  const routes = (declared?.routes ?? []).flatMap(({ route, features, transport }): DeclaredRoute[] => {
    if (!offered.some((key) => sameDeclaredRoute(key, route))) {
      return [];
    }
    const { pricing: _price, ...quirks } = features ?? {};
    const entry: DeclaredRoute = {
      route,
      ...(Object.keys(quirks).length === 0 ? {} : { features: quirks }),
      ...(transport === undefined ? {} : { transport }),
    };
    return statesSomething(entry) ? [entry] : [];
  });
  const block: DeclaredCapability = {
    ...(declared?.server === undefined ? {} : { server: declared.server }),
    ...(declared?.ownRoutes === undefined ? {} : { ownRoutes: declared.ownRoutes }),
    ...(declared?.serverType === undefined ? {} : { serverType: declared.serverType }),
    ...(declared?.params === undefined ? {} : { params: declared.params }),
    ...(routes.length === 0 ? {} : { routes }),
  };
  return Object.keys(block).length === 0 ? null : block;
}

/** The extra body fields the connection sends on one route; `null` when it states none. */
export function routeExtrasOf(declared: DeclaredCapability | null, route: DeclaredRouteKey): Readonly<JsonObject> | null {
  return declaredRouteOf(declared, route)?.extras ?? null;
}

/** The stored block with one route's extra body fields replaced; `null` clears them. */
export function withRouteExtras(declared: DeclaredCapability | null, route: DeclaredRouteKey, extras: JsonObject | null): DeclaredCapability | null {
  return withRouteEntry(declared, route, ({ extras: _old, ...entry }) => (extras === null ? entry : { ...entry, extras }));
}

/** What the request-and-response editor shows for one route: the connection's headers and reply map, and the route's
 *  body pair. */
export type RouteTransportDoc = ConnectionTransportDoc & RouteBodyTransport;

/** The shaping the editor shows for one route; `null` when neither level states any. */
export function routeTransportOf(
  transport: ConnectionTransportDoc | null,
  declared: DeclaredCapability | null,
  route: DeclaredRouteKey,
): RouteTransportDoc | null {
  const body = declaredRouteOf(declared, route)?.transport;
  return body === undefined ? transport : { ...transport, ...body };
}

/** The two writes an edit of one route's shaping makes: the connection's `transport` keeps the headers and the reply map,
 *  and the route's entry takes the body pair. */
export function routeTransportPatch(
  declared: DeclaredCapability | null,
  route: DeclaredRouteKey,
  next: RouteTransportDoc | null,
): { readonly transport: ConnectionTransportDoc | null; readonly declared: DeclaredCapability | null } {
  const { includeBody, excludeBody, ...server } = next ?? {};
  const body: RouteBodyTransport = { ...(includeBody === undefined ? {} : { includeBody }), ...(excludeBody === undefined ? {} : { excludeBody }) };
  return {
    transport: Object.keys(server).length === 0 ? null : server,
    declared: withRouteEntry(declared, route, ({ transport: _old, ...entry }) => (Object.keys(body).length === 0 ? entry : { ...entry, transport: body })),
  };
}

/** What the editor shows for one route of a connection: the route (the one the connection resolved on until the user
 *  picks another), the routes it may pick, a handle that names it, and the route's view of each stored part. */
export interface RouteScope {
  readonly route: DeclaredRouteKey;
  readonly choices: readonly RouteChoice[];
  /** The stored entries for a route the row no longer offers. */
  readonly stale: readonly StaleRoute[];
  readonly handle: string;
  readonly declared: RouteDeclared | null;
  readonly extras: Readonly<JsonObject> | null;
  readonly transport: RouteTransportDoc | null;
}

export function routeScopeOf(
  connection: { readonly declared: DeclaredCapability | null; readonly transport: ConnectionTransportDoc | null },
  resolved: Pick<RouteKey, "wire" | "api" | "path">,
  picked: DeclaredRouteKey | undefined,
  provider: Pick<ProviderDef, "routes">,
): RouteScope {
  const resolvedKey = declaredKeyOfRoute(resolved);
  const route = picked ?? resolvedKey;
  const choices = routeChoicesOf(provider, resolvedKey, connection.declared);
  return {
    route,
    choices,
    stale: staleRouteEntriesOf(connection.declared, choices),
    handle: declaredRouteLabel(route),
    declared: routeDeclaredOf(connection.declared, route),
    extras: routeExtrasOf(connection.declared, route),
    transport: routeTransportOf(connection.transport, connection.declared, route),
  };
}
