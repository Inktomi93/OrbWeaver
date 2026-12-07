// The fact fold for one route of a row: the evidence bundle (declared, measured, advertised, curated, sibling route),
// synthesis, then the post-synthesis stages in order (`endpoint-posture`, `server-tool-choice`, `trained-window`,
// `served-window`, `route`), each restated into the fact record so the explanation names the stage that moved a value.
// The route's requirement verdict reads the fold beside the wire's own requirement and the list gate.

import type {
  Capability,
  ChatApi,
  DeclaredCapabilityPatch,
  DeclaredRoute,
  EndpointFeatures,
  FactSource,
  ModelKind,
  ProviderDef,
  RequirementVerdict,
  ResolvedWarning,
  RouteKey,
  Task,
  UserConnection,
  Wire,
} from "@orb/contracts/inference";
import {
  catalogReaderOf,
  declaredRouteKeyOf,
  declaredRouteOf,
  modelIdSchema,
  requirementMet,
  routeBaseUrl,
  routeKeyOf,
  taskDef,
  WIRE_DEFS,
} from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { modelKeyOf } from "#identity";
import { explainOf } from "../capability/explain.ts";
import type { RouteFacts } from "../capability/floor.ts";
import {
  applyEndpointPosture,
  applyServerToolChoice,
  clampToServedWindow,
  clampToTrainedWindow,
  markRouteFacts,
  markSentWindow,
  routeToolChoice,
} from "../capability/floor.ts";
import type { CapabilityRecord, Restatement } from "../capability/record.ts";
import { restate, valuesOf, winnerAt } from "../capability/record.ts";
import { advertisedFromAgentSdk, agentSdkRowFor } from "../capability/sources/advertised/agent-sdk.ts";
import { advertisedFromAnthropic } from "../capability/sources/advertised/anthropic.ts";
import { advertisedFromGoogle } from "../capability/sources/advertised/google.ts";
import { advertisedFromOpenAiCompat, advertisedStatesInput } from "../capability/sources/advertised/openai-compat.ts";
import { advertisedFromOpenRouter } from "../capability/sources/advertised/openrouter.ts";
import { curatedPricing, curatedRows } from "../capability/sources/curated/loader.ts";
import { measuredRows } from "../capability/sources/measured/loader.ts";
import { siblingFromOpenRouter } from "../capability/sources/sibling-route/openrouter.ts";
import { synthesizeCapability } from "../capability/synthesize.ts";
import type { AdvertisedStatement, Evidence, ServedWindow } from "../contract/capability.ts";
import type { ConnectionTransport, OwnServerRefusal, Resolved } from "../contract/resolved.ts";
import type { EndpointModel } from "../contract/runtime.ts";
import type { ResolverContext } from "../contract/task-resolution.ts";
import { behavedFeatures } from "./behave-as.ts";
import type { SelectedRoute } from "./coherence.ts";
import { agentSdkRowsOf, catalogAliasOf, endpointEntryFor } from "./fact-readers.ts";

/** What the advertised tier found, and whether it read a list at all. */
interface AdvertisedArm {
  readonly statement: Evidence["advertised"];
  /** False when the arm's source was a builtin catalog, a wire with no list, or a mirror holding nothing. */
  readonly catalogRead: boolean;
}

/** The advertised tier for one (row × model) read as `kind`: a catalog row describes a chat model and an embedder
 *  differently, so the baseline fold (which may read another kind) asks again. */
function advertisedFor(
  ctx: ResolverContext,
  {
    provider,
    connection,
    model,
    kind,
    features,
    route,
  }: {
    readonly provider: ProviderDef;
    readonly connection: UserConnection;
    readonly model: ModelId;
    readonly kind: ModelKind;
    /** The folded block the turn reads, so the advertised tier judges a cell exactly as the body will. */
    readonly features: EndpointFeatures;
    /** The selected route, the key a curated query reads under. */
    readonly route: RouteKey;
  },
): AdvertisedArm {
  const reader = catalogReaderOf(provider);
  if (reader === "agent-sdk") {
    const catalog = agentSdkRowsOf(ctx, provider, connection);
    const row = agentSdkRowFor(model, catalog);
    return {
      statement: row === undefined ? undefined : { kind: "generation", patch: advertisedFromAgentSdk(row), guesses: [] },
      catalogRead: catalog !== null,
    };
  }
  if (reader === "openrouter") {
    const catalog = ctx.openRouterCatalog.get();
    const entry = catalog?.find((candidate) => candidate.id === model);
    return { statement: entry === undefined ? undefined : advertisedFromOpenRouter(entry), catalogRead: catalog !== null };
  }
  const { entry, listRead } = endpointEntryFor(ctx, { provider, connection, model });
  if (reader === "google") {
    return { statement: googleAdvertised(entry, route, model), catalogRead: listRead };
  }
  if (reader === "anthropic") {
    return {
      statement: entry === undefined ? undefined : { kind: "generation", patch: advertisedFromAnthropic(entry, curatedRows({ model, route })), guesses: [] },
      catalogRead: listRead,
    };
  }
  return {
    statement: entry === undefined ? undefined : advertisedFromOpenAiCompat(entry, kind, features),
    catalogRead: listRead,
  };
}

