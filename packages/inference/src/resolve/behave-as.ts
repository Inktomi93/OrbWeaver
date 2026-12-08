// The ONE answer to "which provider row's facts does this connection read": its registered row, or, for a row
// whose folded `features.detectServer` is on, the built-in local-server row its server identified as. Facts
// only: the connection's identity, its `Resolved.providerId` and the credential's AAD stay the registered row's.

import type {
  ApiFeatures,
  BehavedAs,
  ChatApi,
  EndpointFeatures,
  OwnServerFeature,
  ProviderDef,
  ProviderRoute,
  ResolvedRouteFeatures,
  ServerFeatures,
  UserConnection,
} from "@orb/contracts/inference";
import {
  carriesOwnServerFeature,
  catalogReaderOf,
  endpointFeaturesSchema,
  foldFeatures,
  foldRouteFeatures,
  OWN_SERVER_FEATURES,
  primaryRoute,
  serverFeaturesOf,
  serverTypeRowOf,
  withOwnRoutes,
} from "@orb/contracts/inference";
import { proxyUpstreamBase, proxyUpstreamUrl } from "../catalog/detect.ts";
import type { ProviderRegistry } from "../contract/registry.ts";
import type { OwnServerRefusal, Resolved } from "../contract/resolved.ts";
import type { DetectCache } from "../contract/task-resolution.ts";
import { READER_FACTS } from "./reader-facts.ts";

/** The URL a detecting row probes, or `null` when the row does not detect: the knob is off, the connection
 *  declares its own reader (declared beats detected), or the server publishes no OpenAI-shaped model list. */
export function detectionUrl(provider: ProviderDef, connection: UserConnection): string | null {
  return rowDetectsServer(provider, connection.declared?.server) ? (provider.baseUrl ?? connection.baseUrl) : null;
}

/** Whether a row that states `declared` as its server block detects the server behind its URL: its reader publishes an
 *  OpenAI-shaped list, the folded knob is on, and the block names no reader of its own. A draft that has no connection yet
 *  asks with no block. */
export function rowDetectsServer(provider: ProviderDef, declared?: ServerFeatures): boolean {
  return (
    READER_FACTS[catalogReaderOf(provider)].detects && foldFeatures(provider.features, declared).detectServer === true && declared?.modelInfoApi === undefined
  );
}

/** The URL whose detect answer names this connection's server: its own, or behind a proxy the proxy's root for the
 *  connection's model. `null` when the row does not detect. */
export function serverDetectUrl(ctx: DetectCache, provider: ProviderDef, connection: UserConnection): string | null {
  const baseUrl = detectionUrl(provider, connection);
  if (baseUrl === null) {
    return null;
  }
  return ctx.detectedServer(baseUrl).get()?.proxy === undefined ? baseUrl : proxyUpstreamUrl(baseUrl, connection.model);
}

/** Load this row's detect answers from their snapshots, the proxy's and then its model's, without dialling: a read
 *  that must agree with what a warm would read, or a row whose cached answers are about to be dropped after a restart,
 *  sees them before anything has warmed. */
export async function hydrateDetect(ctx: DetectCache, provider: ProviderDef, connection: UserConnection): Promise<void> {
  const detectUrl = detectionUrl(provider, connection);
  if (detectUrl === null) {
    return;
  }
  await ctx.detectedServer(detectUrl).hydrate();
  const serverUrl = serverDetectUrl(ctx, provider, connection);
  if (serverUrl !== null && serverUrl !== detectUrl) {
    await ctx.detectedServer(serverUrl).hydrate();
  }
}

/** Behind a proxy whose model's server is identified, that server's base URL at the proxy's pass-through, where its list
 *  and the routes only it serves are reached; `undefined` when the connection's URL is the server. `provider` is the
 *  registered row or the row it behaves as. The detect answer is read only for a connection that detects: a sibling on
 *  the same URL that detects holds the URL's answer, and a connection that opted out never reads it. */
