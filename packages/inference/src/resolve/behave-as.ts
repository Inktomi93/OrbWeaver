// The ONE answer to "which provider row's facts does this connection read": its registered row, or, for a row
// whose folded `features.detectServer` is on, the built-in local-server row its server identified as. Facts
// only: the connection's identity, its `Resolved.providerId` and the credential's AAD stay the registered row's.

import type { EndpointFeatures, OwnServerFeature, ProviderDef, ProviderRoute, ServerFeatures, UserConnection } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, endpointFeaturesSchema, foldFeatures, OWN_SERVER_FEATURES, primaryRoute } from "@orb/contracts/inference";
import { proxyUpstreamBase, proxyUpstreamUrl } from "../catalog/detect.ts";
import type { DetectedServer } from "../contract/runtime.ts";
import type { DetectCache } from "../contract/task-resolution.ts";

/** The built-in endpoint row a detected server names. */
function detectedRow(server: NonNullable<DetectedServer["server"]>): ProviderDef | undefined {
  return BUILTIN_PROVIDERS.find((row) => row.auth === "endpoint" && row.id === server);
}

/** The URL a detecting row probes, or `null` when the row does not detect: the knob is off, the connection
 *  declares its own reader (declared beats detected), or there is no server URL on the openai-compat wire. */
export function detectionUrl(provider: ProviderDef, connection: UserConnection): string | null {
  const declared = connection.declared?.features;
  const speaksOpenAiCompat = provider.routes.some((route) => route.wire === "openai-compat");
  if (!speaksOpenAiCompat || foldFeatures(provider.features, declared).detectServer !== true || declared?.modelInfoApi !== undefined) {
    return null;
  }
  return provider.baseUrl ?? connection.baseUrl;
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

/** The row whose features and model-info API this connection reads. A cold detect cache reads the registered
 *  row, and so does a model behind a proxy whose server is not known yet; the resolver warms the cache before its
 *  first provider-dependent step. */
export function behaveAs(ctx: DetectCache, provider: ProviderDef, connection: UserConnection): ProviderDef {
  const url = serverDetectUrl(ctx, provider, connection);
  const detected = url === null ? null : ctx.detectedServer(url).get()?.server;
  return (detected === null || detected === undefined ? undefined : detectedRow(detected)) ?? provider;
}

/** The detected row's route that answers a registered route: the one speaking one of its apis, else one on its
 *  wire, else its first (every detecting built-in row is a single-route local server). */
function matchingRoute(row: ProviderDef, route: ProviderRoute): ProviderRoute {
  return (
    row.routes.find((candidate) => route.apis.some((api) => candidate.apis.includes(api))) ??
    row.routes.find((candidate) => candidate.wire === route.wire) ??
    primaryRoute(row)
  );
}

/** The SERVER-level block as a row-wide reader sees it: `wire default ← registered row ← detected row ← declared`.
 *  A server-level leaf is one copy per server, so no route enters this fold. */
export function behavedServerFeatures(registered: ProviderDef, behaved: ProviderDef, connection: UserConnection): ServerFeatures {
  return foldFeatures(registered.features, behaved === registered ? undefined : behaved.features, connection.declared?.features);
}

/** `wire default ← registered row ← registered route ← detected row ← its route ← connection.declared`: a
 *  detecting row keeps its own knobs, takes the detected server's quirks, and the connection's own declaration
 *  still wins. A metered row never keeps an own-server feature ({@link OWN_SERVER_FEATURES}), whoever declared it;
 *  {@link ownServerFeaturesRefused} names the drop. */
export function behavedFeatures(registered: ProviderDef, route: ProviderRoute, behaved: ProviderDef, connection: UserConnection): EndpointFeatures {
  const detected = behaved === registered ? undefined : matchingRoute(behaved, route);
  const folded = foldFeatures(
    registered.features,
    route.features,
    behaved === registered ? undefined : behaved.features,
    detected?.features,
    connection.declared?.features,
  );
  if (!registered.metered) {
    return folded;
  }
  const refused: ReadonlySet<string> = new Set(OWN_SERVER_FEATURES);
  return endpointFeaturesSchema.parse(Object.fromEntries(Object.entries(folded).filter(([key]) => !refused.has(key))));
}

/** The own-server features a metered row's connection declared, which {@link behavedFeatures} dropped. */
export function ownServerFeaturesRefused(registered: ProviderDef, connection: UserConnection): readonly OwnServerFeature[] {
  const declared = connection.declared?.features;
  return registered.metered && declared !== undefined ? OWN_SERVER_FEATURES.filter((key) => declared[key] !== undefined) : [];
}
