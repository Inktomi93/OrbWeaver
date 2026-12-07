// `Resolved<Task>` — what `runtime.resolve` returns and every task request carries: the connection row
// folded with its provider row, its secret, its folded features and its capability, in one object. The
// credential-free half is `ResolvedConnectionView` (`@orb/contracts/inference`); this adds the parts a
// backend needs and a client must never see. "The connection IS the pick" — there is nothing to heal.
//
// `generationOf` and `generationReadOf` are the turn path's generation reads: a miss is a `ProviderError` of kind
// `invalid`, so a runner's refusal reads like the turn's other errors. The projection of a capability and its facts
// into a `GenerationRead` is `requireGenerationRead` in `packages/contracts/src/inference/capability/reads.ts`, which a
// server read that already narrowed the kind calls directly; its miss is a plain `Error`.

import type { ResolvedSecret } from "@orb/contracts/credentials";
import type {
  ChatApi,
  ConnectionTransportDoc,
  DeclaredParam,
  Dialect,
  GenerationCapability,
  GenerationRead,
  OwnServerFeature,
  PromptCacheSettings,
  ProviderDef,
  ProviderId,
  ResolvedConnectionView,
  ResolvedRouteFeatures,
  RouteBodyTransport,
  Task,
  Wire,
} from "@orb/contracts/inference";
import { requireGenerationRead, windowForPreset } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { statedOnRoutes } from "@orb/contracts/preset";
import type { ModelId, UserId } from "@orb/kit/ids";
import type { JsonObject } from "@orb/kit/json";
import { ProviderError } from "./errors.ts";

/** Why the fold drops a stated own-server feature: the row is a metered service, or the route's runner writes no
 *  sampler body for the envelope to ride. */
const OWN_SERVER_REFUSAL_CAUSES = ["metered", "uncarried"] as const;
export type OwnServerRefusalCause = (typeof OWN_SERVER_REFUSAL_CAUSES)[number];

/** The own-server features one route refused, and the one cause. */
export interface OwnServerRefusal {
  readonly features: readonly OwnServerFeature[];
  readonly cause: OwnServerRefusalCause;
}

/** A custom endpoint's REQUEST/RESPONSE transforms on the resolved route: the connection's headers and its dot-path map
 *  that reshapes a non-OpenAI reply into one the shared stream reducer can read, beside the route entry's body pair, a
 *  set/strip applied AFTER `extras` as the endpoint's final word. Shown only on `auth: endpoint` rows. */
export type ConnectionTransport = {
  readonly [K in keyof (ConnectionTransportDoc & RouteBodyTransport)]: Readonly<(ConnectionTransportDoc & RouteBodyTransport)[K]>;
};

/** Dot-paths into a raw reply that override the OpenAI-compatible defaults (a numeric segment indexes an
 *  array); an unset path keeps the default. */
export type ResponseMap = Readonly<NonNullable<ConnectionTransportDoc["responseMap"]>>;

