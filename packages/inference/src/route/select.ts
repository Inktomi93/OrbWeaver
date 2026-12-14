// The route selector: compose one level up. An `auto` connection offers its routes in row order, and each chat turn is
// composed on them in that order, through the planner each route's own runner sends with, from the turn's whole intent.
// A route whose plan carries all of it (`carriesWhole`: every axis at its demanded candidate and no stated value
// dropped) carries the turn: the one on the api the model's vendor serves it on (`generation.nativeApi`, a curated fact)
// when that route carries it whole, else the first in row order. Only when no route manages that does a route that
// composed carry it, with the warnings for what it gave up. That is compose's own ordering one level up: a fallback
// or a drop is a demand given up, so a later route that gives up nothing beats it. Among routes that all give something
// up, an identical set of given-up values and sent effort levels (`givenUpSignature`) is a tie, which the native api
// breaks as it does for whole routes, then row order; row order alone decides only when the routes give up different
// values. A system row a route folds into user text is not given up: the fold keeps it in place as a framed note, so it
// weighs nothing here. The caller states the intent over every offered route (`statedOnConnection`), never over one,
// so a value only a later route's model takes still reaches the selector.
// The preset readout asks the same question of a preset's own turn (`presetRouteOf`), so it previews the route a send
// would take.
//
// No branch here reads a model, a vendor or an api name, and the user never chooses: a one-route row offers no routes, so its
// request is sent as it is. A pin names an api, and its connection offers only that api's routes, chosen among in the
// same order. A pin is never moved off its api: a pin that composes sends, whatever it gives up, and the row's routes of
// other apis are composed only to say what `auto` would do: on a pin that gave something up (a fallback or a dropped
// stated value), the route that would give up nothing rides on the request and the turn names it in a warning; on a pin
// that cannot compose the turn, the `uncomposable` refusal carries, as data, whether `auto` would carry it. A pin on a
// row whose every route speaks its api has no other api to name, so it is chosen and refused as `auto` is. A session
// protocol's arm (`CHAT_API_TRANSCRIPT`) carries a prompt rather than a history, so a turn never moves between it and a
// history route.

import type { CachePolicyContext, ChatApi, TranscriptChatApi } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { planAnthropicTurn } from "#backends/anthropic-messages";
import { planGoogleTurn } from "#backends/google";
import { planChatCompletionsTurn, planResponsesTurn } from "#backends/openai-compat";
import { joinedText, ownText } from "#contract";
import type { ChatRequest, ChatRequestOnApi, ChatTurnTask, SessionWire, TranscriptChatRequest } from "../contract/chat.ts";
import { carriesHistory, holdsSession, holdsTranscript } from "../contract/chat.ts";
import type { ComposedTurn, ComposeRefusal } from "../contract/compose.ts";
import type { ProviderError } from "../contract/errors.ts";
import type { OfferedRoute, Resolved } from "../contract/resolved.ts";
import { chatLabelOf, onRoute, statedOnConnection } from "../contract/resolved.ts";
import { carriesWhole, composeRefusalReason, givenUpSignature, presetTurnOn, uncomposableError } from "../plan/compose.ts";

/** One offered route's refusal of the turn. */
export interface RouteRefusal {
  readonly api: ChatApi;
  readonly refusal: ComposeRefusal;
}

export type RouteChoice<R> =
  | { readonly ok: true; readonly route: R; readonly composed: ComposedTurn<ChatApi> }
  | { readonly ok: false; readonly refusals: readonly RouteRefusal[] };

type RankedRoute = Pick<OfferedRoute, "api" | "capability"> & { readonly api: ChatApi };

// Does this route speak the api its model's vendor serves it on (`generation.nativeApi`)?
function onNativeApi(route: RankedRoute): boolean {
  return route.capability.kind === "generation" && route.capability.generation.nativeApi === route.api;
}

interface GaveUp<R extends RankedRoute> {
  readonly route: R;
  readonly composed: ComposedTurn<ChatApi>;
}

// Among routes that all give something up: when they give up the identical set, none is better, so the route on the
// model's native api wins; otherwise, and when none is native, the first in row order.
function bestGaveUp<R extends RankedRoute>(candidates: readonly GaveUp<R>[]): RouteChoice<R> | undefined {
  const [first] = candidates;
  if (first === undefined) {
    return undefined;
  }
  const setOf = (candidate: GaveUp<R>): string => givenUpSignature(candidate.composed);
  const tied = candidates.every((candidate) => setOf(candidate) === setOf(first));
  const chosen = (tied ? candidates.find((candidate) => onNativeApi(candidate.route)) : undefined) ?? first;
  return { ok: true, route: chosen.route, composed: chosen.composed };
}