export function modelServerUrl(ctx: DetectCache, provider: ProviderDef, connection: UserConnection): string | undefined {
  const baseUrl = detectionUrl(provider, connection);
  if (baseUrl === null || ctx.detectedServer(baseUrl).get()?.proxy === undefined) {
    return;
  }
  const upstream = proxyUpstreamUrl(baseUrl, connection.model);
  const server = ctx.detectedServer(upstream).get()?.server;
  return server === null || server === undefined ? undefined : proxyUpstreamBase(upstream);
}

/** The URL a connection's model list is read from: its own, or {@link modelServerUrl}, so the list states what the
 *  server runs (its window) rather than what the proxy relabels. */
export function catalogUrl(ctx: DetectCache, provider: ProviderDef, connection: UserConnection): string | null {
  return modelServerUrl(ctx, provider, connection) ?? provider.baseUrl ?? connection.baseUrl;
}

/** The registered row as this connection's resolve reads it: the row its owner sees, with the routes the connection
 *  states its own server answers ({@link withOwnRoutes}). Identity stays the row's. `undefined` when the owner's
 *  registry holds no such row. */
export function connectionRow(registry: Pick<ProviderRegistry, "get">, connection: UserConnection): ProviderDef | undefined {
  const provider = registry.get(connection.providerId, connection.ownerId);
  return provider === undefined ? undefined : withOwnRoutes(provider, connection.declared);
}

/** The row whose features and model-info API this connection reads: the server the user picked, else the one detected.
 *  A cold detect cache reads the registered row, and so does a model behind a proxy whose server is not known yet; the
 *  resolver warms the cache before its first provider-dependent step. A picked or detected row lends features only; a
 *  pick lends its routes when the connection is written (`borrowedRoutes`), and keeps the model list the connection's
 *  own routes publish. */
export function behaveAs(ctx: DetectCache, provider: ProviderDef, connection: UserConnection): ProviderDef {
  return behavedRow(ctx, provider, connection).row;
}

/** The row {@link behaveAs} reads and who chose it; `source` is `null` when the connection reads its registered row. */
export function behavedRow(
  ctx: DetectCache,
  provider: ProviderDef,
  connection: UserConnection,
): { readonly row: ProviderDef; readonly source: BehavedAs["source"] | null } {
  const picked = connection.declared?.serverType;
  if (picked !== undefined) {
    const row = picked === provider.id ? provider : serverTypeRowOf(picked);
    if (row === undefined || row === provider) {
      return { row: provider, source: null };
    }
    // The picked row keeps its routes, whose features the fold borrows by api; the list and diagnostics stay the ones the
    // connection's own routes speak.
    return { row: { ...withOwnRoutes(row, connection.declared), routes: row.routes }, source: "picked" };
  }
  const url = serverDetectUrl(ctx, provider, connection);
  const detected = url === null ? null : ctx.detectedServer(url).get()?.server;
  const row = detected === null || detected === undefined ? undefined : serverTypeRowOf(detected);
  return row === undefined || row === provider ? { row: provider, source: null } : { row, source: "detected" };
}

/** The detected row's route that answers a registered route: the first speaking one of its apis, else the detected
 *  row's leading route, whose server facts still hold for a protocol it does not list. */
function matchingRoute(row: ProviderDef, route: ProviderRoute): ProviderRoute {
  return row.routes.find((candidate) => route.apis.some((api) => candidate.apis.includes(api))) ?? primaryRoute(row);
}

/** The SERVER-level block as a row-wide reader sees it: `registered row ← detected row ← declared`. A server-level leaf
 *  is one copy per server, so no route enters this fold, and no protocol default exists at this level. */
export function behavedServerFeatures(registered: ProviderDef, behaved: ProviderDef, connection: UserConnection): ServerFeatures {
  return serverFeaturesOf(registered, behaved === registered ? undefined : behaved.features, connection.declared?.server);
}