export interface Resolved<T extends Task = Task> extends ResolvedConnectionView {
  readonly task: T;
  /** The CONNECTION ROW's owner — the funding user (§8.4-3), never the box owner (no such principal exists in
   *  this package). It keys the per-user runtime dir and the credential AAD; the resolver refuses a row whose
   *  owner is not the funding principal. */
  readonly ownerId: UserId;
  /** The registered row's id, the one every refusal and log line names. The view a client sees reads it from `route`. */
  readonly providerId: ProviderId;
  readonly wire: Wire;
  /** The chat protocol the turn is addressed by; `null` for a non-chat kind (embedding/rerank rows have none). */
  readonly api: ChatApi | null;
  /** The whole row, for identity and row-level fields; the route a turn takes is `wire` + `api` + `dialect`. */
  readonly provider: ProviderDef;
  /** The transport package the selected route speaks; `openai-compatible` on every wire but `openai-compat`. */
  readonly dialect: Dialect;
  readonly credential: ResolvedSecret;
  /** The provider's fixed URL or the connection's own (`auth: endpoint`); `null` on an in-process wire. */
  readonly baseUrl: string | null;
  /** The route's folded features (`foldRouteFeatures`): every planner-read feature carries a value. */
  readonly features: ResolvedRouteFeatures;
  /** The extra BODY fields the connection states for this route. On the openai-compatible transport every key but a
   *  belt-owned one merges over the computed body (the user's body wins); the hosted wires read their allowlisted keys. */
  readonly extras: Readonly<JsonObject> | null;
  readonly transport: ConnectionTransport | null;
  /** The parameters the connection declares for its server, the same on every route. A turn sends each as a body field
   *  under its preset's value (`plan/server-params.ts`). Absent ⇒ none. */
  readonly serverParams?: readonly DeclaredParam[] | undefined;
  readonly allowBackground: boolean;
  /** The connection's prompt-cache settings, folded once at resolve: the row's own, or `SHIPPED_PROMPT_CACHE`
   *  when it stored none. Read only by a runner that places explicit cache markers (`backends/wire/cache-control.ts`). */
  readonly promptCache: PromptCacheSettings;
  /** The model key the model's FACTS come from (`packages/inference/src/identity/model-key.ts`): `model`, or the
   *  id an OpenRouter catalog row says it shares them with (a floating alias's target, a `:batch` variant's base),
   *  with its spelling folded. The capability fold read it, so every wire decision keyed on the vendor (routing, cache
   *  placement) reads it too, never the raw `model`. It never names what a request sends: `model` does. */
  readonly factsModel: ModelId;
  /** The own-server features the fold dropped from this route, and why, so each turn can say so. Absent ⇒ none. */
  readonly refusedOwnServerFeatures?: OwnServerRefusal | undefined;
  /** Behind a model proxy, the model's own server at the proxy's pass-through, where routes only that server serves
   *  (tokenize) go. A dial there starts a stopped model, so a read with no turn behind it asks the proxy first.
   *  Absent: `baseUrl` is the server. */
  readonly modelServerUrl?: string | undefined;
  /** Every route the connection offers this task, folded, in row order: the routes that serve the task and meet its
   *  requirement, and on a pinned api only the routes of that api. As resolved, the fields above describe the first; the
   *  selector (`route/select.ts`) sends each turn on the first route on the model's native api that carries it whole,
   *  else the first in row order that does, else the first that yields a plan. Absent:
   *  the connection offers one route, so there is nothing to choose. */
  readonly routes?: OfferedRoutes | undefined;
  /** On a PINNED api, the row's routes of other apis that serve the task and meet its requirement, folded, in row
   *  order. A turn is never sent on one: the pin is the user's override. A turn the pinned api's routes cannot compose
   *  is composed on them, so its refusal can say whether `auto` would carry it (`route/select.ts`). Absent on `auto`
   *  (see `routes`) and when the row offers no route of another api that carries the task. */
  readonly unpinnedRoutes?: UnpinnedRoutes | undefined;
}

/** What differs between the routes one connection offers: the route the turn is addressed by, every fact the fold read
 *  through it and the body the connection sends there. Everything else on {@link Resolved} is the row's, the same on
 *  every route. */
export type OfferedRoute = Pick<
  Resolved,
  | "wire"
  | "dialect"
  | "api"
  | "route"
  | "baseUrl"
  | "model"
  | "factsModel"
  | "features"
  | "capability"
  | "facts"
  | "requirement"
  | "promptCache"
  | "extras"
  | "transport"
>;

/** Two or more routes: one route is no choice, so the type cannot carry it. */
export type OfferedRoutes = readonly [OfferedRoute, OfferedRoute, ...OfferedRoute[]];

/** At least one route beside the pinned one: none is no offer, so the type cannot carry it. */
export type UnpinnedRoutes = readonly [OfferedRoute, ...OfferedRoute[]];

/** The connection addressed by one of its offered routes. */
export function onRoute<T extends Task>(connection: Resolved<T>, route: OfferedRoute): Resolved<T> {
  return { ...connection, ...route };
}

/** The connection on each route it offers, the addressed one first: every offered route in row order, or the one route
 *  it has. */