/** The first route, in the order given, whose plan gives nothing up, a route on its model's native api ahead of the
 *  rest; else, when every route that composed gave up the identical set, the native one, else the first that composed; else
 *  every route's refusal in that order. */
export function chooseRoute<R extends RankedRoute>(routes: readonly R[], compose: (route: R) => ComposedTurn<ChatApi> | ComposeRefusal): RouteChoice<R> {
  const refusals: RouteRefusal[] = [];
  let whole: RouteChoice<R> | undefined;
  const gaveUp: GaveUp<R>[] = [];
  for (const route of routes) {
    const native = onNativeApi(route);
    // Once a route carries the turn whole, only a native route can still win it, so no other route is composed.
    if (whole !== undefined && !native) {
      continue;
    }
    const composed = compose(route);
    if (!composed.ok) {
      refusals.push({ api: route.api, refusal: composed });
    } else if (carriesWhole(composed)) {
      if (native) {
        return { ok: true, route, composed };
      }
      whole = { ok: true, route, composed };
    } else {
      gaveUp.push({ route, composed });
    }
  }
  return whole ?? bestGaveUp(gaveUp) ?? { ok: false, refusals };
}

/** The refusal when no offered route carries the turn: each route by its api, with what collided there. */
export function routeRefusalError(refusals: readonly RouteRefusal[], connection: Pick<Resolved, "model" | "providerId">): ProviderError {
  const named = refusals.map(({ api, refusal }) => ownText`${api}: ${composeRefusalReason(refusal)}`);
  return uncomposableError({
    message: ownText`${chatLabelOf(connection)}: no route this connection offers can carry the turn — ${joinedText(named, " | ")}`,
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
  const instead = auto === null ? ownText`no other route this connection offers can carry it either` : ownText`auto would send it on ${auto}`;
  const reasons = joinedText(
    refusals.map(({ refusal }) => composeRefusalReason(refusal)),
    " | ",
  );
  return uncomposableError({
    message: ownText`${chatLabelOf(connection)}, pinned to ${api}: ${reasons} — ${instead}`,
    model: connection.model,
    refusals: refusals.map(({ refusal }) => refusal),
    pinned: api,
    auto,
  });
}

// An offered route whose request carries the whole transcript.
type HistoryRoute = Exclude<OfferedRoute<ChatTurnTask>, { readonly wire: SessionWire }>;

type Composed = ComposedTurn<ChatApi> | ComposeRefusal;

// The planner each transcript protocol's runner sends with, each taking only its own protocol's turn.
const PLANNERS: { readonly [A in TranscriptChatApi]: (req: ChatRequestOnApi<A>) => Composed } = {
  "chat-completions": (req) => planChatCompletionsTurn(req).composed,
  responses: (req) => planResponsesTurn(req).composed,
  "anthropic-messages": (req) => planAnthropicTurn(req).composed,
  "google-generative-ai": (req) => planGoogleTurn(req).composed,
};

function plannedOn<A extends TranscriptChatApi>(req: ChatRequestOnApi<A>): Composed {
  const api: A = req.connection.api;
  return PLANNERS[api](req);
}

/** The turn a transcript request composes to on the connection it is addressed to, by the planner that connection's
 *  runner sends with: what the wire would carry, with every conflict row applied. */
export function composedTurnOf(req: TranscriptChatRequest): ComposedTurn<ChatApi> | ComposeRefusal {
  return plannedOn(req);
}

// The turn composed on `route` by the planner that route's runner sends with.
function composedOn(req: TranscriptChatRequest, route: HistoryRoute): Composed {
  return plannedOn({ ...req, connection: onRoute(req.connection, route) });
}

// A pinned turn on its api's routes, chosen among as `auto` chooses. A pin that composes sends, whatever it gives up;
// when it gave something up, the route of another api that `auto` would choose to carry the turn with nothing given up
// rides on the request as its offer. A pin that cannot compose is refused with its routes' collisions and the unpinned
// route `auto` would send the turn on.
function pinnedSelection(
  req: TranscriptChatRequest,
  { own, others }: { readonly own: readonly HistoryRoute[]; readonly others: readonly HistoryRoute[] },
): SelectedRequest {
  const sole: HistoryRoute = req.connection;
  const choice = chooseRoute(own.length === 0 ? [sole] : own, (route) => composedOn(req, route));
  if (!choice.ok) {
    return { ok: false, error: pinnedRefusalError(req.connection.api, choice.refusals, autoComposing(req, others), req.connection) };
  }
  const request: TranscriptChatRequest = choice.route === sole ? req : { ...req, connection: onRoute(req.connection, choice.route) };
  if (carriesWhole(choice.composed)) {
    return { ok: true, request };
  }
  const offer = chooseRoute(
    others.filter((route) => route.api !== req.connection.api),
    (route) => composedOn(req, route),
  );
  return { ok: true, request: offer.ok && carriesWhole(offer.composed) ? { ...request, routeOffer: offer.route.api } : request };
}

// The api of the route `auto` would send the turn on among `others`, or `null` when none of them composes it.
function autoComposing(req: TranscriptChatRequest, others: readonly HistoryRoute[]): ChatApi | null {
  const offer = chooseRoute(others, (route) => composedOn(req, route));
  return offer.ok ? offer.route.api : null;
}

/** The api `auto` would send a pinned request on, among the row's routes of other apis, when one of them carries it whole;
 *  `null` on an unpinned request, or when every such route gives something up, as a route that withdraws the request's
 *  tools does. The pin is never moved: a caller only names the route. */
export function autoRouteOf(req: ChatRequest, reaches: (route: OfferedRoute) => boolean = () => true): ChatApi | null {
  const { unpinnedRoutes } = req.connection;
  if (!carriesHistory(req) || unpinnedRoutes === undefined) {
    return null;
  }
  const others = unpinnedRoutes.filter(holdsTranscript).filter(reaches);
  const offer = chooseRoute(
    others.filter((route) => route.api !== req.connection.api),
    (route) => composedOn(req, route),
  );
  return offer.ok && carriesWhole(offer.composed) ? offer.route.api : null;
}

/** The request addressed to the route the turn is sent on, or the refusal when the connection offers none that carries it. */
export type SelectedRequest = { readonly ok: true; readonly request: ChatRequest } | { readonly ok: false; readonly error: ProviderError };

/**
 * The request addressed to the first offered route that carries it. `reaches` narrows the
 * routes to the ones the caller can send on: a backend's own batch runner sends on its own wire only. The refusal names
 * every route's collision when no route carries the turn, and on a pin, the collision its route makes with `auto`'s
 * answer.
 */
export function selectChatRequest(req: ChatRequest, reaches: (route: OfferedRoute) => boolean = () => true): SelectedRequest {
  if (!carriesHistory(req)) {
    return { ok: true, request: req };
  }
  const { routes, unpinnedRoutes } = req.connection;
  const candidates: readonly HistoryRoute[] = routes === undefined ? [] : routes.filter(holdsTranscript).filter(reaches);
  if (unpinnedRoutes !== undefined) {
    return pinnedSelection(req, { own: candidates, others: unpinnedRoutes.filter(holdsTranscript).filter(reaches) });
  }
  if (candidates.length === 0) {
    return { ok: true, request: req };
  }
  const choice = chooseRoute(candidates, (route) => composedOn(req, route));
  if (!choice.ok) {
    return { ok: false, error: routeRefusalError(choice.refusals, req.connection) };
  }
  return { ok: true, request: { ...req, connection: onRoute(req.connection, choice.route) } };
}

/** {@link selectChatRequest}, throwing the refusal. */
export function routedChatRequest(req: ChatRequest, reaches?: (route: OfferedRoute) => boolean): ChatRequest {
  const selected = selectChatRequest(req, reaches);
  if (!selected.ok) {
    throw selected.error;
  }
  return selected.request;
}

/** The route a send on `connection` would take for a preset's `params`: its own turn, stated over every offered route,
 *  chosen among the history routes as {@link selectChatRequest} chooses. A connection with one route, or addressed by
 *  the Agent SDK, previews the route it is addressed by, as its turn is sent; so does a preset no route composes, whose
 *  send is refused. */
export function presetRouteOf(connection: Resolved, params: UserIntent, cacheContext: CachePolicyContext): Resolved {
  const { routes } = connection;
  // A session protocol's turn never moves to a history route, so its connection stands as resolved.
  if (routes === undefined || holdsSession(connection)) {
    return connection;
  }
  const intent = statedOnConnection(params, connection);
  const choice = chooseRoute(routes.filter(holdsTranscript), (route) => presetTurnOn(route.api, onRoute(connection, route), intent, cacheContext));
  return choice.ok ? onRoute(connection, choice.route) : connection;
}
