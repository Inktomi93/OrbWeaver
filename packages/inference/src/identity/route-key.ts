// The route key: what one endpoint does, built in one place and compared in one place. A capability cell's `match`
// names route members; the cell applies to a route only when every member it names equals the route's, and a member
// it does not name matches any route.

import type { ChatApi, EndpointFeatures, ProviderId, RouteKey, Wire } from "@orb/contracts/inference";
import { providerOriginOf } from "@orb/contracts/inference";
import type { RouteMatch, RouteScope } from "#src/contract/identity.ts";

/** The key of the route a resolve selected: the provider row, the wire and api it speaks, and the two folded
 *  features that change what the endpoint accepts. */
export function routeKeyOf(route: {
  readonly provider: ProviderId;
  readonly wire: Wire;
  readonly api: ChatApi | null;
  readonly features: Pick<EndpointFeatures, "nativeChat" | "samplerEnvelope">;
}): RouteKey {
  return {
    provider: route.provider,
    wire: route.wire,
    api: route.api,
    nativeChat: route.features.nativeChat ?? null,
    samplerEnvelope: route.features.samplerEnvelope ?? null,
  };
}

/** Whether a cell's route members all hold on `route`. */
export function routeMatches(match: RouteMatch, route: RouteKey | RouteScope): boolean {
  return (
    (match.provider === undefined || match.provider === route.provider) &&
    (match.wire === undefined || match.wire === route.wire) &&
    (match.api === undefined || match.api === route.api) &&
    (match.nativeChat === undefined || match.nativeChat === route.nativeChat) &&
    (match.samplerEnvelope === undefined || match.samplerEnvelope === route.samplerEnvelope) &&
    (match.origin === undefined || match.origin === providerOriginOf(route.provider))
  );
}
