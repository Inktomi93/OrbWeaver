// The route selector: compose one level up. An `auto` connection offers its routes in row order, and each chat turn is
// composed on them in that order, through the planner each route's own runner sends with, and the first route that
// yields a plan carries the turn. Route order is the top of the priority list, so a route that composes with a fallback
// still wins over a later one that composes clean: a turn moves only when an earlier route cannot carry it at all. The
// one exception is a fallback that gave an axis up outright (its chosen trait is `absent`, as when a route cannot carry
// the caller's tools): that is not a spelling traded for another, so a later route that keeps the axis beats it, and
// the turn goes without the axis only when no route keeps it.
//
// Nothing here names a model, a vendor or an api, and the user never chooses: a pinned connection and a one-route row
// offer no routes, so their request is sent as it is. A pin is never moved: a pin that composes sends, fallback
// included, and when its route cannot compose the turn, the row's other routes are composed only to say, as
// `routeOffer` data on the refusal, whether `auto` would carry it. The Agent SDK arm carries a prompt rather than a
// history, so a turn never moves between it and a history route.

import type { ChatApi } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { planAnthropicTurn } from "../backends/anthropic-messages/chat.ts";
import { planGoogleTurn } from "../backends/google/chat.ts";
import { planChatCompletionsTurn } from "../backends/openai-compat/chat.ts";
import { planResponsesTurn } from "../backends/openai-compat/responses.ts";
import type { ChatRequest } from "../contract/chat.ts";
import type { ComposedTurn, ComposeRefusal } from "../contract/compose.ts";
import type { PinnedRouteOffer } from "../contract/errors.ts";
import { assertNever, ProviderError, SCHEMA_REJECTED_DETAIL } from "../contract/errors.ts";
import type { OfferedRoute, Resolved, UnpinnedRoutes } from "../contract/resolved.ts";
import { onRoute } from "../contract/resolved.ts";
import { composeRefusalReason } from "../plan/compose.ts";

/** One offered route's refusal of the turn. */
export interface RouteRefusal {
  readonly api: ChatApi;
  readonly refusal: ComposeRefusal;
}

export type RouteChoice<R> =
  | { readonly ok: true; readonly route: R; readonly composed: ComposedTurn<ChatApi> }
  | { readonly ok: false; readonly refusals: readonly RouteRefusal[] };

/** The trait a fallback leaves an axis at when it gave the axis up outright. */
const AXIS_GIVEN_UP = "absent";

/** The first route, in the order given, whose plan gives no axis up outright; else the first that composes at all; else
 *  every route's refusal in that order. */
export function chooseRoute<R extends { readonly api: ChatApi }>(
  routes: readonly R[],
  compose: (route: R) => ComposedTurn<ChatApi> | ComposeRefusal,
): RouteChoice<R> {
  const refusals: RouteRefusal[] = [];
  let givingUp: RouteChoice<R> | undefined;
  for (const route of routes) {
    const composed = compose(route);
    if (!composed.ok) {
      refusals.push({ api: route.api, refusal: composed });
    } else if (composed.fallbacks.some((fallback) => fallback.chosen === AXIS_GIVEN_UP)) {
      givingUp ??= { ok: true, route, composed };
    } else {
      return { ok: true, route, composed };
    }
  }
  return givingUp ?? { ok: false, refusals };
}

/** The refusal when no offered route carries the turn: each route by its api, with what collided there. */
export function routeRefusalError(refusals: readonly RouteRefusal[], connection: Pick<Resolved, "model" | "providerId">): ProviderError {
  const named = refusals.map(({ api, refusal }) => `${api}: ${composeRefusalReason(refusal)}`);
  const violations = refusals.flatMap(({ refusal }) => refusal.violations);
  return new ProviderError({
    kind: "invalid",
    retryable: false,
    message: `${connection.providerId} chat (${connection.model}): no route this connection offers can carry the turn — ${named.join(" | ")}`,
    model: connection.model,
    ...(violations.length > 0 ? { detail: SCHEMA_REJECTED_DETAIL, violations } : {}),
  });
}

// The refusal when a pinned route cannot carry the turn: that route's collision, and what `auto` would do instead.
function pinnedRefusalError(refused: RouteRefusal, auto: ChatApi | null, connection: Pick<Resolved, "model" | "providerId">): ProviderError {
  const { api, refusal } = refused;
  const instead = auto === null ? "no other route this connection offers can carry it either" : `auto would send it on ${auto}`;
  const routeOffer: PinnedRouteOffer = { pinned: api, auto };
  return new ProviderError({
    kind: "invalid",
    retryable: false,
    message: `${connection.providerId} chat (${connection.model}), pinned to ${api}: ${composeRefusalReason(refusal)} — ${instead}`,
    model: connection.model,
    ...(refusal.violations.length > 0 ? { detail: SCHEMA_REJECTED_DETAIL, violations: refusal.violations } : {}),
    routeOffer,
  });
}

