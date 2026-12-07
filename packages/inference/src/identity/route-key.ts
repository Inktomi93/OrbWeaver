// The route key compared in one place: a capability cell's `match` names route members; the cell applies to a route
// only when every member it names equals the route's, and a member it does not name matches any route. The key is
// built by `routeKeyOf` in `@orb/contracts/inference`.

import type { RouteKey } from "@orb/contracts/inference";
import { providerOriginOf } from "@orb/contracts/inference";
import type { RouteMatch, RouteScope } from "#src/contract/identity.ts";

type Holds = (match: RouteMatch, route: RouteKey | RouteScope) => boolean;

// One comparison per route member: a member added to `RouteKey` fails `tsc` here until the match compares it.
const MEMBER_HOLDS: { readonly [Member in keyof RouteKey]: Holds } = {
  provider: (match, route) => match.provider === undefined || match.provider === route.provider,
  wire: (match, route) => match.wire === undefined || match.wire === route.wire,
  api: (match, route) => match.api === undefined || match.api === route.api,
  path: (match, route) => match.path === undefined || match.path === route.path,
  nativeChat: (match, route) => match.nativeChat === undefined || match.nativeChat === route.nativeChat,
  samplerEnvelope: (match, route) => match.samplerEnvelope === undefined || match.samplerEnvelope === route.samplerEnvelope,
};

/** Whether a cell's route members all hold on `route`. */
export function routeMatches(match: RouteMatch, route: RouteKey | RouteScope): boolean {
  return Object.values(MEMBER_HOLDS).every((holds) => holds(match, route)) && (match.origin === undefined || match.origin === providerOriginOf(route.provider));
}