export function routesOf<T extends Task>(connection: Resolved<T>): readonly [Resolved<T>, ...Resolved<T>[]] {
  const { routes } = connection;
  if (routes === undefined) {
    return [connection];
  }
  const [first, ...rest] = routes;
  return [onRoute(connection, first), ...rest.map((route) => onRoute(connection, route))];
}

/** The params a turn on `connection` carries: `intent` minus every value no offered route's model takes (D68). The
 *  selector weighs the rest per route, and the route the turn is sent on drops what its model does not take, with a
 *  warning. */
export function statedOnConnection(intent: UserIntent, connection: Resolved): UserIntent {
  const [first, ...rest] = routesOf(connection);
  return statedOnRoutes(intent, [generationOf(first), ...rest.map((route) => generationOf(route))]);
}

/** The name a chat turn's errors and log lines give its connection: `<provider> chat (<model>)`, with `responses` in
 *  place of `chat` on the Responses route. */
export function chatLabelOf(connection: Pick<Resolved, "providerId" | "model">, noun: "chat" | "responses" = "chat"): string {
  return `${connection.providerId} ${noun} (${connection.model})`;
}

/** The GENERATION half of a chat-shaped resolve. The resolver only hands a chat/summarize/structured task a
 *  generation-kind row (`connectionTasks` refuses the others), so the miss is a program error, not a user one.
 *  A runner passes its {@link chatLabelOf} label so the refusal reads like the turn's other errors. */
export function generationOf(resolved: Pick<Resolved, "capability" | "connectionId">, label = `connection ${resolved.connectionId}`): GenerationCapability {
  if (resolved.capability.kind !== "generation") {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `${label}: the connection's model is a ${resolved.capability.kind} model, not a generation model`,
    });
  }
  return resolved.capability.generation;
}

/** The chat connection a turn sends: on a route whose window the request sets, carrying the preset's Max context as its
 *  window ({@link windowForPreset}), so the history fit and the request read one value. Every offered route is
 *  windowed too, because the selector may send the turn on any of them, and so is every unpinned route, which the
 *  selector composes the turn on to say whether `auto` would carry it. The same object elsewhere. */
export function withPresetWindow(connection: Resolved<"chat">, maxContextTokens: number | undefined): Resolved<"chat"> {
  generationOf(connection);
  const windowed = windowedRoute(connection, maxContextTokens);
  const { routes, unpinnedRoutes } = connection;
  const windowedRoutes = (): OfferedRoutes | undefined => {
    if (routes === undefined) {
      return undefined;
    }
    const [first, second, ...rest] = routes;
    return [windowedRoute(first, maxContextTokens), windowedRoute(second, maxContextTokens), ...rest.map((route) => windowedRoute(route, maxContextTokens))];
  };
  const windowedUnpinned = (): UnpinnedRoutes | undefined => {
    if (unpinnedRoutes === undefined) {
      return undefined;
    }
    const [first, ...rest] = unpinnedRoutes;
    return [windowedRoute(first, maxContextTokens), ...rest.map((route) => windowedRoute(route, maxContextTokens))];
  };
  return { ...windowed, routes: windowedRoutes(), unpinnedRoutes: windowedUnpinned() };
}

function windowedRoute<R extends OfferedRoute>(route: R, maxContextTokens: number | undefined): R {
  if (route.capability.kind !== "generation" || route.facts.kind !== "generation") {
    return route;
  }
  const read: GenerationRead = { generation: route.capability.generation, leaves: route.facts.leaves };
  const windowed = windowForPreset(read, maxContextTokens);
  return windowed === read
    ? route
    : { ...route, capability: { kind: "generation", generation: windowed.generation }, facts: { kind: "generation", leaves: windowed.leaves } };
}

/** The generation capability of a chat-shaped resolve beside its facts, as {@link generationOf} reads it. */
export function generationReadOf(resolved: Pick<Resolved, "capability" | "facts" | "connectionId">, label?: string): GenerationRead {
  generationOf(resolved, label);
  return requireGenerationRead(resolved);
}
