// The route selector: compose one level up. An `auto` connection offers its routes in row order, and each chat turn is
// composed on them in that order, through the planner each route's own runner sends with; the first route that yields
// a plan carries the turn. Route order is the top of the priority list, so a route that composes with a fallback still
// wins over a later one that composes clean: a turn moves only when an earlier route cannot carry it at all.
//
// Nothing here names a model, a vendor or an api, and the user never chooses: a pinned connection and a one-route row
// offer no routes, so their request is sent as it is. A pin is never moved: when its route cannot compose the turn, the
// row's other routes are composed only to say, as `routeOffer` data on the refusal, whether `auto` would carry it. The
// Agent SDK arm carries a prompt rather than a history, so a turn never moves between it and a history route.

import type { ChatApi } from "@orb/contracts/inference";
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

/** The first route, in the order given, on which `compose` yields a plan, or every route's refusal in that order. */
export function chooseRoute<R extends { readonly api: ChatApi }>(
  routes: readonly R[],
  compose: (route: R) => ComposedTurn<ChatApi> | ComposeRefusal,
): RouteChoice<R> {
  const refusals: RouteRefusal[] = [];
  for (const route of routes) {
    const composed = compose(route);
    if (composed.ok) {
      return { ok: true, route, composed };
    }
    refusals.push({ api: route.api, refusal: composed });
  }
  return { ok: false, refusals };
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

/** The turn composed on `route` by the planner that route's runner sends with. */
function composedOn(req: HistoryRequest, route: HistoryRoute): ComposedTurn<ChatApi> | ComposeRefusal {
  const connection = onRoute(req.connection, route);
  switch (route.api) {
    case "chat-completions":
      return planChatCompletionsTurn({ ...req, connection, api: route.api }).composed;
    case "responses":
      return planResponsesTurn({ ...req, connection, api: route.api }).composed;
    case "anthropic-messages":
      return planAnthropicTurn({ ...req, connection, api: route.api }).composed;
    case "google-generative-ai":
      return planGoogleTurn({ ...req, connection, api: route.api }).composed;
    default:
      return assertNever(route.api, "composedOn");
  }
}

// Throws when the pinned route cannot compose the turn, naming its collision and the first unpinned route, in row
// order, that would carry it.
function checkPin(req: HistoryRequest, unpinned: UnpinnedRoutes, reaches: (route: OfferedRoute) => boolean): void {
  const own = composedOn(req, { ...req.connection, api: req.api });
  if (own.ok) {
    return;
  }
  const offer = chooseRoute(unpinned.filter(isHistoryRoute).filter(reaches), (route) => composedOn(req, route));
  throw pinnedRefusalError({ api: req.api, refusal: own }, offer.ok ? offer.route.api : null, req.connection);
}

/**
 * The request addressed to the first offered route that carries it. `reaches` narrows the routes to the ones the
 * caller can send on: a backend's own batch runner sends on its own wire only. Throws the refusal that names every
 * route's collision when no route carries the turn, and on a pin, the refusal its route makes with `auto`'s answer.
 */
export function routedChatRequest(req: ChatRequest, reaches: (route: OfferedRoute) => boolean = () => true): ChatRequest {
  if (req.api === "agent-sdk") {
    return req;
  }
  const { routes, unpinnedRoutes } = req.connection;
  if (routes === undefined) {
    if (unpinnedRoutes !== undefined) {
      checkPin(req, unpinnedRoutes, reaches);
    }
    return req;
  }
  const candidates = routes.filter(isHistoryRoute).filter(reaches);
  if (candidates.length === 0) {
    return req;
  }
  const choice = chooseRoute(candidates, (route) => composedOn(req, route));
  if (!choice.ok) {
    throw routeRefusalError(choice.refusals, req.connection);
  }
  return { ...req, api: choice.route.api, connection: onRoute(req.connection, choice.route) };
}
