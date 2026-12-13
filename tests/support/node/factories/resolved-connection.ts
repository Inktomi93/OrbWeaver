// Resolved-connection fixtures; reusable capability defaults live in the ISO builder home.

import type { ResolvedSecret } from "@orb/contracts/credentials";
import { userIdSchema } from "@orb/contracts/identity";
import type {
  CachePolicy,
  Capability,
  CapabilityFacts,
  GenerationCapability,
  ProviderId,
  ResolvedCacheConnectionView,
  ResolvedConnectionView,
  Task,
  TranscriptChatApi,
  WiresServing,
} from "@orb/contracts/inference";
import {
  builtinProvider,
  CUSTOM_OPENAI_PROVIDER_ID,
  DIALECT,
  describeRoute,
  foldRouteFeatures,
  modelIdSchema,
  primaryRoute,
  providerDialect,
  providerWire,
  requirementMet,
  routeBaseUrl,
  routeKeyOf,
  SHIPPED_PROMPT_CACHE,
  taskDef,
} from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import type { UserConnectionId, UserId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import type { SessionWire } from "../../../../packages/inference/src/contract/chat.ts";
import { holdsSession, holdsTranscript } from "../../../../packages/inference/src/contract/chat.ts";
import type { AddressOn, OfferedRoute, OfferedRoutes, ResolvedBase, UnpinnedRoutes } from "../../../../packages/inference/src/contract/resolved.ts";
import { routeAddress } from "../../../../packages/inference/src/resolve/route-address.ts";
import { createSeededIds } from "../../iso/ids.ts";
import { makeCapability, makeCapabilityFacts, makeGenerationCapability } from "../../iso/inference-capability.ts";

// The product's own arm tests, so a suite that builds or reads a chat request takes the arm the connection's protocol reads.
export { carriesHistory, holdsSession } from "../../../../packages/inference/src/contract/chat.ts";

const viewIds = createIdSource(createSeededIds().next);

/** The default keyless endpoint provider a test connection resolves through. */
export const TEST_PROVIDER_ID = CUSTOM_OPENAI_PROVIDER_ID;
export const TEST_BASE_URL = "http://127.0.0.1:8703/v1";
export const TEST_OWNER_ID: UserId = userIdSchema.parse("user_test_owner");
/**
 * The connection id every fake `roleClients` bundle resolves to.
 *
 * THIS IS A PURE CONST AND IT SEEDS NOTHING — deliberately. Any harness that drives the REAL embeddings write
 * path must ALSO seed the `user_connections` row this points at: `embed_generations.connection_id` FKs it
 * (`packages/server/src/domain/embeddings/persistence/generation.ts`), so without the row the generation insert
 * fails the FK and the suite goes red — or worse, quietly green where the caller records a partial failure as
 * data. The row's seeder is NOT here because this module is imported by BROWSER-world CT stories —
 * a `@orb/db` import would drag the
 * node-only db package into the CT bundle.
 */
export const TEST_CONNECTION_ID: UserConnectionId = viewIds.typeId(ID_PREFIX.userConnection);

// The address fields (wire, api, dialect, server URL) are not overridable: they come from the provider row through the
// resolver's own narrowing, so a fixture connection cannot pair a wire with an api or URL the resolver would refuse.
export interface MakeResolvedOverrides<T extends Task> extends Partial<Omit<ResolvedBase<T>, "task" | "capability" | "facts" | "providerId" | "credential">> {
  readonly task?: T | undefined;
  /** A built-in registry id (the row is looked up; the brand is applied here). */
  readonly providerId?: ProviderId | undefined;
  /** The chat-shaped capability (a shorthand for `capability: { kind: "generation", generation }`). */
  readonly generation?: Partial<GenerationCapability> | undefined;
  readonly capability?: Capability | undefined;
  /** The facts beside `capability`; absent, every leaf off its kind floor reads as stated. */
  readonly facts?: CapabilityFacts | undefined;
}

function resolvedFields<T extends Task>(
  task: T,
  overrides: MakeResolvedOverrides<T> = {},
): Omit<ResolvedBase<T>, "credential"> & AddressOn<WiresServing<T>, T> {
  const providerId = overrides.providerId ?? TEST_PROVIDER_ID;
  const provider = overrides.provider ?? builtinProvider(providerId);
  if (provider === undefined) {
    throw new Error(`makeResolved: no built-in provider "${providerId}"`);
  }
  const capability = overrides.capability ?? makeCapability(makeGenerationCapability(overrides.generation));
  const { generation: _generation, capability: _capability, facts, task: _task, providerId: _providerId, ...rest } = overrides;
  const route = primaryRoute(provider);
  const api = route.apis[0] ?? null;
  const features = foldRouteFeatures(api, provider.features, route.features);
  const folded = {
    wire: providerWire(provider),
    api,
    dialect: providerDialect(provider) ?? DIALECT.openaiCompatible,
    baseUrl: routeBaseUrl(provider.baseUrl ?? (provider.auth === "endpoint" ? TEST_BASE_URL : null), route.path),
  };
  return {
    ...routeAddress(folded, task, provider.id),
    task,
    ownerId: TEST_OWNER_ID,
    connectionId: TEST_CONNECTION_ID,
    providerId: provider.id,
    route: routeKeyOf({ provider: provider.id, wire: route.wire, api, path: route.path, features }),
    model: modelIdSchema.parse("test-model"),
    capability,
    facts: facts ?? makeCapabilityFacts(capability),
    requirement: requirementMet(capability, taskDef(task).requires),
    provider,
    features,
    extras: null,
    transport: null,
    allowBackground: false,
    promptCache: SHIPPED_PROMPT_CACHE,
    factsModel: rest.model ?? modelIdSchema.parse("test-model"),
    ...rest,
  };
}

/** A resolved connection consumes authority produced by the caller's credential owner. */
export function makeResolved(overrides: MakeResolvedOverrides<"chat"> & { readonly credential: ResolvedSecret }): Resolved<"chat">;
export function makeResolved<T extends Task>(overrides: MakeResolvedOverrides<T> & { readonly task: T; readonly credential: ResolvedSecret }): Resolved<T>;
export function makeResolved(overrides: MakeResolvedOverrides<Task> & { readonly credential: ResolvedSecret }): Resolved {
  const { credential, ...fields } = overrides;
  return { ...resolvedFields(fields.task ?? "chat", fields), credential };
}

/** The connection re-addressed for `task`, every route through the resolver's own narrowing: a route that cannot
 *  carry the task is refused as the resolver refuses it. */
export function resolvedFor<T extends Task>(resolved: Resolved, task: T): Resolved<T> {
  const { routes, unpinnedRoutes, ...base } = resolved;
  const onTask = (route: OfferedRoute): OfferedRoute<T> => ({ ...route, ...routeAddress(route, task, resolved.providerId) });
  const offered = (all: OfferedRoutes): OfferedRoutes<T> => {
    const [first, second, ...rest] = all;
    return [onTask(first), onTask(second), ...rest.map(onTask)];
  };
  const unpinned = (all: UnpinnedRoutes): UnpinnedRoutes<T> => {
    const [first, ...rest] = all;
    return [onTask(first), ...rest.map(onTask)];
  };
  return {
    ...base,
    ...routeAddress(resolved, task, resolved.providerId),
    task,
    ...(routes === undefined ? {} : { routes: offered(routes) }),
    ...(unpinnedRoutes === undefined ? {} : { unpinnedRoutes: unpinned(unpinnedRoutes) }),
  };
}

/** The connection, narrowed by the product's own arm test to a protocol that takes the whole transcript; a session
 *  protocol's connection is refused, since a history request cannot ride it. */
export function transcriptConnection<C extends Resolved>(connection: C): Exclude<C, { readonly wire: SessionWire }> & { readonly api: TranscriptChatApi } {
  if (!holdsTranscript(connection)) {
    throw new Error(`a history request cannot ride the ${describeRoute(connection.route)} route, whose protocol does not take the transcript`);
  }
  return connection;
}

/** The connection, narrowed by the product's own arm test to a protocol whose runtime holds the session; any other
 *  connection is refused, since a prompt request cannot ride it. */
export function sessionConnection<C extends Resolved>(connection: C): Extract<C, { readonly wire: SessionWire }> {
  if (!holdsSession(connection)) {
    throw new Error(`a prompt request cannot ride the ${describeRoute(connection.route)} route, whose protocol does not hold the session`);
  }
  return connection;
}

/** A credential-free snapshot; an explicit connection id links it to another supplied fixture. */
export function makeResolvedView(overrides: Partial<ResolvedConnectionView> = {}): ResolvedConnectionView {
  const { task, providerId, wire, api, route, model, capability, requirement } = resolvedFields("chat");
  const view = { task, connectionId: viewIds.typeId(ID_PREFIX.userConnection), providerId, wire, api, route, model, capability, requirement, ...overrides };
  return { ...view, facts: overrides.facts ?? makeCapabilityFacts(view.capability) };
}

/** The internal cache read port extends the unchanged public view fixture. */
export function makeResolvedCacheView(overrides: Partial<ResolvedCacheConnectionView> = {}): ResolvedCacheConnectionView {
  const { cacheContext, features, ...base } = overrides;
  const view = makeResolvedView(base);
  const { thinkingBudgetAddsToCap, outputCapRequired } = resolvedFields("chat").features;
  return {
    ...view,
    features: features ?? { thinkingBudgetAddsToCap, outputCapRequired },
    cacheContext: cacheContext ?? {
      promptSettings: SHIPPED_PROMPT_CACHE,
      responseReplaySupported: false,
      configuredReplay: {},
      configuredRetention: { owned: false, value: null },
    },
  };
}

/** Neutral applied-control fixture; no provider hit or upstream disable is fabricated. */
export function makeCachePolicy(overrides: Partial<CachePolicy> = {}): CachePolicy {
  return {
    prefix: { action: "none", format: null, ttl: null, cacheSystem: false, historyDepth: null },
    implicit: { supported: null, disableApplied: false, minimumRetentionSeconds: null, refreshOnHit: null, retention: null },
    replay: { supported: false, enabled: false, ttlSeconds: null, refresh: false },
    ...overrides,
  };
}

/** The read a capability answer carries, for a row the case gave a server URL; the other state fails the case here, by
 *  name, rather than at a later property read. */
export function capabilityReadOf<A extends { readonly state: string }>(answer: A): Extract<A, { readonly state: "read" }> {
  if (!isRead(answer)) {
    throw new Error(`expected a capability read, got the ${answer.state} state`);
  }
  return answer;
}

function isRead<A extends { readonly state: string }>(answer: A): answer is Extract<A, { readonly state: "read" }> {
  return answer.state === "read";
}
