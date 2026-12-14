// `Resolved<Task>` — what `runtime.resolve` returns and every task request carries: the connection row
// folded with its provider row, its secret, its folded features and its capability, in one object. The
// credential-free half is `ResolvedConnectionView` (`@orb/contracts/inference`); this adds the parts a
// backend needs and a client must never see.
//
// `generationOf` and `generationReadOf` are the turn path's generation reads: a miss is a `ProviderError` of kind
// `invalid`, so a runner's refusal reads like the turn's other errors. The projection of a capability and its facts
// into a `GenerationRead` is `requireGenerationRead` in `packages/contracts/src/inference/capability/reads.ts`, which a
// server read that already narrowed the kind calls directly; its miss is a plain `Error`.

import type { ResolvedSecret } from "@orb/contracts/credentials";
import type {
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
  TASK_DEFS,
  Task,
  Wire,
  WireApi,
  WireBaseUrl,
  WiresServing,
} from "@orb/contracts/inference";
import { requireGenerationRead, windowForPreset } from "@orb/contracts/inference";
import type { PresetControlField, UserIntent } from "@orb/contracts/preset";
import { controlApplies, PRESET_CONTROLS } from "@orb/contracts/preset";
import type { ModelId, UserId } from "@orb/kit/ids";
import type { JsonObject } from "@orb/kit/json";
import { ProviderError } from "./errors.ts";
import type { ScrubbedText } from "./scrubbed.ts";
import { ownText } from "./scrubbed.ts";
import type { SentIntent } from "./words.ts";
import { isWorded, reshapedIntent } from "./words.ts";

// Why the fold drops a stated own-server feature: the row is a metered service, or the route's runner writes no
// sampler body for the envelope to ride.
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

/** Every field of a resolved connection but the ones its route's wire decides ({@link WireAddress}). */
export interface ResolvedBase<T extends Task> extends ResolvedConnectionView {
  readonly task: T;
  /** The connection row's owner, the funding user. It keys the per-user runtime dir and the credential AAD; the resolver
   *  refuses a row whose owner is not the funding principal. */
  readonly ownerId: UserId;
  /** The registered row's id, the one every refusal and log line names. The view a client sees reads it from `route`. */
  readonly providerId: ProviderId;
  /** The whole row, for identity and row-level fields; the route a turn takes is `wire` + `api` + `dialect`. */
  readonly provider: ProviderDef;
  readonly credential: ResolvedSecret;
  /** The route's folded features (`foldRouteFeatures`): every planner-read feature carries a value. */
  readonly features: ResolvedRouteFeatures;
  /** The extra BODY fields the connection states for this route. On the openai-compatible transport every key but a
   *  app-owned one ({@link BeltOwnedBodyKey}) merges over the computed body (the user's body wins); the hosted wires read
   *  their allowlisted keys. */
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
  readonly routes?: OfferedRoutes<T> | undefined;
  /** On a PINNED api, the row's routes of other apis that serve the task and meet its requirement, folded, in row
   *  order. A turn is never sent on one: the pin is the user's override. A turn the pinned api's routes cannot compose
   *  is composed on them, so its refusal can say whether `auto` would carry it (`route/select.ts`). Absent on `auto`
   *  (see `routes`) and when the row offers no route of another api that carries the task. */
  readonly unpinnedRoutes?: UnpinnedRoutes<T> | undefined;
}

// The chat protocol an address on wire `W` names for task `T`: always one on a task a chat api carries
// (`TASK_DEFS[task].chatApi`); on any other task the route's api where it has one, else `null`.
type AddressApi<W extends Wire, T extends Task> = T extends Task ? ((typeof TASK_DEFS)[T]["chatApi"] extends true ? WireApi<W> : WireApi<W> | null) : never;

/** The fields of a resolved connection its route's wire decides. The resolver builds them once per route from one row
 *  per wire (`resolve/route-address.ts`), so they cannot disagree with each other. */
export interface WireAddress<W extends Wire, T extends Task> {
  readonly wire: W;
  readonly api: AddressApi<W, T>;
  /** The transport package the selected route speaks; `openai-compatible` on every wire but `openai-compat`. */
  readonly dialect: Dialect;
  /** The provider's fixed URL or the connection's own (`auth: endpoint`); `null` on a wire that dials no server. */
  readonly baseUrl: WireBaseUrl<W>;
}

/** One {@link WireAddress} per wire of `W`: a union whose members each keep their own wire's types. */
export type AddressOn<W extends Wire, T extends Task> = W extends Wire ? WireAddress<W, T> : never;

/** A connection resolved for task `T` on a route of wire `W` (one member per wire of a union `W`): what that wire's backend receives. */
export type ResolvedOn<W extends Wire, T extends Task = Task> = ResolvedBase<T> & AddressOn<W, T>;

/** A connection resolved for task `T`, on a route of one of the wires that serve it. */
export type Resolved<T extends Task = Task> = ResolvedOn<WiresServing<T>, T>;

/** What differs between the routes one connection offers: the route the turn is addressed by, every fact the fold read
 *  through it and the body the connection sends there. Everything else on {@link Resolved} is the row's, the same on
 *  every route. */
export type OfferedRoute<T extends Task = Task> = AddressOn<WiresServing<T>, T> &
  Pick<ResolvedBase<T>, "route" | "model" | "factsModel" | "features" | "capability" | "facts" | "requirement" | "promptCache" | "extras" | "transport">;

/** Two or more routes: one route is no choice, so the type cannot carry it. */
export type OfferedRoutes<T extends Task = Task> = readonly [OfferedRoute<T>, OfferedRoute<T>, ...OfferedRoute<T>[]];

