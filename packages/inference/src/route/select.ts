// The route selector: compose one level up. An `auto` connection offers its routes in row order, and each chat turn is
// composed on them in that order, through the planner each route's own runner sends with. The first route whose plan
// keeps every axis at its demanded candidate carries the turn; only when no route manages that does the first route
// whose plan took a fallback carry it, with the fallback's warning. That is compose's own ordering one level up: a
// fallback is a demand given up, so a later route that gives up nothing beats it, and among routes that all give
// something up, row order decides.
//
// Nothing here names a model, a vendor or an api, and the user never chooses: a one-route row offers no routes, so its
// request is sent as it is. A pin names an api, and its connection offers only that api's routes, chosen among in the
// same order. A pin is never moved off its api: a pin that composes sends, fallback included, and the row's routes of
// other apis are composed only to say what `auto` would do: on a pin that took a fallback, the route that would give up
// nothing rides on the request and the turn names it in a warning; on a pin that cannot compose the turn, the
// `uncomposable` refusal carries, as data, whether `auto` would carry it. A pin on a row whose every route speaks its
// api has no other api to name, so it is chosen and refused as `auto` is. The Agent SDK arm carries a prompt rather
// than a history, so a turn never moves between it and a history route.

import type { ChatApi } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { planAnthropicTurn } from "../backends/anthropic-messages/chat.ts";
import { planGoogleTurn } from "../backends/google/chat.ts";
import { planChatCompletionsTurn } from "../backends/openai-compat/chat.ts";
import { planResponsesTurn } from "../backends/openai-compat/responses.ts";
import type { ChatRequest } from "../contract/chat.ts";
import type { ComposedTurn, ComposeRefusal } from "../contract/compose.ts";
import type { ProviderError } from "../contract/errors.ts";
import { assertNever } from "../contract/errors.ts";
import type { OfferedRoute, Resolved } from "../contract/resolved.ts";
import { onRoute } from "../contract/resolved.ts";
import { composeRefusalReason, uncomposableError } from "../plan/compose.ts";

/** One offered route's refusal of the turn. */
export interface RouteRefusal {
  readonly api: ChatApi;
  readonly refusal: ComposeRefusal;
}

export type RouteChoice<R> =
  | { readonly ok: true; readonly route: R; readonly composed: ComposedTurn<ChatApi> }
  | { readonly ok: false; readonly refusals: readonly RouteRefusal[] };

/** The first route, in the order given, whose plan gives nothing up; else the first whose plan took a fallback; else
 *  every route's refusal in that order. */
export function chooseRoute<R extends { readonly api: ChatApi }>(
  routes: readonly R[],
  compose: (route: R) => ComposedTurn<ChatApi> | ComposeRefusal,
): RouteChoice<R> {
  const refusals: RouteRefusal[] = [];
  let withFallback: RouteChoice<R> | undefined;
  for (const route of routes) {
    const composed = compose(route);
    if (!composed.ok) {
      refusals.push({ api: route.api, refusal: composed });
    } else if (composed.fallbacks.length === 0) {
      return { ok: true, route, composed };
    } else {
      withFallback ??= { ok: true, route, composed };
    }
  }
  return withFallback ?? { ok: false, refusals };
}

/** The refusal when no offered route carries the turn: each route by its api, with what collided there. */
export function routeRefusalError(refusals: readonly RouteRefusal[], connection: Pick<Resolved, "model" | "providerId">): ProviderError {
  const named = refusals.map(({ api, refusal }) => `${api}: ${composeRefusalReason(refusal)}`);
  return uncomposableError({
    message: `${connection.providerId} chat (${connection.model}): no route this connection offers can carry the turn — ${named.join(" | ")}`,
    model: connection.model,
    refusals: refusals.map(({ refusal }) => refusal),
    pinned: null,
    auto: null,
  });
}

// The refusal when no route of the pinned api can carry the turn: each of its routes' collision, and what `auto` would
// do instead.
function pinnedRefusalError(
  api: ChatApi,
  refusals: readonly RouteRefusal[],
  auto: ChatApi | null,
  connection: Pick<Resolved, "model" | "providerId">,
): ProviderError {
  const instead = auto === null ? "no other route this connection offers can carry it either" : `auto would send it on ${auto}`;
  const reasons = refusals.map(({ refusal }) => composeRefusalReason(refusal)).join(" | ");
  return uncomposableError({
    message: `${connection.providerId} chat (${connection.model}), pinned to ${api}: ${reasons} — ${instead}`,
    model: connection.model,
    refusals: refusals.map(({ refusal }) => refusal),
    pinned: api,
    auto,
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

// A pinned turn on its api's routes, chosen among in row order as `auto` chooses. A pin that composes sends, a fallback
// included; when it took a fallback, the first route of another api, in row order, that would carry the turn with
// nothing given up rides on the request as its offer. A pin that cannot compose is refused with its routes' collisions
// and the first unpinned route that would carry the turn.
function pinnedSelection(
  req: HistoryRequest,
  { own, others }: { readonly own: readonly HistoryRoute[]; readonly others: readonly HistoryRoute[] },
  intentOn: IntentOn | undefined,
): SelectedRequest {
  const sole: HistoryRoute = { ...req.connection, api: req.api };
  const choice = chooseRoute(own.length === 0 ? [sole] : own, (route) => composedOn(req, route, intentOn));
  if (!choice.ok) {
    const offer = chooseRoute(others, (route) => composedOn(req, route, intentOn));
    return { ok: false, error: pinnedRefusalError(req.api, choice.refusals, offer.ok ? offer.route.api : null, req.connection) };
  }
  const request = choice.route === sole ? req : { ...req, connection: onRoute(req.connection, choice.route), api: choice.route.api };
  if (choice.composed.fallbacks.length === 0) {
    return { ok: true, request };
  }
  const clean = others.find((route) => {
    if (route.api === req.api) {
      return false;
    }
    const composed = composedOn(req, route, intentOn);
    return composed.ok && composed.fallbacks.length === 0;
  });
  return { ok: true, request: clean === undefined ? request : { ...request, routeOffer: clean.api } };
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
  const candidates: readonly HistoryRoute[] = routes === undefined ? [] : routes.filter(isHistoryRoute).filter(reaches);
  if (unpinnedRoutes !== undefined) {
    return pinnedSelection(req, { own: candidates, others: unpinnedRoutes.filter(isHistoryRoute).filter(reaches) }, intentOn);
  }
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
