// The fact fold for one route of a row: the evidence bundle (declared, measured, advertised, curated, sibling route),
// synthesis, then the post-synthesis stages in order (`endpoint-posture`, `server-tool-choice`, `trained-window`,
// `served-window`, `route`), each restated into the fact record so the explanation names the stage that moved a value.
// The route's requirement verdict reads the fold beside the wire's own requirement and the list gate.

import type {
  Capability,
  CatalogReader,
  ChatApi,
  DeclaredCapabilityPatch,
  DeclaredRoute,
  EndpointFeatures,
  FactSource,
  ModelKind,
  ProviderDef,
  RequirementVerdict,
  ResolvedRouteFeatures,
  RouteKey,
  Task,
  UserConnection,
  Wire,
} from "@orb/contracts/inference";
import {
  catalogReaderOf,
  DIALECT,
  declaredRouteKeyOf,
  declaredRouteOf,
  declaresTurns,
  modelIdSchema,
  requirementMet,
  routeBaseUrl,
  routeKeyOf,
  taskDef,
  WARNING_CODE,
  wireRequirementGaps,
} from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import type { CapabilityRecord, Restatement, RouteFacts } from "#capability";
import {
  advertisedFromAgentSdk,
  advertisedFromAnthropic,
  advertisedFromGoogle,
  advertisedFromOpenAiCompat,
  advertisedFromOpenRouter,
  advertisedStatesInput,
  agentSdkRowFor,
  applyEndpointPosture,
  applyServerToolChoice,
  clampToServedWindow,
  clampToTrainedWindow,
  curatedFamilySamplers,
  curatedPricing,
  curatedRows,
  explainOf,
  markRouteFacts,
  markSentWindow,
  measuredRows,
  restate,
  routeToolChoice,
  samplingWithinCurated,
  servingOf,
  siblingFromOpenRouter,
  suggestedTurns,
  synthesizeCapability,
  valuesOf,
  winnerAt,
} from "#capability";
import type { ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import { modelKeyOf } from "#identity";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import type { AdvertisedStatement, Evidence, GenerationPatch, ServedWindow } from "../contract/capability.ts";
import type { ConnectionTransport, OwnServerRefusal, Resolved } from "../contract/resolved.ts";
import type { EndpointModel } from "../contract/runtime.ts";
import type { ResolverContext } from "../contract/task-resolution.ts";
import { NATIVE_CHAT_DEFS } from "../plan/features.ts";
import { behavedFeatures, behavedServerFeatures } from "./behave-as.ts";
import type { SelectedRoute } from "./coherence.ts";
import { agentSdkRowsOf, catalogAliasOf, endpointEntryFor } from "./fact-readers.ts";
import { READER_FACTS, routerRowOf } from "./reader-facts.ts";

// What the advertised tier found, and whether it read a list at all.
interface AdvertisedArm {
  readonly statement: Evidence["advertised"];
  /** False when the arm's source was a builtin catalog, a wire with no list, or a mirror holding nothing. */
  readonly catalogRead: boolean;
}

// One advertised read: the row, the model, the kind it is read as, the folded block the turn reads (so the tier judges
// a cell exactly as the body will), and the selected route a curated query reads under.
interface AdvertisedRead {
  readonly provider: ProviderDef;
  readonly connection: UserConnection;
  readonly model: ModelId;
  readonly kind: ModelKind;
  readonly features: EndpointFeatures;
  readonly route: RouteKey;
}

// An endpoint-mirror reader's advertised tier: its parse of the listed row, beside whether a list was read.
function fromEndpointList(parse: (entry: EndpointModel, read: AdvertisedRead) => Evidence["advertised"]) {
  return (ctx: ResolverContext, read: AdvertisedRead): AdvertisedArm => {
    const { entry, listRead } = endpointEntryFor(ctx, read);
    return { statement: entry === undefined ? undefined : parse(entry, read), catalogRead: listRead };
  };
}

// A list's statement with its sampler set bounded by the curated rows of the same (model × route)
// (`samplingWithinCurated`): a router names what it relays, never what the model refuses.
function withinCurated(statement: AdvertisedStatement | undefined, { model, route }: Pick<AdvertisedRead, "model" | "route">): AdvertisedStatement | undefined {
  if (statement?.kind !== "generation") {
    return statement;
  }
  const curated = curatedRows({ model, route });
  const family = curatedFamilySamplers({ model, route });
  const bound = (patch: GenerationPatch): GenerationPatch =>
    patch.sampling === undefined ? patch : { ...patch, sampling: samplingWithinCurated(patch.sampling, curated, family) };
  return {
    ...statement,
    patch: bound(statement.patch),
    ...(statement.cited === undefined ? {} : { cited: { ...statement.cited, patch: bound(statement.cited.patch) } }),
  };
}

const openAiCompatAdvertised = fromEndpointList((entry, read) => withinCurated(advertisedFromOpenAiCompat(entry, read.kind, read.features), read));

// Each reader's advertised tier. Total over the readers, so a new one fails `tsc` until it has its parse.
const ADVERTISED: Readonly<Record<CatalogReader, (ctx: ResolverContext, read: AdvertisedRead) => AdvertisedArm>> = {
  "agent-sdk": (ctx, { provider, connection, model }) => {
    const catalog = agentSdkRowsOf(ctx, provider, connection);
    const row = agentSdkRowFor(model, catalog);
    return {
      statement: row === undefined ? undefined : { kind: "generation", patch: advertisedFromAgentSdk(row), guesses: [] },
      catalogRead: catalog !== null,
    };
  },
  openrouter: (ctx, read) => {
    const catalog = ctx.openRouterCatalog.get();
    const entry = catalog?.find((candidate) => candidate.id === read.model);
    return { statement: entry === undefined ? undefined : withinCurated(advertisedFromOpenRouter(entry), read), catalogRead: catalog !== null };
  },
  google: fromEndpointList((entry, { model, route }) => googleAdvertised(entry, route, model)),
  anthropic: fromEndpointList((entry, { model, route }) => ({
    kind: "generation",
    patch: advertisedFromAnthropic(entry, curatedRows({ model, route })),
    guesses: [],
  })),
  "openai-models": openAiCompatAdvertised,
  none: openAiCompatAdvertised,
};

// The advertised tier for one (row × model) read as `kind`: a catalog row describes a chat model and an embedder
// differently, so the baseline fold (which may read another kind) asks again.
function advertisedFor(ctx: ResolverContext, read: AdvertisedRead): AdvertisedArm {
  return ADVERTISED[catalogReaderOf(read.provider)](ctx, read);
}

// The window the server runs where the row's chat route sends none (`nativeChat: none` turns a native route that sends
// one off, D310): the one its reader states, or its default floor, which stays an estimate. A floor is only a lower
// bound on what the server runs, so a window the user declared beats it; a stated window beats the declaration.
function servedWindowOf(
  features: Pick<ResolvedRouteFeatures, "nativeChat">,
  entry: EndpointModel | undefined,
  windowIsDeclared: boolean,
): ServedWindow | undefined {
  if (NATIVE_CHAT_DEFS[features.nativeChat].sendsWindow || entry === undefined) {
    return;
  }
  if (entry.contextLength !== null) {
    return { window: entry.contextLength, estimated: false };
  }
  return entry.contextFloor === undefined || windowIsDeclared ? undefined : { window: entry.contextFloor, estimated: true };
}

function googleAdvertised(entry: EndpointModel | undefined, route: RouteKey, model: ModelId): AdvertisedStatement | undefined {
  if (entry === undefined) {
    return;
  }
  if (entry.kind === "embedding") {
    return { kind: "embedding", patch: entry.contextLength === null ? {} : { maxInputTokens: entry.contextLength }, guesses: [] };
  }
  return {
    kind: "generation",
    patch: advertisedFromGoogle(entry, curatedRows({ model, route })),
    guesses: [],
  };
}

// A wire's own requirement on the folded features (`wireRequirementGaps`), so it lives here and not on the provider row.
function withWireRequirement(base: RequirementVerdict, task: Task, wire: Wire, features: EndpointFeatures): RequirementVerdict {
  const missing = wireRequirementGaps(task, wire, features);
  return missing.length === 0 ? base : { ok: false, missing: [...(base.ok ? [] : base.missing), ...missing] };
}

// A tag the router's table does not say serves the base model reaches no model table fact, so the turn says so.
function servingTagWarnings(factsModel: ModelId, route: RouteKey): readonly ScrubbedWarning[] {
  const serving = servingOf(factsModel, route.provider);
  if (serving === undefined || serving.kind === "same-model" || serving.kind === "overlay") {
    return [];
  }
  return [
    {
      code: WARNING_CODE.servingTagUnknown,
      key: quotedText(serving.tag, NO_PROVIDER_SECRETS),
      message: ownText`the ":${quotedText(serving.tag, NO_PROVIDER_SECRETS)}" serving of "${quotedText(serving.base, NO_PROVIDER_SECRETS)}" states no model facts this app knows, so the turn runs on the route's own`,
    },
  ];
}

// A list-gated route (`features.listGated`) carries a model only where the server's list marks it served on the
// route's api; an unread list marks nothing, so a cold catalog never sends a turn the server would translate.
function listServes(features: EndpointFeatures, api: ChatApi | null, entry: EndpointModel | undefined): boolean {
  return features.listGated !== true || (api !== null && entry?.servedApis?.includes(api) === true);
}

/** Everything one route requires of a task beyond the capability: the wire's own requirement and the list gate. */
export function routeRequirement(
  task: Task,
  candidate: { readonly capability: Capability; readonly wire: Wire; readonly features: EndpointFeatures; readonly listServes: boolean },
): RequirementVerdict {
  const base = withWireRequirement(requirementMet(candidate.capability, taskDef(task).requires), task, candidate.wire, candidate.features);
  return candidate.listServes ? base : { ok: false, missing: [...(base.ok ? [] : base.missing), "features.listGated"] };
}

// The price a model list states for this route: a router's own catalog prices its own route, steps included, and no
// other route reads it; any other server's list states its own.
function listedPricingOf(ctx: ResolverContext, behaved: ProviderDef, model: ModelId, entry: EndpointModel | undefined): EndpointFeatures["pricing"] {
  const facts = READER_FACTS[catalogReaderOf(behaved)];
  return facts.router === undefined ? entry?.pricing : routerRowOf(facts, ctx, model)?.pricing;
}

// What a connection states for the route a fold reads: every route's facts first, then the route's own entry.
function declaredPatchesOf(connection: UserConnection, entry: DeclaredRoute | undefined): readonly DeclaredCapabilityPatch[] {
  const declared = connection.declared;
  if (declared === null) {
    return [];
  }
  return entry?.capability === undefined ? [declared] : [declared, entry.capability];
}

// Whether the connection states the model's input or its window, on every route or on this one.
function declaredGenerationStates(declared: readonly DeclaredCapabilityPatch[]): { readonly input: boolean; readonly window: boolean } {
  return {
    input: declared.some((patch) => patch.generation?.input !== undefined),
    window: declared.some((patch) => patch.generation?.context?.window !== undefined),
  };
}

// What a turn on one route sends beside the computed body: the route entry's extra fields, and the transforms, the
// connection's own (which hold for every route of its server) with the entry's body pair. Each is `null` when nothing
// states one, as the connection's column reads.
function routeBodyOf(connection: UserConnection, entry: DeclaredRoute | undefined): Pick<Resolved, "extras" | "transport"> {
  const transport: ConnectionTransport | null = entry?.transport === undefined ? connection.transport : { ...connection.transport, ...entry.transport };
  return { extras: entry?.extras ?? null, transport };
}

export function connectionCapability(
  ctx: ResolverContext,
  {
    provider,
    behaved,
    connection,
    kind,
    baselineKind,
    slot,
  }: {
    readonly provider: ProviderDef;
    readonly behaved: ProviderDef;
    readonly connection: UserConnection;
    readonly kind: ModelKind;
    readonly baselineKind?: ModelKind | undefined;
    /** The endpoint this fold reads: the selected route, or one of its alternatives. */
    readonly slot: SelectedRoute;
  },
): Pick<Resolved, "wire" | "dialect" | "api" | "model" | "factsModel" | "features" | "capability" | "facts" | "baseUrl" | "extras" | "transport"> & {
  readonly route: RouteKey;
  readonly record: CapabilityRecord;
  readonly baseline: Capability | undefined;
  readonly warnings: readonly ScrubbedWarning[];
  /** The connection's entry for this route, which the fold read. */
  readonly declaredRoute: DeclaredRoute | undefined;
  /** The own-server features the fold dropped on this route, and why. */
  readonly refused: OwnServerRefusal | undefined;
  /** The server's list admits the model on this route ({@link listServes}). */
  readonly listServes: boolean;
} {
  const { route: selectedRoute, api } = slot;
  const declaredRoute = declaredRouteOf(connection.declared, declaredRouteKeyOf(selectedRoute, api));
  const declared = declaredPatchesOf(connection, declaredRoute);
  const wire = selectedRoute.wire;
  const dialect = selectedRoute.dialect ?? DIALECT.openaiCompatible;
  // The agent-sdk daemon runs a short alias (`opus`) as a versioned id, and the turn sends that id.
  const sdkRow = READER_FACTS[catalogReaderOf(provider)].daemonCatalog
    ? agentSdkRowFor(connection.model, agentSdkRowsOf(ctx, provider, connection))
    : undefined;
  const model = modelIdSchema.parse(sdkRow?.resolvedModel ?? connection.model);
  const factsModel = modelKeyOf(model, catalogAliasOf(ctx, behaved, model));
  const { features, refused } = behavedFeatures(provider, { route: selectedRoute, api }, behaved, { connection, declaredRoute: declaredRoute?.features });
  const rowQuery = { model: factsModel, route: routeKeyOf({ provider: behaved.id, wire, api, path: selectedRoute.path, features }) };
  const advertisedArm = advertisedFor(ctx, { provider: behaved, connection, model, kind, features, route: rowQuery.route });
  const evidence: Evidence = {
    declared,
    // Matched per (model × route) like the curated rows — a measurement through OpenRouter never reaches the
    // direct wire, and one for opus-5 never reaches haiku.
    measured: measuredRows(rowQuery),
    advertised: advertisedArm.statement,
    catalogRead: advertisedArm.catalogRead,
    curated: curatedRows(rowQuery),
    // The router's own route reads the same catalog as its advertised tier, so only another route has a sibling. The fold
    // reads it for a generation model alone.
    siblingRoute:
      READER_FACTS[catalogReaderOf(behaved)].router !== undefined
        ? undefined
        : siblingFromOpenRouter(ctx.openRouterCatalog.get() ?? [], model, { endpointRow: behaved.auth === "endpoint" }),
  };
  const synthesized = synthesizeCapability(kind, evidence);
  // The trained maximum rides the server's catalog entry. With no entry (a cold mirror the warm could not
  // fill, a model the list does not carry, a native read that failed) it is unknown, so the window stays as
  // declared or folded: there is no number to clamp to.
  const { entry } = endpointEntryFor(ctx, { provider: behaved, connection, model });
  // D292: the row's own declaration or its server's advertisement states what a turn may carry; only a row
  // nobody described gets the permissive posture.
  const advertisedInput = advertisedStatesInput(entry);
  // A hosted catalog (OpenRouter's) states input through the advertised tier or as another route's sibling, and a curated
  // or measured row through its own; only the hosted posture reads them, to mark a model none of them describes.
  const advertised = evidence.advertised?.patch;
  const rowsStateInput =
    (advertised !== undefined && "input" in advertised && advertised.input !== undefined) ||
    evidence.siblingRoute?.patch.input !== undefined ||
    [...(evidence.curated ?? []), ...(evidence.measured ?? [])].some((row) => row.generation?.input !== undefined);
  // The server-side floors, after synthesis: the endpoint posture, the server's tool-choice support, the trained
  // clamp, the window a route that sends none runs, and the window a route that sends one lets the preset set.
  // The route facts last: they follow the code path a turn takes, so no tier may state them.
  const route: RouteFacts = { features };
  // The REGISTERED row decides, never the server a pick or a detect names: a Custom row pointed at vLLM still takes its turn
  // cells from the declaration, and vLLM's own row keeps its shipped ones.
  const ownsTurns = declaresTurns(provider, behavedServerFeatures(provider, provider, connection));
  // Each stage reads the record's projection and its answer is restated into the record, so every leaf it moved gains
  // an attempt from that stage. `markSentWindow` states what the route sends, not the window itself, so its attempts
  // land on `sendsWindow` and the window keeps the source that set it.
  const postured = (synthesizedRecord: CapabilityRecord, inputStated: boolean, windowIsDeclared: boolean): CapabilityRecord => {
    const stage = (before: CapabilityRecord, source: FactSource, apply: (capability: Capability, record: CapabilityRecord) => Restatement): CapabilityRecord =>
      restate(before, source, apply(valuesOf(before), before));
    const posturedRecord = stage(synthesizedRecord, "endpoint-posture", (capability) =>
      applyEndpointPosture(behaved, capability, {
        modalitiesStated: inputStated,
        rowsStateInput,
        suggested: ownsTurns ? suggestedTurns(synthesizedRecord) : [],
      }),
    );
    const toolChoices = stage(posturedRecord, "server-tool-choice", (capability) =>
      applyServerToolChoice(capability, routeToolChoice(features.toolChoiceForms, entry?.toolChoice)),
    );
    const trained = stage(toolChoices, "trained-window", (capability, before) =>
      clampToTrainedWindow(capability, entry?.contextTrained, before.kind === "generation" && winnerAt(before, ["context", "window"])?.outcome === "estimated"),
    );
    const served = stage(trained, "served-window", (capability) => clampToServedWindow(capability, servedWindowOf(features, entry, windowIsDeclared)));
    const sent = stage(served, "route", (capability) => markSentWindow(capability, NATIVE_CHAT_DEFS[features.nativeChat].sendsWindow));
    return stage(sent, "route", (capability, before) => {
      const facts = explainOf(before);
      return markRouteFacts(capability, route, facts.kind === "generation" ? facts.leaves : undefined);
    });
  };
  const stated = declaredGenerationStates(declared);
  const record = postured(synthesized.record, stated.input || advertisedInput, stated.window);
  const baseline =
    baselineKind === undefined
      ? undefined
      : valuesOf(
          postured(
            synthesizeCapability(baselineKind, {
              ...evidence,
              declared: [],
              advertised: advertisedFor(ctx, { provider: behaved, connection, model, kind: baselineKind, features, route: rowQuery.route }).statement,
            }).record,
            advertisedInput,
            false,
          ),
        );
  // A hosted list's price feeds the cost estimate only where neither the row nor the user declared one. A curated row's
  // price stands below a list's own statement, as every curated fact does.
  const pricing = features.pricing ?? listedPricingOf(ctx, behaved, model, entry) ?? curatedPricing(evidence.curated ?? []);
  return {
    wire,
    dialect,
    api,
    model,
    factsModel,
    features: pricing === undefined ? features : { ...features, pricing },
    capability: valuesOf(record),
    facts: explainOf(record),
    route: rowQuery.route,
    baseUrl: routeBaseUrl(provider.baseUrl ?? connection.baseUrl, selectedRoute.path),
    ...routeBodyOf(connection, declaredRoute),
    record,
    baseline,
    warnings: [...synthesized.warnings, ...servingTagWarnings(factsModel, rowQuery.route)],
    declaredRoute,
    refused,
    listServes: listServes(features, api, entry),
  };
}