/** At least one route beside the pinned one: none is no offer, so the type cannot carry it. */
export type UnpinnedRoutes<T extends Task = Task> = readonly [OfferedRoute<T>, ...OfferedRoute<T>[]];

/** The connection addressed by one of its offered routes: every field the route decides is the route's. */
export function onRoute<T extends Task, R extends OfferedRoute<T>>(connection: Resolved<T>, route: R): ResolvedBase<T> & R {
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

// The Reasoning switch stores its off as `effort: "none"`; every other effort value is the level select.
const EFFORT_OFF = "none";

/** Every preset setting `UserIntent` holds, the `advanced` group's fields flattened. */
type IntentField = Exclude<keyof UserIntent, "advanced"> | keyof NonNullable<UserIntent["advanced"]>;

// The registry as `statedOnRoutes` reads it, checked against `UserIntent`: an entry for a field the intent does not have
// is typed `never` here, so a stale entry of any kind fails `tsc`.
const INTENT_CONTROLS = PRESET_CONTROLS satisfies Readonly<Record<Exclude<PresetControlField, IntentField>, never>>;

// An own key of `source` that the registry names, read as that control field of `source`.
const isHeldControl = <T extends object>(source: T, key: string): key is Extract<keyof T, string> & PresetControlField =>
  Object.hasOwn(source, key) && Object.hasOwn(PRESET_CONTROLS, key);

// Every key of `source` must be a registry field: an intent field with no `PRESET_CONTROLS` entry is typed `never`
// here, so `statedOnRoutes` fails `tsc` until the field is registered.
function statedFields<T extends object>(
  source: T & Readonly<Record<Exclude<keyof T, PresetControlField>, never>>,
  capabilities: readonly GenerationCapability[],
): Partial<T> {
  const kept: Partial<T> = {};
  for (const key of Object.keys(source)) {
    if (isHeldControl(source, key) && capabilities.some((capability) => controlApplies(capability, key))) {
      kept[key] = source[key];
    }
  }
  return kept;
}

/** The params a turn on a connection runs with, given each offered route's model: `intent` minus every value no route's
 *  model takes. A value some route takes rides the turn, so the selector can send it to that route, and the route it is
 *  sent on drops what its own model does not take, with that drop's warning. The stored preset is untouched, so a model
 *  that takes the control uses the value again. */
export function statedOnRoutes(intent: UserIntent, capabilities: readonly [GenerationCapability, ...GenerationCapability[]]): UserIntent {
  const { effort, advanced, ...rest } = intent;
  const stated: UserIntent = statedFields(rest, capabilities);
  const effortStated = effort === EFFORT_OFF ? INTENT_CONTROLS.effort.off : INTENT_CONTROLS.effort.states;
  const statedAdvanced = advanced === undefined ? undefined : statedFields(advanced, capabilities);
  return {
    ...stated,
    ...(effort !== undefined && capabilities.some(effortStated) ? { effort } : {}),
    ...(statedAdvanced === undefined || Object.keys(statedAdvanced).length === 0 ? {} : { advanced: statedAdvanced }),
  };
}

/** The params a turn on `connection` carries: `intent` minus every value no offered route's model takes (D68). The
 *  selector weighs the rest per route, and the route the turn is sent on drops what its model does not take, with a
 *  warning. */
export function statedOnConnection(intent: UserIntent, connection: Resolved): UserIntent {
  const [first, ...rest] = routesOf(connection);
  const stated = statedOnRoutes(intent, [generationOf(first), ...rest.map((route) => generationOf(route))]);
  // Stating only removes values, so an expanded intent stays expanded, and one not yet expanded keeps its lists.
  return isWorded(intent) ? reshapedIntent(intent, stated) : stated;
}

/** {@link statedOnConnection} for the params a turn sends: the result is reshaped from `intent`, so it keeps the
 *  expansion a worded intent carries and stays word-free when `intent` is. */
export function statedSentOnConnection(intent: SentIntent, connection: Resolved): SentIntent {
  return reshapedIntent(intent, statedOnConnection(intent, connection));
}

/** The name a chat turn's errors and log lines give its connection: `<provider> chat (<model>)`, with `responses` in
 *  place of `chat` on the Responses route. */
export function chatLabelOf(connection: Pick<Resolved, "providerId" | "model">, noun: "chat" | "responses" = "chat"): ScrubbedText {
  return ownText`${connection.providerId} ${noun} (${connection.model})`;
}

/** The GENERATION half of a chat-shaped resolve. The resolver only hands a chat/summarize/structured task a
 *  generation-kind row (`connectionTasks` refuses the others), so the miss is a program error, not a user one.
 *  A runner passes its {@link chatLabelOf} label so the refusal reads like the turn's other errors. */
export function generationOf(
  resolved: Pick<Resolved, "capability" | "connectionId">,
  label = ownText`connection ${resolved.connectionId}`,
): GenerationCapability {
  if (resolved.capability.kind !== "generation") {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`${label}: the connection's model is a ${resolved.capability.kind} model, not a generation model`,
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
  const windowedRoutes = (): OfferedRoutes<"chat"> | undefined => {
    if (routes === undefined) {
      return undefined;
    }
    const [first, second, ...rest] = routes;
    return [windowedRoute(first, maxContextTokens), windowedRoute(second, maxContextTokens), ...rest.map((route) => windowedRoute(route, maxContextTokens))];
  };
  const windowedUnpinned = (): UnpinnedRoutes<"chat"> | undefined => {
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
export function generationReadOf(resolved: Pick<Resolved, "capability" | "facts" | "connectionId">, label?: ScrubbedText): GenerationRead {
  generationOf(resolved, label);
  return requireGenerationRead(resolved);
}
