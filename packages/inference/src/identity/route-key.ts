// The route key compared in one place: a capability cell's `match` names route members; the cell applies to a route
// only when every member it names equals the route's, and a member it does not name matches any route. The key is
// built by `routeKeyOf` in `@orb/contracts/inference`.

import type { RouteKey } from "@orb/contracts/inference";
import { providerOriginOf } from "@orb/contracts/inference";
import type { RouteMatch, RouteScope } from "#src/contract/identity.ts";

/** Whether a cell's route members all hold on `route`. */
export function routeMatches(match: RouteMatch, route: RouteKey | RouteScope): boolean {
  return (
    (match.provider === undefined || match.provider === route.provider) &&
    (match.wire === undefined || match.wire === route.wire) &&
    (match.api === undefined || match.api === route.api) &&
    (match.path === undefined || match.path === route.path) &&
    (match.nativeChat === undefined || match.nativeChat === route.nativeChat) &&
    (match.samplerEnvelope === undefined || match.samplerEnvelope === route.samplerEnvelope) &&
    (match.origin === undefined || match.origin === providerOriginOf(route.provider))
  );
}
