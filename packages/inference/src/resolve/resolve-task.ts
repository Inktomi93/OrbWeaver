// The resolver: `(task, principal, actor?, requires?)` → `Resolved<Task>`, in ONE fold, reading only the
// principal's own rows. The steps, in order and each with its refusal named:
//   1. the §7.1 binding fold (no row ⇒ `no-connection`, never a born default — F2/F16);
//   2. the connection row — it must be the FUNDER's (a binding that names a stranger's row is a domain bug,
//      refused and recorded, never served);
//   3. the provider row from the registry, read as the row's owner (a dropped plugin provider, or one none of
//      the owner's enabled installs contributes ⇒ `no-connection`); every FACT below reads `behaveAs`'s row
//      (a detecting row's server), while identity and the credential stay the registered row's;
//   4. the secret (by id, the funder's) and the catalog warm this provider's `catalog` strategy owns, so the kind a
//      server or catalog states is in hand before anything reads it;
//   5. the model's KIND: the row's `declared.kind` → the catalog row → curated → the task's own kind; then
//      `connectionTasks` decides whether this row may serve the task at all;
//   6. api coherence (data), the model key (`packages/inference/src/identity/model-key.ts`; no heal), then the evidence bundle → synthesis →
//      the endpoint posture floors → the features fold;
//   7. the requirement verdict and `canFund` — VERDICTS on the result, never throws.

import type { ResolvedSecret } from "@orb/contracts/credentials";
import type {
  AgentSdkModel,
  Capability,
  CapabilityExplanation,
  CatalogReader,
  ChatApi,
  DeclaredCapabilityPatch,
  DeclaredRoute,
  EndpointFeatures,
  FactSource,
  FactsReach,
  ModelInfoApi,
  ModelKind,
  ModelRetirement,
  ProviderDef,
  RequirementVerdict,
  ResolvedWarning,
  RouteKey,
  Task,
  UserConnection,
  Wire,
} from "@orb/contracts/inference";
import {
  canFund,
  catalogReaderOf,
  connectionTasks,
  declaredRouteKeyOf,
  declaredRouteOf,
  effectivePromptCache,
  modelIdSchema,
  requirementMet,
  routeBaseUrl,
  routeKeyOf,
  routeKeysOf,
  routeTasks,
  taskDef,
  WIRE_DEFS,
} from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { findModel, modelKeyOf } from "#identity";
import { googleModelId } from "../backends/google/model.ts";
import { abortableWait, RESOLUTION_ABORTED_MESSAGE, requireActiveSignal } from "../backends/http/abort-wait.ts";
import { resolveEmbedDtype } from "../backends/local-light/model-cache.ts";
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
import { curatedKind, curatedPricing, curatedRows } from "../capability/sources/curated/loader.ts";
import { measuredRows } from "../capability/sources/measured/loader.ts";
import { siblingFromOpenRouter } from "../capability/sources/sibling-route/openrouter.ts";
import { synthesizeCapability } from "../capability/synthesize.ts";
import type { ModelTasksRead } from "../contract/api.ts";
import type { AdvertisedStatement, Evidence, ServedWindow } from "../contract/capability.ts";
import type { Mirror } from "../contract/catalog.ts";
import { ProviderError } from "../contract/errors.ts";
import type { ConnectionTransport, OfferedRoute, OfferedRoutes, OwnServerRefusal, Resolved, UnpinnedRoutes } from "../contract/resolved.ts";
import type { EndpointModel } from "../contract/runtime.ts";
import type { ResolveArgs, ResolveOutcome, ResolverContext } from "../contract/task-resolution.ts";
import { planTokenCount } from "../plan/tokens.ts";
import { behaveAs, behavedFeatures, behavedServerFeatures, catalogUrl, detectionUrl, hydrateDetect, modelServerUrl, serverDetectUrl } from "./behave-as.ts";
import type { SelectedRoute } from "./coherence.ts";
import { selectRoute } from "./coherence.ts";
import { foldBindings } from "./precedence.ts";

export class NoConnectionError extends ProviderError {
  constructor(message: string) {
    super({ kind: "invalid", retryable: false, message });
    this.name = "NoConnectionError";
  }
}

/** The one definition of a resolve that ended in no usable row: no binding or no such row ({@link NoConnectionError}),
 *  or a row whose kind cannot serve the task (`forbidden`). Any other failure of a resolve is a fault, not an answer. */
export function isResolveRefusal(error: unknown): error is ProviderError {
  return error instanceof NoConnectionError || (error instanceof ProviderError && error.kind === "forbidden");
}

