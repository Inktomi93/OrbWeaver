import type { DeclaredRouteKey } from "@orb/contracts/inference";

/** A declared route as prose: its api (or its wire where it names no chat api) and its path. Never parsed back. */
export function describeDeclaredRoute(route: DeclaredRouteKey): string {
  return [route.api ?? route.wire, ...(route.path === null ? [] : [route.path])].join(" ");
}