/** The window the server runs where the row's chat route sends none (`nativeChat: none` turns a native route that sends
 *  one off, D310): the one its reader states, or its default floor, which stays an estimate. A floor is only a lower
 *  bound on what the server runs, so a window the user declared beats it; a stated window beats the declaration. */
function servedWindowOf(features: EndpointFeatures, entry: EndpointModel | undefined, windowIsDeclared: boolean): ServedWindow | undefined {
  if (features.nativeChat !== "none" || entry === undefined) {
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

/** The one requirement a WIRE adds beyond the capability: rerank on a wire whose rerank is a plain POST
 *  (`WIRE_DEFS[wire].rerankNeedsPath`) needs the row's `features.rerankPath`, so a row without the path — an LM Studio
 *  / Ollama / custom row whose connection never declared one — reads `requirement-unmet`, never a 404 at send.
 *  A verdict on the folded features, which is why it lives here and not on the provider row. */
function withWireRequirement(base: RequirementVerdict, task: Task, wire: Wire, features: EndpointFeatures): RequirementVerdict {
  if (task !== "rerank" || !WIRE_DEFS[wire].rerankNeedsPath || features.rerankPath !== undefined) {
    return base;
  }
  return { ok: false, missing: [...(base.ok ? [] : base.missing), "features.rerankPath"] };
}

/** A list-gated route (`features.listGated`) carries a model only where the server's list marks it served on the
 *  route's api; an unread list marks nothing, so a cold catalog never sends a turn the server would translate. */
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

/** The price a model list states for this route: a router's own catalog prices its own route, steps included, and no
 *  other route reads it; any other server's list states its own. */
function listedPricingOf(ctx: ResolverContext, behaved: ProviderDef, model: ModelId, entry: EndpointModel | undefined): EndpointFeatures["pricing"] {
  return catalogReaderOf(behaved) === "openrouter" ? ctx.openRouterCatalog.get()?.find((candidate) => candidate.id === model)?.pricing : entry?.pricing;
}

/** What a connection states for the route a fold reads: every route's facts first, then the route's own entry. */
function declaredPatchesOf(connection: UserConnection, entry: DeclaredRoute | undefined): readonly DeclaredCapabilityPatch[] {
  const declared = connection.declared;
  if (declared === null) {
    return [];
  }
  return entry?.capability === undefined ? [declared] : [declared, entry.capability];
}

/** Whether the connection states the model's input or its window, on every route or on this one. */
function declaredGenerationStates(declared: readonly DeclaredCapabilityPatch[]): { readonly input: boolean; readonly window: boolean } {
  return {
    input: declared.some((patch) => patch.generation?.input !== undefined),
    window: declared.some((patch) => patch.generation?.context?.window !== undefined),
  };
}

/** What a turn on one route sends beside the computed body: the route entry's extra fields, and the transforms, the
 *  connection's own (which hold for every route of its server) with the entry's body pair. Each is `null` when nothing
 *  states one, as the connection's column reads. */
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
  readonly warnings: readonly ResolvedWarning[];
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
  const dialect = selectedRoute.dialect ?? "openai-compatible";
  // The agent-sdk daemon runs a short alias (`opus`) as a versioned id, and the turn sends that id.
  const sdkRow = catalogReaderOf(provider) === "agent-sdk" ? agentSdkRowFor(connection.model, agentSdkRowsOf(ctx, provider, connection)) : undefined;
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
      catalogReaderOf(behaved) === "openrouter"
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
  // Each stage reads the record's projection and its answer is restated into the record, so every leaf it moved gains
  // an attempt from that stage. `markSentWindow` states what the route sends, not the window itself, so its attempts
  // land on `sendsWindow` and the window keeps the source that set it.
  const postured = (synthesizedRecord: CapabilityRecord, inputStated: boolean, windowIsDeclared: boolean): CapabilityRecord => {
    const stage = (before: CapabilityRecord, source: FactSource, apply: (capability: Capability, record: CapabilityRecord) => Restatement): CapabilityRecord =>
      restate(before, source, apply(valuesOf(before), before));
    const posturedRecord = stage(synthesizedRecord, "endpoint-posture", (capability) => applyEndpointPosture(behaved, capability, inputStated, rowsStateInput));
    const toolChoices = stage(posturedRecord, "server-tool-choice", (capability) =>
      applyServerToolChoice(capability, routeToolChoice(features.toolChoiceForms, entry?.toolChoice)),
    );
    const trained = stage(toolChoices, "trained-window", (capability, before) =>
      clampToTrainedWindow(capability, entry?.contextTrained, before.kind === "generation" && winnerAt(before, ["context", "window"])?.outcome === "estimated"),
    );
    const served = stage(trained, "served-window", (capability) => clampToServedWindow(capability, servedWindowOf(features, entry, windowIsDeclared)));
    const sent = stage(served, "route", (capability) => markSentWindow(capability, features.nativeChat === "ollama"));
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
    warnings: synthesized.warnings,
    declaredRoute,
    refused,
    listServes: listServes(features, api, entry),
  };
}