/** THE ONE refusal TEXT every id-taking belt in this package answers a foreign or absent connection id with —
 *  `connectionFor` below and `requireOwned`/`ownedConnection` in the package root. It is a single literal on
 *  purpose: the two FACTS it stands for ("that row is someone else's" and "there is no such row") must be one
 *  indistinguishable answer, or the pair is an existence oracle for any id a caller can type. The kind is
 *  already collapsed at both belts, but `invalid` is the one arm the transport lets carry its OWN message to
 *  the caller (`transport/trpc/error-mapping.ts`), so the WORDS are half of the answer — and sharing them
 *  across both belts also means a caller cannot tell which belt refused. The distinction survives INWARD, in
 *  the `securityEvent` the owner-mismatch arm records. Same rule, same wording as the domain door this backs:
 *  `domain/connection/contract/errors.ts::ConnectionNotFoundError`. */
export function connectionNotFoundMessage(connectionId: UserConnection["id"]): string {
  return `connection ${connectionId} not found`;
}

/** Which kind this row's model is — never guessed from the task alone when any evidence states one. */
function kindOf(
  ctx: ResolverContext,
  args: { readonly task: Task; readonly provider: ProviderDef; readonly connection: UserConnection; readonly includeDeclared?: boolean },
): ModelKind {
  return statedKind(ctx, args) ?? taskDef(args.task).kind;
}

/** The kind the evidence states: the row's declaration, the provider's catalog (read from the warmed mirror), the
 *  curated rows; `undefined` when none states one. */
function statedKind(
  ctx: ResolverContext,
  args: { readonly provider: ProviderDef; readonly connection: UserConnection; readonly includeDeclared?: boolean | undefined },
): ModelKind | undefined {
  const { provider, connection } = args;
  const reader = catalogReaderOf(provider);
  let catalogKind: ModelKind | undefined;
  if (reader === "openrouter") {
    catalogKind = ctx.openRouterCatalog.get()?.find((entry) => entry.id === connection.model)?.kind;
  } else if (KIND_LIST_READERS.has(reader)) {
    // Native discovery (Google's method list, a local server's model-info API) states a kind the generic list lacks.
    catalogKind = endpointEntryFor(ctx, { provider, connection, model: connection.model }).entry?.kind;
  }
  return (args.includeDeclared === false ? undefined : connection.declared?.kind) ?? catalogKind ?? curatedRouteKind(provider, connection.model);
}

/** The readers whose list the endpoint mirror holds. */
const ENDPOINT_LIST_READERS: ReadonlySet<CatalogReader> = new Set<CatalogReader>(["google", "openai-models", "anthropic"]);

/** The endpoint-mirror readers whose list can state a model's kind; the Anthropic list states none. */
const KIND_LIST_READERS: ReadonlySet<CatalogReader> = new Set<CatalogReader>(["google", "openai-models"]);

/** The curated kind for a model, asked on each of the row's routes in row order, before a route is chosen: a kind is
 *  read under every route the row speaks, never the first one alone. */
function curatedRouteKind(provider: ProviderDef, model: ModelId): ModelKind | undefined {
  for (const route of routeKeysOf(provider)) {
    const kind = curatedKind({ model, route });
    if (kind !== undefined) {
      return kind;
    }
  }
  return undefined;
}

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

/** The daemon catalog this row reads: its owner's, for the row's own key, the one its warm fills. */
function agentSdkCatalogOf(ctx: ResolverContext, provider: ProviderDef, connection: UserConnection): Mirror<AgentSdkModel[]> | undefined {
  return ctx.agentSdkCatalog({ ownerId: connection.ownerId, provider, credentialId: connection.credentialId });
}

/** The rows that catalog holds, or `null` when it holds none. */
function agentSdkRowsOf(ctx: ResolverContext, provider: ProviderDef, connection: UserConnection): AgentSdkModel[] | null {
  return agentSdkCatalogOf(ctx, provider, connection)?.get() ?? null;
}

/** The endpoint mirror's row for this connection's model, for the two readers whose list the mirror holds, beside
 *  whether a list was there to read: a cold mirror or a row with no endpoint list states `listRead: false` and no row. */
