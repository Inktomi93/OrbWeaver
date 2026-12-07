// The body fields a connection's declared parameters send: each declared parameter rides as one top-level field under
// its body key, with the preset's value (or the declared default), beneath the connection's own extras. The extras keep the
// last word, as every body the user writes does, so a field the user wrote by hand still wins.
//
// A value is read only through the connection's own declaration: a value the preset keeps for another server's parameter
// has no declaration here and is never sent.

import type { DeclaredParam, DeclaredParamValue, Task } from "@orb/contracts/inference";
import { declaredParamValueOf } from "@orb/contracts/inference";
import type { JsonObject } from "@orb/kit/json";
import type { ChatRequest } from "../contract/chat.ts";
import type { OfferedRoute, OfferedRoutes, Resolved, UnpinnedRoutes } from "../contract/resolved.ts";

/** The body fields `params` send under `values`, by body key. */
export function serverParamBodyOf(params: readonly DeclaredParam[], values: Readonly<Record<string, DeclaredParamValue>> | undefined): JsonObject {
  return Object.fromEntries(params.map((param) => [param.key, declaredParamValueOf(param, values?.[param.key])]));
}

function withBody<R extends OfferedRoute>(route: R, body: JsonObject): R {
  return { ...route, extras: { ...body, ...route.extras } };
}

/** `connection` carrying the declared parameters' fields in the extras of its addressed route and of every route it
 *  offers, so the route the selector picks sends them. The same object when it declares none. */
export function withServerParams<T extends Task>(connection: Resolved<T>, values: Readonly<Record<string, DeclaredParamValue>> | undefined): Resolved<T> {
  const { serverParams, routes, unpinnedRoutes } = connection;
  if (serverParams === undefined || serverParams.length === 0) {
    return connection;
  }
  const body = serverParamBodyOf(serverParams, values);
  const offered = (): OfferedRoutes | undefined => {
    if (routes === undefined) {
      return undefined;
    }
    const [first, second, ...rest] = routes;
    return [withBody(first, body), withBody(second, body), ...rest.map((route) => withBody(route, body))];
  };
  const unpinned = (): UnpinnedRoutes | undefined => {
    if (unpinnedRoutes === undefined) {
      return undefined;
    }
    const [first, ...rest] = unpinnedRoutes;
    return [withBody(first, body), ...rest.map((route) => withBody(route, body))];
  };
  return { ...withBody(connection, body), routes: offered(), unpinnedRoutes: unpinned() };
}

/** `req` with its connection carrying the declared parameters at the values `req.params` states. Applied before the route
 *  is chosen, so every route the selector may pick already carries them. */
export function withServerParamsOf<R extends ChatRequest>(req: R): R {
  return { ...req, connection: withServerParams(req.connection, req.params.serverParams) };
}
