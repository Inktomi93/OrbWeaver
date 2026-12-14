import type { AdminRouteMatch, ProviderRoute } from "@orb/contracts/inference";
import { adminRouteMatchOf } from "@orb/contracts/inference";

/** Do two matches name one route? */
export function sameRouteMatch(a: AdminRouteMatch, b: AdminRouteMatch): boolean {
  return a.wire === b.wire && a.dialect === b.dialect && a.path === b.path && a.apis.length === b.apis.length && a.apis.every((api, at) => b.apis[at] === api);
}

/** Does this stored route answer the match? */
export function routeAnswers(route: ProviderRoute, match: AdminRouteMatch): boolean {
  return sameRouteMatch(adminRouteMatchOf(route), match);
}
