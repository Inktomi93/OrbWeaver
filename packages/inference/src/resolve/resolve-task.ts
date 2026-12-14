// The resolver: `(task, principal, actor?, requires?)` → `Resolved<Task>`, in one fold, reading only the principal's own
// rows. The steps, in order, each with its refusal named:
//   1. the binding fold (`resolve/precedence.ts`): no row reads `no-connection`, and no default connection is born;
//   2. the connection row, which must be the funder's: a binding that names a stranger's row is a domain bug, refused
//      and recorded, never served;
//   3. the provider row from the registry, read as the row's owner (a dropped plugin provider, or one none of the
//      owner's enabled installs contributes, reads `no-connection`); every fact below reads `behaveAs`'s row (a
//      detecting row's server), while identity and the credential stay the registered row's;
//   4. the funder's secret by id, and the catalog warm this provider's `catalog` strategy owns, so the kind a server or
//      catalog states is in hand before anything reads it (`packages/inference/src/resolve/fact-warm.ts`);
//   5. the model's kind: the row's `declared.kind`, then the catalog row, then curated, then the task's own kind
//      (`packages/inference/src/resolve/fact-readers.ts`); `connectionTasks` then decides whether this row may serve the
//      task at all;
//   6. api coherence, the model key (`packages/inference/src/identity/model-key.ts`), then the evidence bundle,
//      synthesis, the endpoint posture floors and the features fold, per route
//      (`packages/inference/src/resolve/fact-fold.ts`);
//   7. the requirement verdict and `canFund`: verdicts on the result, never throws.