type HistoryApi = Exclude<ChatApi, "agent-sdk">;
type HistoryRequest = Extract<ChatRequest, { readonly history: unknown }>;
type HistoryRoute = OfferedRoute & { readonly api: HistoryApi };

function isHistoryRoute(route: OfferedRoute): route is HistoryRoute {
  return route.api !== null && route.api !== "agent-sdk";
}

/** The intent a turn carries on one route: a caller whose values depend on what the route's model takes states it here,
 *  so each route composes, and the chosen route sends, the intent its own model carries. */
export type IntentOn = (connection: Resolved) => UserIntent;

/** The connection and intent a request carries when it rides `route`. */
function onRouteOf(req: ChatRequest, route: OfferedRoute, intentOn: IntentOn | undefined): Pick<ChatRequest, "connection" | "params"> {
  const connection = onRoute(req.connection, route);
  return { connection, params: intentOn === undefined ? req.params : intentOn(connection) };
}

/** The turn composed on `route` by the planner that route's runner sends with. */
function composedOn(req: HistoryRequest, route: HistoryRoute, intentOn: IntentOn | undefined): ComposedTurn<ChatApi> | ComposeRefusal {
  const { connection, params } = onRouteOf(req, route, intentOn);
  switch (route.api) {
    case "chat-completions":
      return planChatCompletionsTurn({ ...req, connection, params, api: route.api }).composed;
    case "responses":
      return planResponsesTurn({ ...req, connection, params, api: route.api }).composed;
    case "anthropic-messages":
      return planAnthropicTurn({ ...req, connection, params, api: route.api }).composed;
    case "google-generative-ai":
      return planGoogleTurn({ ...req, connection, params, api: route.api }).composed;
    default:
      return assertNever(route.api, "composedOn");
  }
}

// The refusal when the pinned route cannot compose the turn, naming its collision and the first unpinned route, in row
// order, that would carry it. A pin that composes, a fallback included, sends.
function pinRefusal(
  req: HistoryRequest,
  unpinned: UnpinnedRoutes,
  reaches: (route: OfferedRoute) => boolean,
  intentOn: IntentOn | undefined,
): ProviderError | undefined {
  const own = composedOn(req, { ...req.connection, api: req.api }, intentOn);
  if (own.ok) {
    return;
  }
  const offer = chooseRoute(unpinned.filter(isHistoryRoute).filter(reaches), (route) => composedOn(req, route, intentOn));
  return pinnedRefusalError({ api: req.api, refusal: own }, offer.ok ? offer.route.api : null, req.connection);
}

/** The request addressed to the route the turn is sent on, or the refusal when the connection offers none that carries it. */
export type SelectedRequest = { readonly ok: true; readonly request: ChatRequest } | { readonly ok: false; readonly error: ProviderError };

/**
 * The request addressed to the first offered route that carries it, and the route's own intent. `reaches` narrows the
 * routes to the ones the caller can send on: a backend's own batch runner sends on its own wire only. The refusal names
 * every route's collision when no route carries the turn, and on a pin, the collision its route makes with `auto`'s
 * answer.
 */
export function selectChatRequest(req: ChatRequest, reaches: (route: OfferedRoute) => boolean = () => true, intentOn?: IntentOn): SelectedRequest {
  const selected = selectRoute(req, reaches, intentOn);
  return selected.ok && intentOn !== undefined ? { ok: true, request: { ...selected.request, params: intentOn(selected.request.connection) } } : selected;
}

function selectRoute(req: ChatRequest, reaches: (route: OfferedRoute) => boolean, intentOn: IntentOn | undefined): SelectedRequest {
  if (req.api === "agent-sdk") {
    return { ok: true, request: req };
  }
  const { routes, unpinnedRoutes } = req.connection;
  if (routes === undefined) {
    const error = unpinnedRoutes === undefined ? undefined : pinRefusal(req, unpinnedRoutes, reaches, intentOn);
    return error === undefined ? { ok: true, request: req } : { ok: false, error };
  }
  const candidates = routes.filter(isHistoryRoute).filter(reaches);
  if (candidates.length === 0) {
    return { ok: true, request: req };
  }
  const choice = chooseRoute(candidates, (route) => composedOn(req, route, intentOn));
  if (!choice.ok) {
    return { ok: false, error: routeRefusalError(choice.refusals, req.connection) };
  }
  return { ok: true, request: { ...req, connection: onRoute(req.connection, choice.route), api: choice.route.api } };
}

/** {@link selectChatRequest}, throwing the refusal. */
export function routedChatRequest(req: ChatRequest, reaches?: (route: OfferedRoute) => boolean, intentOn?: IntentOn): ChatRequest {
  const selected = selectChatRequest(req, reaches, intentOn);
  if (!selected.ok) {
    throw selected.error;
  }
  return selected.request;
}