function endpointEntryFor(
  ctx: ResolverContext,
  { provider, connection, model }: { readonly provider: ProviderDef; readonly connection: UserConnection; readonly model: ModelId },
): { readonly entry: EndpointModel | undefined; readonly listRead: boolean } {
  const catalog = catalogReaderOf(provider);
  const baseUrl = ENDPOINT_LIST_READERS.has(catalog) ? catalogUrl(ctx, provider, connection) : null;
  if (baseUrl === null) {
    return { entry: undefined, listRead: false };
  }
  const catalogId = catalog === "google" ? googleModelId(model) : model;
  const reader = modelInfoApiOf(ctx, provider, connection);
  const list = ctx.endpointModels(baseUrl, reader, endpointMirrorTenant(connection)).get();
  return {
    entry: list === null ? undefined : findModel(list, catalogId),
    listRead: list !== null,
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

/** Whose list a row's endpoint mirror holds. A server that authenticates the caller may answer each credential with a
 *  different model list, so an authenticated row keeps its own mirror, named by the credential row's id (never the
 *  secret) or, for a row that authenticates only through its own headers, by the row. An anonymous server answers
 *  everyone alike, so its rows share one mirror (`null`). */
export function endpointMirrorTenant(connection: UserConnection): string | null {
  if (connection.credentialId !== null) {
    return connection.credentialId;
  }
  return Object.keys(connection.transport?.headers ?? {}).length > 0 ? connection.id : null;
}

/** The reader this row dials beside `/v1/models`: the folded `features.modelInfoApi` (wire ← registered row ←
 *  detected row ← declared), so the models mirror keys on the detected reader. */
export function modelInfoApiOf(ctx: Pick<ResolverContext, "detectedServer">, provider: ProviderDef, connection: UserConnection): ModelInfoApi | undefined {
  return behavedServerFeatures(provider, behaveAs(ctx, provider, connection), connection).modelInfoApi;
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

/** The id OpenRouter's catalog row says this model shares its facts with (a floating alias's target, a `:batch`
 *  variant's base), read off the row the connection names exactly: the alias is a statement about that served row.
 *  The advertised tier stays keyed on the connection's own id for the same reason. */
function catalogAliasOf(ctx: ResolverContext, provider: ProviderDef, model: ModelId): string | undefined {
  return catalogReaderOf(provider) === "openrouter" ? ctx.openRouterCatalog.get()?.find((entry) => entry.id === model)?.aliasOf : undefined;
}

/** The reach a read makes once it dials: the per-model probes run only for a full warm. */
type WarmReach = Exclude<FactsReach, "held">;

/** How far a facts read reaches, and the caller's abort: it stops this caller's wait on a shared warm, and the last
 *  waiter's abort ends that warm. */
interface FactsRead<R extends FactsReach = FactsReach> {
  readonly reach: R;
  readonly signal: AbortSignal;
}

// `modelTasks` takes no abort, so its warms join under a signal that never aborts and hold the warm until it settles.
const UNABORTED_READ: AbortSignal = new AbortController().signal;

async function warmFor(
  ctx: ResolverContext,
  { provider, connection, credential }: { readonly provider: ProviderDef; readonly connection: UserConnection; readonly credential: ResolvedSecret },
  reach: WarmReach,
  signal: AbortSignal,
): Promise<void> {
  if (provider.catalog === "builtin") {
    return;
  }
  const reader = catalogReaderOf(provider);
  if (reader === "agent-sdk") {
    await ctx.warmAgentSdk({ ownerId: connection.ownerId, credential, provider }, signal);
    return;
  }
  if (reader === "openrouter") {
    // A full warm also reads which upstreams serve the model, because the model-level row states their union.
    await ctx.warmOpenRouter(signal, reach === "full" ? connection.model : undefined);
    return;
  }
  await ctx.warmEndpoint(connection, provider, credential.secret, { modelProbes: reach === "full", signal });
}

async function connectionFor(ctx: ResolverContext, args: ResolveArgs): Promise<UserConnection> {
  const funder = args.principal.userId;
  let connectionId = args.connectionId ?? null;
  connectionId ??= await foldBindings(ctx.deps.bindings, { task: args.task, funder, ...(args.actor !== undefined ? { actor: args.actor } : {}) });
  if (connectionId === null) {
    throw new NoConnectionError(`no connection is bound for "${args.task}"`);
  }
  const connection = await ctx.deps.connections.get(connectionId);
  if (connection === null) {
    throw new NoConnectionError(connectionNotFoundMessage(connectionId));
  }
  if (connection.ownerId !== funder) {
    // A binding may only point at a row its derived owner holds — enforced at the writer verb; reaching here
    // is a domain bug, and serving it would spend a stranger's key. Refuse and record.
    ctx.deps.securityEvent?.("connection_owner_mismatch", { task: args.task, connectionId, funder, owner: connection.ownerId });
    // THE SAME TEXT the missing-row arm above throws, on purpose. `args.connectionId` is caller-supplied, so
    // "this row exists but is not yours" and "no such row" must be one indistinguishable answer or the pair is
    // an existence oracle — the `kind` was already collapsed (both are `NoConnectionError`), but `invalid`
    // carries its OWN message to the caller at the transport, so the message is half of the answer. The
    // distinction survives INWARD in the `securityEvent` above, which is where an operator wants it.
    throw new NoConnectionError(connectionNotFoundMessage(connectionId));
  }
  const preview = args.previewConnection;
  if (preview !== undefined && (preview.ownerId !== funder || preview.id !== connectionId)) {
    throw new NoConnectionError(connectionNotFoundMessage(connectionId));
  }
  return preview ?? connection.parse();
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
function routeRequirement(
  task: Task,
  candidate: { readonly capability: Capability; readonly wire: Wire; readonly features: EndpointFeatures; readonly listServes: boolean },
): RequirementVerdict {
  const base = withWireRequirement(requirementMet(candidate.capability, taskDef(task).requires), task, candidate.wire, candidate.features);
  return candidate.listServes ? base : { ok: false, missing: [...(base.ok ? [] : base.missing), "features.listGated"] };
}

/** The local-light encoder's deployment dtype is execution truth. An omitted declaration inherits that
 * truth (including a non-default deployment override); an explicit declaration must match or resolution
 * refuses before a writer, reader, or purge can act on a vector-space tag the encoder does not produce. */
function withLocalLightEmbedDtype(
  capability: Capability,
  provider: ProviderDef,
  declaredDtype: string | undefined,
  configuredDtype: string | undefined,
): Capability {
  if (!provider.routes.some((route) => WIRE_DEFS[route.wire].runtime === "in-process") || capability.kind !== "embedding") {
    return capability;
  }
  const servedDtype = resolveEmbedDtype(configuredDtype);
  if (declaredDtype !== undefined && declaredDtype !== servedDtype) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `local-light embedding dtype "${declaredDtype}" is not served by this deployment (served dtype: "${servedDtype}")`,
    });
  }
  return { ...capability, embedding: { ...capability.embedding, dtype: servedDtype } };
}

/** The warms that must land before any step reads provider facts: a detecting row's server probe, and Google's
 *  native catalog (its kind decides which tasks the row serves). Both need the credential, which is always the
 *  REGISTERED row's: its AAD binds the registered provider id, whatever the server turned out to be. `reached` is
 *  false when the detect probe found nothing answering at the URL, or when a `held` read asked for no dial at all. */
async function warmBeforeFacts(
  ctx: ResolverContext,
  provider: ProviderDef,
  connection: UserConnection,
  { reach, signal }: FactsRead,
): Promise<{ readonly behaved: ProviderDef; readonly earlyCredential: ResolvedSecret | null; readonly reached: boolean }> {
  const detectUrl = detectionUrl(provider, connection);
  if (reach === "held") {
    return { behaved: await heldFacts(ctx, provider, connection), earlyCredential: null, reached: false };
  }
  const kindFromList = catalogReaderOf(provider) === "google";
  if (!(kindFromList || detectUrl !== null)) {
    return { behaved: provider, earlyCredential: null, reached: true };
  }
  const earlyCredential = await ctx.deps.resolveCredential({ credentialId: connection.credentialId, ownerId: connection.ownerId, providerId: provider.id });
  const reached = detectUrl === null ? true : await ctx.warmDetect(connection, provider, { baseUrl: detectUrl, secret: earlyCredential.secret }, signal);
  const behaved = behaveAs(ctx, provider, connection);
  if (kindFromList) {
    await warmFor(ctx, { provider: behaved, connection, credential: earlyCredential }, reach, signal);
  }
  return { behaved, earlyCredential, reached };
}

/** Every warm a row's facts read, before any of them is read: the kind a server's catalog states decides which tasks
 *  the row serves, so the catalog lands first. */
async function warmFacts(
  ctx: ResolverContext,
  provider: ProviderDef,
  connection: UserConnection,
  read: FactsRead,
): Promise<{ readonly behaved: ProviderDef; readonly credential: ResolvedSecret }> {
  if (read.reach === "held") {
    return await warmedFacts(ctx, provider, connection, read);
  }
  // The sibling-route tier reads the router's persisted snapshot on every route, and a direct route never dials the
  // router, so a restarted process loads the snapshot here (a `held` read loads it in `heldFacts`).
  await ctx.openRouterCatalog.hydrate();
  return await ctx.oneFactsChange(async () => {
    // A fetch this warm joins reports to the warm that started it, which tells its readers when it ends, and that can be
    // before this warm does. The row reads what it held until the warm moves it, so it is a reader from the start.
    noteFactReader(ctx, provider, connection);
    const warmed = await warmedFacts(ctx, provider, connection, read);
    // After the warm and before its owners are told: a detect answer that names another server moves the row onto
    // another list, and the answers this warm brought tell this owner too.
    noteFactReader(ctx, provider, connection);
    return warmed;
  });
}

/** Record the row's owner as a reader of every mirror the row's facts read now, and of no other: its detect answers (the
 *  URL's, and the model's own server behind a proxy), its catalog, and the router's catalog, which the sibling-route
 *  tier reads on every route. */
function noteFactReader(ctx: ResolverContext, provider: ProviderDef, connection: UserConnection): void {
  const detectUrl = detectionUrl(provider, connection);
  const serverUrl = serverDetectUrl(ctx, provider, connection);
  const catalog = catalogMirrorOf(ctx, behaveAs(ctx, provider, connection), connection);
  ctx.readsFacts(connection, [
    ...(detectUrl === null ? [] : [ctx.detectedServer(detectUrl)]),
    ...(serverUrl === null || serverUrl === detectUrl ? [] : [ctx.detectedServer(serverUrl)]),
    ...(catalog === undefined ? [] : [catalog]),
    ctx.openRouterCatalog,
  ]);
}

/** The warms themselves, in the order a row's facts read them. */
async function warmedFacts(
  ctx: ResolverContext,
  provider: ProviderDef,
  connection: UserConnection,
  read: FactsRead,
): Promise<{ readonly behaved: ProviderDef; readonly credential: ResolvedSecret }> {
  const { reach, signal } = read;
  const { behaved, earlyCredential, reached } = await warmBeforeFacts(ctx, provider, connection, read);
  const credential =
    earlyCredential ?? (await ctx.deps.resolveCredential({ credentialId: connection.credentialId, ownerId: connection.ownerId, providerId: provider.id }));
  // A server that answered no detect probe will not answer its model list either; dialing it again only waits out
  // the same dead host a second time.
  if (catalogReaderOf(provider) !== "google" && reached && reach !== "held") {
    await warmFor(ctx, { provider: behaved, connection, credential }, reach, signal);
  }
  return { behaved, credential };
}

/** The mirror `warmFor` fills for this row, or `undefined` where no catalog is read (a builtin row's closed set). */
function catalogMirrorOf(ctx: ResolverContext, provider: ProviderDef, connection: UserConnection): Pick<Mirror<unknown>, "hydrate" | "key"> | undefined {
  if (provider.catalog === "builtin") {
    return;
  }
  const reader = catalogReaderOf(provider);
  if (reader === "agent-sdk") {
    return agentSdkCatalogOf(ctx, provider, connection);
  }
  if (reader === "openrouter") {
    return ctx.openRouterCatalog;
  }
  const baseUrl = catalogUrl(ctx, provider, connection);
  return baseUrl === null ? undefined : ctx.endpointModels(baseUrl, modelInfoApiOf(ctx, provider, connection), endpointMirrorTenant(connection));
}

/** The row whose facts a `held` read reads, with every mirror it reads loaded from its persisted snapshot (the
 *  router's catalog among them, which the sibling-route tier reads): what a warm would read first, so a restarted
 *  process agrees with the write that warms. Nothing is dialed. */
async function heldFacts(ctx: ResolverContext, provider: ProviderDef, connection: UserConnection): Promise<ProviderDef> {
  await hydrateDetect(ctx, provider, connection);
  const behaved = behaveAs(ctx, provider, connection);
  await catalogMirrorOf(ctx, behaved, connection)?.hydrate();
  await ctx.openRouterCatalog.hydrate();
  noteFactReader(ctx, provider, connection);
  return behaved;
}

/** Whether the held mirrors carry every fact a warm would read for this row's kind: the detect answer, the catalog,
 *  and, for a listed model a server's native API describes, that model's own probe. */
function kindFactsHeld(ctx: ResolverContext, registered: ProviderDef, behaved: ProviderDef, connection: UserConnection): boolean {
  const detectUrl = detectionUrl(registered, connection);
  if (detectUrl !== null && ctx.detectedServer(detectUrl).get() === null) {
    return false;
  }
  if (behaved.catalog === "builtin") {
    return true;
  }
  const catalog = catalogReaderOf(behaved);
  if (catalog === "openrouter") {
    return ctx.openRouterCatalog.get() !== null;
  }
  const baseUrl = catalogUrl(ctx, behaved, connection);
  if (!KIND_LIST_READERS.has(catalog) || baseUrl === null) {
    return true;
  }
  const reader = modelInfoApiOf(ctx, behaved, connection);
  if (ctx.endpointModels(baseUrl, reader, endpointMirrorTenant(connection)).get() === null) {
    return false;
  }
  const { entry } = endpointEntryFor(ctx, { provider: behaved, connection, model: connection.model });
  // Only a native reader's probe can state a kind, and only where the list did not.
  return entry === undefined || reader === undefined || entry.probed === true || entry.kind !== undefined;
}

/** The kind a row's model is, as the resolver will read it: the catalog warmed first as far as `reach` goes (`held`: only
 *  the facts already held, with no dial), then the declaration, the catalog and the curated rows. `undefined` when no
 *  evidence states one; the row's provider not being registered for its owner reads the same. The warm is shared by
 *  every caller joined onto it: this caller stops waiting on its own abort, and the warm ends once no caller waits. */
export async function discoveredKind(ctx: ResolverContext, connection: UserConnection, reach: FactsReach, signal: AbortSignal): Promise<ModelKind | undefined> {
  const provider = ctx.registry.get(connection.providerId, connection.ownerId);
  if (provider === undefined) {
    return;
  }
  const behaved =
    reach === "held"
      ? await heldFacts(ctx, provider, connection)
      : await abortableWait(warmedOrCached(ctx, provider, connection, { reach, signal }), signal, RESOLUTION_ABORTED_MESSAGE);
  return statedKind(ctx, { provider: behaved, connection });
}

// A kind read gathers evidence and never refuses: a revoked key or a server that does not answer leaves the facts the
// mirrors already hold, and the task that needs the key refuses with its own reason.
async function warmedOrCached(ctx: ResolverContext, provider: ProviderDef, connection: UserConnection, read: FactsRead<WarmReach>): Promise<ProviderDef> {
  // a failed warm leaves the kind read on the cached facts; the task that needs the row runs the same uncaught `warmFacts` in `resolveTaskFold`, which throws the failure to its caller. Ends if a caller needs the kind read to refuse.
  try {
    return (await warmFacts(ctx, provider, connection, read)).behaved;
  } catch {
    return behaveAs(ctx, provider, connection);
  }
}

/** The (route, api) endpoints this task may be tried on beyond the one already chosen: each api of each route that
 *  SERVES the task, in row order, so two routes of one api on different paths are two endpoints. A route whose `serves`
 *  excludes the task is not a candidate, however capable its cell looks: the row's own task ceiling outranks the facts.
 *  A kind no chat api reaches has none. */
function alternativeRoutes(provider: ProviderDef, chosen: SelectedRoute, task: Task): readonly SelectedRoute[] {
  if (chosen.api === null) {
    return [];
  }
  return provider.routes
    .filter((route) => routeTasks(route).includes(task))
    .flatMap((route) => route.apis.map((api) => ({ route, api })))
    .filter((slot) => slot.route !== chosen.route || slot.api !== chosen.api);
}

/** `resolved` offering every route that carries its task, in row order: the chosen one as the resolved fields describe
 *  it, every other through `sliceOf`. One route is no choice, so it offers none. */
function offering<C, R extends Resolved>(resolved: R, carrying: readonly C[], chosen: C, sliceOf: (candidate: C) => OfferedRoute): R {
  const { wire, dialect, api, route, baseUrl, model, factsModel, features, capability, facts, requirement, promptCache, extras, transport } = resolved;
  const own: OfferedRoute = { wire, dialect, api, route, baseUrl, model, factsModel, features, capability, facts, requirement, promptCache, extras, transport };
  const [first, second, ...rest] = carrying.map((candidate) => (candidate === chosen ? own : sliceOf(candidate)));
  if (first === undefined || second === undefined) {
    return resolved;
  }
  const routes: OfferedRoutes = [first, second, ...rest];
  return { ...resolved, routes };
}

/** A pinned `resolved` carrying its row's carrying routes of other apis, in row order. None is no offer, so it carries
 *  none. */
function unpinning<R extends Resolved>(resolved: R, others: readonly OfferedRoute[]): R {
  const [first, ...rest] = others;
  if (first === undefined) {
    return resolved;
  }
  const unpinnedRoutes: UnpinnedRoutes = [first, ...rest];
  return { ...resolved, unpinnedRoutes };
}

/** The connection's prompt-cache settings on a route whose model folded to `capability`. */
function promptCacheOf(connection: UserConnection, capability: Capability): Resolved["promptCache"] {
  return effectivePromptCache(
    connection.promptCache,
    capability.kind === "generation" ? capability.generation.turns?.promptCacheDefaultEnabled : undefined,
    capability.kind === "generation" ? capability.generation.turns?.fixedCacheTtl : undefined,
  );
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

function connectionCapability(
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

/** Model-supported tasks from the same capability fold as execution, without opening credentials on a cached read. */
export async function modelTasks(ctx: ResolverContext, connection: UserConnection, read: ModelTasksRead): Promise<readonly Task[]> {
  const provider = ctx.registry.get(connection.providerId, connection.ownerId);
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
  const kind = (!held && read.reach === "held" ? read.coldAs : undefined) ?? statedKind(ctx, { provider: behaved, connection }) ?? "generation";
  // The ceiling is the REGISTERED row's, not the detected server's: detection states facts, never the tasks a
  // deployment's row declares it serves.
  const tasks = connectionTasks(provider, kind);
  if (tasks.length === 0) {
    return [];
  }
  // A task the selected route cannot carry may still ride another route of the row, as a resolve would send it: any
  // route on `auto`, and on a pin only the pinned api's routes, which is all a resolve offers.
  const selected = selectRoute(provider, connection, kind);
  const sendable = (slot: SelectedRoute): boolean => connection.api === "auto" || slot.api === selected.api;
  // Each task lists its own alternatives as fresh slots, so a fold is kept by its route and api.
  const folds = new Map<string, ReturnType<typeof connectionCapability>>();
  const foldOf = (slot: SelectedRoute): ReturnType<typeof connectionCapability> => {
    const key = `${String(provider.routes.indexOf(slot.route))}:${slot.api ?? ""}`;
    const folded = folds.get(key) ?? connectionCapability(ctx, { provider, behaved, connection, kind, slot });
    folds.set(key, folded);
    return folded;
  };
  return tasks.filter((task) =>
    [selected, ...alternativeRoutes(provider, selected, task).filter(sendable)].some((slot) => routeRequirement(task, foldOf(slot)).ok),
  );
}

/** The shutdown the held model list announces for this row's model, read from the same held mirrors as
 *  {@link modelTasks}: nothing is dialed and no credential opens, so a list of connections asks it once per row. */
export async function modelRetirement(ctx: ResolverContext, connection: UserConnection): Promise<ModelRetirement | undefined> {
  const provider = ctx.registry.get(connection.providerId, connection.ownerId);
  if (provider === undefined) {
    return;
  }
  const behaved = await heldFacts(ctx, provider, connection);
  if (catalogReaderOf(behaved) === "openrouter") {
    return ctx.openRouterCatalog.get()?.find((entry) => entry.id === connection.model)?.retirement;
  }
  return endpointEntryFor(ctx, { provider: behaved, connection, model: connection.model }).entry?.retirement;
}

interface CapabilityResolveOutcome<T extends Task = Task> extends ResolveOutcome<T> {
  readonly baseline: Capability;
}

/** A resolve beside the key of the route the winning fold read, which only the explanation reads. */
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
  // Read as the connection's owner, so a row saved on a plugin provider stops resolving once none of that
  // owner's enabled installs contributes it (D147) — the same answer as an unregistered id.
  const provider = ctx.registry.get(connection.providerId, connection.ownerId);
  if (provider === undefined) {
    throw new NoConnectionError(
      `provider "${connection.providerId}" is not registered (a plugin provider reads no-connection unless one of the owner's enabled plugins contributes it)`,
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
    throw new ProviderError({
      kind: "forbidden",
      retryable: false,
      message: `connection "${connection.label}" (${provider.id}, ${kind}) cannot serve "${args.task}"`,
    });
  }
  const foldOf = (slot: SelectedRoute): ReturnType<typeof connectionCapability> =>
    connectionCapability(ctx, { provider, behaved, connection, kind, baselineKind, slot });
  const carries = (candidate: ReturnType<typeof foldOf>): RequirementVerdict => routeRequirement(args.task, candidate);
  const selected = selectRoute(provider, connection, kind);
  const first = foldOf(selected);
  // On `auto`, every route that serves the task and meets its requirement is offered, in row order, and each turn is
  // composed on them in that order (`route/select.ts`); the trigger is the TASK'S requirement, whatever it names — a
  // missing tool surface, a window, an input modality. With none carrying, the first route stands and the requirement
  // verdict says why. A PINNED connection names an api, not a route (decision 3): it offers every carrying route of that
  // api, in row order, so two paths of one api (a plain base and its /beta) stay one pin. Its row's carrying routes of
  // other apis fold too, never to send on, only so a turn the pin cannot compose can say whether `auto` would carry it.
  // A kind no chat api reaches has one route, the one serving its task. Each candidate folds its own record, so the
  // explanation reads the attempts of the route the resolved fields describe and never another's.
  const others = alternativeRoutes(provider, selected, args.task)
    .map(foldOf)
    .filter((candidate) => carries(candidate).ok);
  const pinned = connection.api !== "auto";
  const offeredOthers = pinned ? others.filter((candidate) => candidate.api === selected.api) : others;
  const carrying = [...[first].filter((candidate) => carries(candidate).ok), ...offeredOthers];
  const chosen = carrying[0] ?? first;
  const requirement = carries(chosen);
  const {
    wire,
    dialect,
    api,
    model,
    factsModel,
    features,
    route,
    baseUrl,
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
  const resolved: Resolved<T> = {
    task: args.task,
    ownerId: connection.ownerId,
    connectionId: connection.id,
    providerId: provider.id,
    wire,
    dialect,
    api,
    route,
    model,
    capability,
    facts: explainOf(record),
    requirement,
    provider,
    credential,
    baseUrl,
    features,
    extras,
    transport,
    allowBackground: connection.allowBackground,
    promptCache: promptCacheOf(connection, capability),
    factsModel,
    ...(refused !== undefined && refused.features.length > 0 ? { refusedOwnServerFeatures: refused } : {}),
    ...(modelServer === undefined ? {} : { modelServerUrl: modelServer }),
  };
  const sliceOf = (candidate: (typeof others)[number]): OfferedRoute => ({
    wire: candidate.wire,
    dialect: candidate.dialect,
    api: candidate.api,
    route: candidate.route,
    baseUrl: candidate.baseUrl,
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
  const routed = offering(resolved, carrying, chosen, sliceOf);
  const offered = pinned ? unpinning(routed, others.filter((candidate) => candidate.api !== selected.api).map(sliceOf)) : routed;
  const warnings: ResolvedWarning[] = [...synthesisWarnings];
  if (!canFund(connection, args.task)) {
    warnings.push({
      code: "background_task_degraded",
      message: `"${args.task}" is a background task and connection "${connection.label}" does not allow background work`,
    });
  }
  return { outcome: baseline === undefined ? { resolved: offered, warnings } : { resolved: offered, warnings, baseline }, route };
}

export async function resolveTask<T extends Task>(ctx: ResolverContext, args: ResolveArgs<T>): Promise<ResolveOutcome<T>> {
  requireActiveSignal(args.signal);
  return (await abortableWait(resolveTaskFold(ctx, args, false), args.signal, RESOLUTION_ABORTED_MESSAGE)).outcome;
}

/** The capability pane's read: normal resolution plus the same loaded evidence folded without the row's
 * declaration. Kept separate so turn-time resolution does not synthesize an unused baseline. */
export async function resolveTaskWithBaseline(ctx: ResolverContext, args: ResolveArgs): Promise<CapabilityResolveOutcome> {
  requireActiveSignal(args.signal);
  return (await abortableWait(resolveTaskFold(ctx, args, true), args.signal, RESOLUTION_ABORTED_MESSAGE)).outcome;
}

/** The SAME resolve, explained from the fact record the fold and every post-synthesis stage wrote, so the explanation
 *  cannot drift from the capability it explains. */
export interface ExplanationResolveOutcome extends ResolveOutcome {
  readonly explanation: CapabilityExplanation;
}

export async function resolveTaskExplanation(ctx: ResolverContext, args: ResolveArgs): Promise<ExplanationResolveOutcome> {
  requireActiveSignal(args.signal);
  const { outcome, route } = await abortableWait(resolveTaskFold(ctx, args, false), args.signal, RESOLUTION_ABORTED_MESSAGE);
  return {
    ...outcome,
    explanation: {
      task: outcome.resolved.task,
      model: outcome.resolved.model,
      capability: outcome.resolved.capability,
      countMechanism: planTokenCount(outcome.resolved).mechanism,
      route,
      facts: outcome.resolved.facts,
    },
  };
}