/** The fold protocol default ← registered row ← registered route ← detected row ← its route ← the connection's server
 *  block ← its entry for this route, for the route answering `api`: a detecting row keeps its own knobs, takes the detected
 *  server's quirks, and the connection's own declaration still wins. Two own-server drops are named in `refused`, never
 *  made in silence: a metered row keeps no own-server feature ({@link OWN_SERVER_FEATURES}) whoever declared it, and a
 *  route keeps none it cannot carry ({@link carriesOwnServerFeature}). */
export function behavedFeatures(
  registered: ProviderDef,
  { route, api }: { readonly route: ProviderRoute; readonly api: ChatApi | null },
  behaved: ProviderDef,
  { connection, declaredRoute }: { readonly connection: UserConnection; readonly declaredRoute: ApiFeatures | undefined },
): { readonly features: ResolvedRouteFeatures; readonly refused: OwnServerRefusal | undefined } {
  const detected = behaved === registered ? undefined : matchingRoute(behaved, route);
  const layers = [
    registered.features,
    route.features,
    behaved === registered ? undefined : behaved.features,
    detected?.features,
    connection.declared?.server,
    declaredRoute,
  ];
  const folded = foldFeatures(...layers);
  const refused = ownServerRefusalOf(registered, api, { folded, declaredRoute });
  if (refused === undefined) {
    return { features: foldRouteFeatures(api, folded), refused };
  }
  // A metered row drops every own-server key, stated or not, so a declaration on another route cannot leak through.
  const dropped: ReadonlySet<string> = new Set(refused.cause === "metered" ? OWN_SERVER_FEATURES : refused.features);
  const kept = endpointFeaturesSchema.parse(Object.fromEntries(Object.entries(folded).filter(([key]) => !dropped.has(key))));
  return { features: foldRouteFeatures(api, kept), refused };
}

/** The own-server features this route drops and why: on a metered row, what the connection declared for the route
 *  (possibly nothing, while every own-server key is still dropped); on an own server, each stated feature the route
 *  cannot carry ({@link carriesOwnServerFeature}). `undefined` when an own server keeps everything it states. */
function ownServerRefusalOf(
  registered: ProviderDef,
  api: ChatApi | null,
  { folded, declaredRoute }: { readonly folded: EndpointFeatures; readonly declaredRoute: ApiFeatures | undefined },
): OwnServerRefusal | undefined {
  if (registered.metered) {
    const declared = declaredRoute === undefined ? [] : OWN_SERVER_FEATURES.filter((key) => declaredRoute[key] !== undefined);
    return { features: declared, cause: "metered" };
  }
  const route = { api, features: foldRouteFeatures(api, folded) };
  const uncarried = OWN_SERVER_FEATURES.filter((feature) => STATES_OWN_SERVER_FEATURE[feature](folded) && !carriesOwnServerFeature(feature, route));
  return uncarried.length === 0 ? undefined : { features: uncarried, cause: "uncarried" };
}

/** Whether the connection turned each own-server feature on: an envelope is named, the antislop switch is on. */
const STATES_OWN_SERVER_FEATURE: Readonly<Record<OwnServerFeature, (features: EndpointFeatures) => boolean>> = {
  samplerEnvelope: (features) => features.samplerEnvelope !== undefined,
  antislop: (features) => features.antislop === true,
};

/** The own-server features a connection can use, for the editor to offer: none on a metered row (they would be dropped,
 *  {@link behavedFeatures}), and on an own server each feature some route the connection offers can carry, by the same
 *  rule the fold refuses it by ({@link carriesOwnServerFeature}). */
export function ownServerFeaturesOffered(
  resolved: Pick<Resolved, "api"> & {
    readonly provider: ProviderDef;
    readonly features: Pick<ResolvedRouteFeatures, "samplerCarriage">;
    readonly routes?: readonly (Pick<Resolved, "api"> & { readonly features: Pick<ResolvedRouteFeatures, "samplerCarriage"> })[] | undefined;
  },
): readonly OwnServerFeature[] {
  if (resolved.provider.metered) {
    return [];
  }
  const routes = resolved.routes ?? [resolved];
  return OWN_SERVER_FEATURES.filter((feature) => routes.some((route) => carriesOwnServerFeature(feature, route)));
}