import type { DataType } from "@huggingface/transformers";
import type {
  Capability,
  CapabilityExplanation,
  FactsReach,
  LocalLightEmbedDtype,
  ModelKind,
  ModelRetirement,
  ProviderDef,
  RequirementVerdict,
  RouteKey,
  Task,
  UserConnection,
} from "@orb/contracts/inference";
import {
  CONNECTION_API_AUTO,
  canFund,
  catalogReaderOf,
  connectionNotFoundMessage,
  connectionPromptCache,
  routeTasks,
  taskDef,
  WARNING_CODE,
  WIRE_DEFS,
} from "@orb/contracts/inference";
import { explainOf, restate, valuesOf } from "#capability";
import { DEFAULT_MODEL_KIND } from "#catalog";
import type { ScrubbedText, ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import { abortableWait, RESOLUTION_ABORTED_MESSAGE, requireActiveSignal } from "#src/contract/abort-wait.ts";
import { resolveEmbedDtype } from "#src/contract/embed-dtype.ts";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import type { ModelTasksRead } from "../contract/api.ts";
import { ProviderError } from "../contract/errors.ts";
import type { OfferedRoute, OfferedRoutes, Resolved, UnpinnedRoutes } from "../contract/resolved.ts";
import type { ResolveArgs, ResolveOutcome, ResolverContext } from "../contract/task-resolution.ts";
import { planTokenCount } from "../plan/tokens.ts";
import { connectionRow, modelServerUrl } from "./behave-as.ts";
import type { SelectedRoute } from "./coherence.ts";
import { selectRoute } from "./coherence.ts";
import { connectionCapability, routeRequirement } from "./fact-fold.ts";
import { endpointEntryFor, kindFactsHeld, statedKind } from "./fact-readers.ts";
import { heldFacts, warmedOrCached, warmFacts } from "./fact-warm.ts";
import { connectionTasks } from "./policy.ts";
import { foldBindings } from "./precedence.ts";
import { READER_FACTS, routerRowOf } from "./reader-facts.ts";
import { NoServerUrlError, routeAddress } from "./route-address.ts";

export class NoConnectionError extends ProviderError {
  constructor(message: ScrubbedText) {
    super({ kind: "invalid", retryable: false, message });
    this.name = "NoConnectionError";
  }
}

// A built-in encoder row that declares a dtype this deployment does not serve: a vector it wrote would carry a space
// the encoder never produces. It is a fault for every binding reader (`isUnresolvableBinding` in
// `packages/server/src/primitives/embedding-generation/binding.ts`), so it is no resolve refusal; only the availability
// readout names it, as that row's own state.
class UnservedDtypeError extends ProviderError {
  constructor(declaredDtype: string, servedDtype: DataType) {
    super({
      kind: "invalid",
      retryable: false,
      message: ownText`local-light embedding dtype "${quotedText(declaredDtype, NO_PROVIDER_SECRETS)}" is not served by this deployment (served dtype: "${servedDtype}")`,
    });
    this.name = "UnservedDtypeError";
  }
}

/** Whether a resolve failed on a built-in encoder row that declares a dtype this deployment does not serve. */
export function isUnservedDtype(error: unknown): boolean {
  return error instanceof UnservedDtypeError;
}

/** The one definition of a resolve that ended in no usable row: no binding or no such row ({@link NoConnectionError}),
 *  a row whose HTTP route names no server ({@link NoServerUrlError}), or a row whose kind cannot serve the task
 *  (`forbidden`). Any other failure of a resolve is a fault, not an answer. */
export function isResolveRefusal(error: unknown): error is ProviderError {
  return error instanceof NoConnectionError || error instanceof NoServerUrlError || (error instanceof ProviderError && error.kind === "forbidden");
}

// Which kind this row's model is — never guessed from the task alone when any evidence states one.
function kindOf(
  ctx: ResolverContext,
  args: { readonly task: Task; readonly provider: ProviderDef; readonly connection: UserConnection; readonly includeDeclared?: boolean },
): ModelKind {
  return statedKind(ctx, args) ?? taskDef(args.task).kind;
}

// `modelTasks` takes no abort, so its warms join under a signal that never aborts and hold the warm until it settles.
const UNABORTED_READ: AbortSignal = new AbortController().signal;

async function connectionFor(ctx: ResolverContext, args: ResolveArgs): Promise<UserConnection> {
  const funder = args.principal.userId;
  let connectionId = args.connectionId ?? null;
  connectionId ??= await foldBindings(ctx.deps.bindings, { task: args.task, funder, ...(args.actor !== undefined ? { actor: args.actor } : {}) });
  if (connectionId === null) {
    throw new NoConnectionError(ownText`no connection is bound for "${args.task}"`);
  }
  const connection = await ctx.deps.connections.get(connectionId);
  if (connection === null) {
    throw new NoConnectionError(connectionNotFoundMessage(connectionId, ownText));
  }
  if (connection.ownerId !== funder) {
    // A binding may only point at a row its derived owner holds, which the writer verb enforces; reaching here is a
    // domain bug, and serving it would spend a stranger's key. Refuse and record.
    ctx.deps.securityEvent?.("connection_owner_mismatch", { task: args.task, connectionId, funder, owner: connection.ownerId });
    // The same text as the missing-row arm above, on purpose; `connectionNotFoundMessage` states why.
    throw new NoConnectionError(connectionNotFoundMessage(connectionId, ownText));
  }
  const preview = args.previewConnection;
  if (preview !== undefined && (preview.ownerId !== funder || preview.id !== connectionId)) {
    throw new NoConnectionError(connectionNotFoundMessage(connectionId, ownText));
  }
  return preview ?? connection.parse();
}

// The local-light encoder's deployment dtype is execution truth. An omitted declaration inherits that
// truth (including a non-default deployment override); an explicit declaration must match or resolution
// refuses before a writer, reader, or purge can act on a vector-space tag the encoder does not produce.
function withLocalLightEmbedDtype(
  capability: Capability,
  provider: ProviderDef,
  declaredDtype: string | undefined,
  configuredDtype: LocalLightEmbedDtype | undefined,
): Capability {
  if (!provider.routes.some((route) => WIRE_DEFS[route.wire].runtime === "in-process") || capability.kind !== "embedding") {
    return capability;
  }
  const servedDtype = resolveEmbedDtype(configuredDtype);
  if (declaredDtype !== undefined && declaredDtype !== servedDtype) {
    throw new UnservedDtypeError(declaredDtype, servedDtype);
  }
  return { ...capability, embedding: { ...capability.embedding, dtype: servedDtype } };
}

/** The kind a row's model is, as the resolver will read it: the catalog warmed first as far as `reach` goes (`held`: only
 *  the facts already held, with no dial), then the declaration, the catalog and the curated rows. `undefined` when no
 *  evidence states one; the row's provider not being registered for its owner reads the same. The warm is shared by
 *  every caller joined onto it: this caller stops waiting on its own abort, and the warm ends once no caller waits. */
export async function discoveredKind(ctx: ResolverContext, connection: UserConnection, reach: FactsReach, signal: AbortSignal): Promise<ModelKind | undefined> {
  const provider = connectionRow(ctx.registry, connection);
  if (provider === undefined) {
    return;
  }
  const behaved =
    reach === "held"
      ? await heldFacts(ctx, provider, connection)
      : await abortableWait(warmedOrCached(ctx, provider, connection, { reach, signal }), signal, RESOLUTION_ABORTED_MESSAGE);
  return statedKind(ctx, { provider: behaved, connection });
}

// The (route, api) endpoints this task may be tried on beyond the one already chosen: each api of each route that
// SERVES the task, in row order, so two routes of one api on different paths are two endpoints. A route whose `serves`
// excludes the task is not a candidate, however capable its cell looks: the row's own task ceiling outranks the facts.
// A kind no chat api reaches has none.
function alternativeRoutes(provider: ProviderDef, chosen: SelectedRoute, task: Task): readonly SelectedRoute[] {
  if (chosen.api === null) {
    return [];
  }
  return provider.routes
    .filter((route) => routeTasks(route).includes(task))
    .flatMap((route) => route.apis.map((api) => ({ route, api })))
    .filter((slot) => slot.route !== chosen.route || slot.api !== chosen.api);
}

// `resolved` offering every route that carries its task, in row order: the chosen one as `own` (the resolved fields'
// route), every other through `sliceOf`. One route is no choice, so it offers none.
function offering<T extends Task, C>(
  resolved: Resolved<T>,
  carrying: readonly C[],
  chosen: { readonly candidate: C; readonly own: OfferedRoute<T> },
  sliceOf: (candidate: C) => OfferedRoute<T>,
): Resolved<T> {
  const [first, second, ...rest] = carrying.map((candidate) => (candidate === chosen.candidate ? chosen.own : sliceOf(candidate)));
  if (first === undefined || second === undefined) {
    return resolved;
  }
  const routes: OfferedRoutes<T> = [first, second, ...rest];
  return { ...resolved, routes };
}

// A pinned `resolved` carrying its row's carrying routes of other apis, in row order. None is no offer, so it carries
// none.
function unpinning<T extends Task>(resolved: Resolved<T>, others: readonly OfferedRoute<T>[]): Resolved<T> {
  const [first, ...rest] = others;
  if (first === undefined) {
    return resolved;
  }
  const unpinnedRoutes: UnpinnedRoutes<T> = [first, ...rest];
  return { ...resolved, unpinnedRoutes };
}

// The connection's prompt-cache settings on a route whose model folded to `capability`. A connection that stored none
// runs markers on only where the route takes them, so a default setup never asks for what the route cannot place; the
// warning for an unplaceable marker is left to a setting the user chose.
function promptCacheOf(connection: UserConnection, capability: Capability): Resolved["promptCache"] {
  return connectionPromptCache(connection.promptCache, capability);
}

/** Model-supported tasks from the same capability fold as execution, without opening credentials on a cached read. */
export async function modelTasks(ctx: ResolverContext, connection: UserConnection, read: ModelTasksRead): Promise<readonly Task[]> {
  const provider = connectionRow(ctx.registry, connection);
  if (provider === undefined) {
    return [];
  }
  let behaved =
    read.reach === "held"
      ? await heldFacts(ctx, provider, connection)
      : await warmedOrCached(ctx, provider, connection, { reach: read.reach, signal: UNABORTED_READ });
  let held = connection.declared?.kind !== undefined || kindFactsHeld(ctx, provider, behaved, connection);
  if (!held && read.reach === "held" && read.listWhenCold === true) {
    behaved = await warmedOrCached(ctx, provider, connection, { reach: "list", signal: UNABORTED_READ });
    held = kindFactsHeld(ctx, provider, behaved, connection);
  }
  const kind = (!held && read.reach === "held" ? read.coldAs : undefined) ?? statedKind(ctx, { provider: behaved, connection }) ?? DEFAULT_MODEL_KIND;
  // The ceiling is the REGISTERED row's, not the detected server's: detection states facts, never the tasks a
  // deployment's row declares it serves.
  const tasks = connectionTasks(provider, kind);
  if (tasks.length === 0) {
    return [];
  }
  // A task the selected route cannot carry may still ride another route of the row, as a resolve would send it: any
  // route on `auto`, and on a pin only the pinned api's routes, which is all a resolve offers.
  const selected = selectRoute(provider, connection, kind);
  const sendable = (slot: SelectedRoute): boolean => connection.api === CONNECTION_API_AUTO || slot.api === selected.api;
  // Each task lists its own alternatives as fresh slots, so a fold is kept by its route and api.
  const folds = new Map<string, ReturnType<typeof connectionCapability>>();
  const foldOf = (slot: SelectedRoute): ReturnType<typeof connectionCapability> => {
    const key = `${String(provider.routes.indexOf(slot.route))}:${slot.api ?? ""}`;
    const folded = folds.getOrInsertComputed(key, () => connectionCapability(ctx, { provider, behaved, connection, kind, slot }));
    return folded;
  };
  return tasks.filter((task) =>
    [selected, ...alternativeRoutes(provider, selected, task).filter(sendable)].some((slot) => routeRequirement(task, foldOf(slot)).ok),
  );
}

/** The shutdown the held model list announces for this row's model, read from the same held mirrors as
 *  {@link modelTasks}: nothing is dialed and no credential opens, so a list of connections asks it once per row. */
export async function modelRetirement(ctx: ResolverContext, connection: UserConnection): Promise<ModelRetirement | undefined> {
  const provider = connectionRow(ctx.registry, connection);
  if (provider === undefined) {
    return;
  }
  const behaved = await heldFacts(ctx, provider, connection);
  const facts = READER_FACTS[catalogReaderOf(behaved)];
  if (facts.router !== undefined) {
    return routerRowOf(facts, ctx, connection.model)?.retirement;
  }
  return endpointEntryFor(ctx, { provider: behaved, connection, model: connection.model }).entry?.retirement;
}

interface CapabilityResolveOutcome<T extends Task = Task> extends ResolveOutcome<T> {
  readonly baseline: Capability;
}

// A resolve beside the key of the route the winning fold read, which only the explanation reads.
interface FoldedResolve<Outcome> {
  readonly outcome: Outcome;
  readonly route: RouteKey;
}

async function resolveTaskFold<T extends Task>(ctx: ResolverContext, args: ResolveArgs<T>, includeBaseline: false): Promise<FoldedResolve<ResolveOutcome<T>>>;
async function resolveTaskFold<T extends Task>(
  ctx: ResolverContext,
  args: ResolveArgs<T>,
  includeBaseline: true,
): Promise<FoldedResolve<CapabilityResolveOutcome<T>>>;
async function resolveTaskFold<T extends Task>(
  ctx: ResolverContext,
  args: ResolveArgs<T>,
  includeBaseline: boolean,
): Promise<FoldedResolve<ResolveOutcome<T> | CapabilityResolveOutcome<T>>> {
  const connection = await connectionFor(ctx, args);
  // Read as the connection's owner, so a row saved on a plugin provider stops resolving once none of that owner's
  // enabled installs contributes it (D147): the same answer as an unregistered id.
  const provider = connectionRow(ctx.registry, connection);
  if (provider === undefined) {
    throw new NoConnectionError(
      ownText`provider "${connection.providerId}" is not registered (a plugin provider reads no-connection unless one of the owner's enabled plugins contributes it)`,
    );
  }
  // Every fact read below goes through the behaved row; identity (`providerId`, `provider`, the credential and every
  // refusal's wording), the route list and the task ceiling stay the registered row's — detection never widens what a
  // deployment's own row declares.
  const { behaved, credential } = await warmFacts(ctx, provider, connection, { reach: args.reach, signal: args.signal });
  const kind = kindOf(ctx, { task: args.task, provider: behaved, connection });
  const baselineKind = includeBaseline ? kindOf(ctx, { task: args.task, provider: behaved, connection, includeDeclared: false }) : undefined;
  const served = connectionTasks(provider, kind);
  if (!served.includes(args.task)) {
    const task: Task = args.task;
    throw new ProviderError({
      kind: "forbidden",
      retryable: false,
      message: ownText`connection "${quotedText(connection.label, NO_PROVIDER_SECRETS)}" (${provider.id}, ${kind}) cannot serve "${task}"`,
    });
  }
  const foldOf = (slot: SelectedRoute): ReturnType<typeof connectionCapability> =>
    connectionCapability(ctx, { provider, behaved, connection, kind, baselineKind, slot });
  const carries = (candidate: ReturnType<typeof foldOf>): RequirementVerdict => routeRequirement(args.task, candidate);
  const selected = selectRoute(provider, connection, kind);
  const first = foldOf(selected);
  // On `auto`, every route that serves the task and meets its requirement is offered, in row order, and each turn is
  // composed on them in that order (`route/select.ts`); the requirement is the task's own, whatever it names: a missing
  // tool surface, a window, an input modality. With none carrying, the first route stands and the requirement verdict
  // says why. A pinned connection names an api, not a route: it offers every carrying route of that api, in row order,
  // so two paths of one api (a plain base and its /beta) stay one pin. Its row's carrying routes of other apis fold
  // too, never to send on, only so a turn the pin cannot compose can say whether `auto` would carry it. A kind no chat
  // api reaches has one route, the one serving its task. Each candidate folds its own record, so the explanation reads
  // the attempts of the route the resolved fields describe and never another's.
  const others = alternativeRoutes(provider, selected, args.task)
    .map(foldOf)
    .filter((candidate) => carries(candidate).ok);
  const pinned = connection.api !== CONNECTION_API_AUTO;
  const offeredOthers = pinned ? others.filter((candidate) => candidate.api === selected.api) : others;
  const carrying = [...[first].filter((candidate) => carries(candidate).ok), ...offeredOthers];
  const chosen = carrying[0] ?? first;
  const requirement = carries(chosen);
  const {
    model,
    factsModel,
    features,
    route,
    extras,
    transport,
    record: foldedRecord,
    baseline: foldedBaseline,
    warnings: synthesisWarnings,
    declaredRoute,
    refused,
  } = chosen;
  // The served dtype is a stage of its own, restated into the record, so the explanation names the dtype a resolve hands
  // back and the stage that set it.
  const record = restate(foldedRecord, "served-dtype", {
    capability: withLocalLightEmbedDtype(
      valuesOf(foldedRecord),
      provider,
      declaredRoute?.capability?.embedding?.dtype ?? connection.declared?.embedding?.dtype,
      ctx.deps.localLight?.embedDtype,
    ),
  });
  const capability = valuesOf(record);
  const baseline = foldedBaseline === undefined ? undefined : withLocalLightEmbedDtype(foldedBaseline, provider, undefined, ctx.deps.localLight?.embedDtype);
  const modelServer = modelServerUrl(ctx, behaved, connection);
  const address = routeAddress(chosen, args.task, provider.id);
  const facts = explainOf(record);
  const promptCache = promptCacheOf(connection, capability);
  const resolved: Resolved<T> = {
    ...address,
    task: args.task,
    ownerId: connection.ownerId,
    connectionId: connection.id,
    providerId: provider.id,
    route,
    model,
    capability,
    facts,
    requirement,
    provider,
    credential,
    features,
    extras,
    transport,
    // The write gate admits parameters on an endpoint row only; this read holds the same line, so a vendor's server never
    // receives a field the user declared for their own, whatever reached the store.
    ...(connection.declared?.params === undefined || provider.auth !== "endpoint" ? {} : { serverParams: connection.declared.params }),
    allowBackground: connection.allowBackground,
    promptCache,
    factsModel,
    ...(refused !== undefined && refused.features.length > 0 ? { refusedOwnServerFeatures: refused } : {}),
    ...(modelServer === undefined ? {} : { modelServerUrl: modelServer }),
  };
  const own: OfferedRoute<T> = { ...address, route, model, factsModel, features, capability, facts, requirement, promptCache, extras, transport };
  const sliceOf = (candidate: (typeof others)[number]): OfferedRoute<T> => ({
    ...routeAddress(candidate, args.task, provider.id),
    route: candidate.route,
    model: candidate.model,
    factsModel: candidate.factsModel,
    features: candidate.features,
    capability: candidate.capability,
    facts: candidate.facts,
    requirement: carries(candidate),
    promptCache: promptCacheOf(connection, candidate.capability),
    extras: candidate.extras,
    transport: candidate.transport,
  });
  const routed = offering(resolved, carrying, { candidate: chosen, own }, sliceOf);
  const offered = pinned ? unpinning(routed, others.filter((candidate) => candidate.api !== selected.api).map(sliceOf)) : routed;
  const warnings: ScrubbedWarning[] = [...synthesisWarnings];
  if (!canFund(connection, args.task)) {
    warnings.push({
      code: WARNING_CODE.backgroundTaskDegraded,
      message: quotedText(`"${args.task}" is a background task and connection "${connection.label}" does not allow background work`, NO_PROVIDER_SECRETS),
    });
  }
  return { outcome: baseline === undefined ? { resolved: offered, warnings } : { resolved: offered, warnings, baseline }, route };
}

export async function resolveTask<T extends Task>(ctx: ResolverContext, args: ResolveArgs<T>): Promise<ResolveOutcome<T>> {
  requireActiveSignal(args.signal, RESOLUTION_ABORTED_MESSAGE);
  return (await abortableWait(resolveTaskFold(ctx, args, false), args.signal, RESOLUTION_ABORTED_MESSAGE)).outcome;
}

/** The capability pane's read: normal resolution plus the same loaded evidence folded without the row's
 * declaration. Kept separate so turn-time resolution does not synthesize an unused baseline. */
export async function resolveTaskWithBaseline(ctx: ResolverContext, args: ResolveArgs): Promise<CapabilityResolveOutcome> {
  requireActiveSignal(args.signal, RESOLUTION_ABORTED_MESSAGE);
  return (await abortableWait(resolveTaskFold(ctx, args, true), args.signal, RESOLUTION_ABORTED_MESSAGE)).outcome;
}

/** The SAME resolve, explained from the fact record the fold and every post-synthesis stage wrote, so the explanation
 *  cannot drift from the capability it explains. */
export interface ExplanationResolveOutcome extends ResolveOutcome {
  readonly explanation: CapabilityExplanation;
}

export async function resolveTaskExplanation(ctx: ResolverContext, args: ResolveArgs): Promise<ExplanationResolveOutcome> {
  requireActiveSignal(args.signal, RESOLUTION_ABORTED_MESSAGE);
  const { outcome, route } = await abortableWait(resolveTaskFold(ctx, args, false), args.signal, RESOLUTION_ABORTED_MESSAGE);
  const counting = planTokenCount(outcome.resolved);
  return {
    ...outcome,
    explanation: {
      model: outcome.resolved.model,
      capability: outcome.resolved.capability,
      countMechanism: counting.mechanism,
      unmeasured: counting.mechanism === "quad-chars" ? counting.unmeasured : [],
      route,
      facts: outcome.resolved.facts,
    },
  };
}
