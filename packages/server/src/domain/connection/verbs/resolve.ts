// verbs: resolve · availability · resolveChatCapability · resolvePresetPreview · capabilities — THIN DELEGATIONS to the runtime
// (inference program §3.3: "connection is the domain door; resolution executes in `@orb/inference`"). The one
// thing decided here is the PROJECTION: `resolveChatCapability` hands back the credential-free
// `ResolvedConnectionView`, never the `Resolved` a backend consumes.

import type {
  CachePolicyContext,
  CapabilityExplanation,
  CapabilityTarget,
  ResolveChatCapabilityParams,
  ResolvedConnectionView,
  RoutableTask,
  TokenizeResult,
} from "@orb/contracts/inference";
import { requireGenerationRead } from "@orb/contracts/inference";
import type { WordStatusResult } from "@orb/contracts/word-lists";
import type { Resolved, ResolveOutcome } from "@orb/inference";
import {
  cachePolicyContextOf,
  NoConnectionError,
  presetCarriageOf,
  presetRouteOf,
  resolveCachePolicy,
  responseReplaySupportedFor,
  statedOnConnection,
} from "@orb/inference";
import { getLog } from "#foundation/observability";
import { ConnectionNotFoundError, RoleModelUnsetError } from "../contract/errors.ts";
import type { TokenizeWordsParams } from "../contract/params.ts";
import type { ConnectionCapabilityView } from "../contract/results.ts";
import type { ConnectionContext, ConnectionService } from "../contract/service.ts";
import { fetchOwnedConnection } from "../persistence/connections.ts";
import { toResolvedView } from "../substrate/resolved-view.ts";

/** Resolve through the runtime without projecting away the executor's credential. */
export function createResolve(ctx: ConnectionContext): ConnectionService["resolve"] {
  return ctx.runtime.resolve;
}

export function createAvailability(ctx: ConnectionContext): ConnectionService["availability"] {
  return ctx.runtime.availability;
}

const CHAT_ROLE: CapabilityTarget = { kind: "role", task: "chat" };

/** The caller's own connection a capability target names: a role through the caller's bindings, a connection
 *  id only after the owner check that every id-taking verb here runs first (see `createCapabilities`). */
// The connection a role resolves to for its task.
async function resolveRole<T extends RoutableTask>(
  ctx: ConnectionContext,
  task: T,
  params: Pick<ResolveChatCapabilityParams, "principal"> & { readonly signal: AbortSignal },
): Promise<Resolved<T>> {
  try {
    return (await ctx.runtime.resolve({ task, principal: params.principal, signal: params.signal, reach: "full" })).resolved;
  } catch (error) {
    // A role read names no row, so its only no-row outcomes are an unbound role or a binding to a row that is gone; both
    // mean the role has no model, which the client says in its own words.
    if (error instanceof NoConnectionError) {
      throw new RoleModelUnsetError(task, { cause: error });
    }
    throw error;
  }
}

async function resolveChatTarget(
  ctx: ConnectionContext,
  params: ResolveChatCapabilityParams & { readonly signal: AbortSignal },
): Promise<ResolveOutcome["resolved"]> {
  const target = params.target ?? CHAT_ROLE;
  if (target.kind === "role") {
    return await resolveRole(ctx, target.task, params);
  }
  if ((await fetchOwnedConnection(ctx.db, params.principal.userId, target.connectionId)) === null) {
    throw new ConnectionNotFoundError(target.connectionId);
  }
  return (await ctx.runtime.resolve({ task: "chat", principal: params.principal, connectionId: target.connectionId, signal: params.signal, reach: "full" }))
    .resolved;
}

export function createResolveChatCapability(ctx: ConnectionContext): ConnectionService["resolveChatCapability"] {
  return async (params): Promise<ResolvedConnectionView> => toResolvedView(await resolveChatTarget(ctx, params));
}

/** The log event of an axis the addressed route refuses for a previewed preset. */
export const PRESET_AXIS_REFUSED_EVENT = "connection.presetPreview.axisRefused";

function cacheContextOf(resolved: Resolved): CachePolicyContext {
  return cachePolicyContextOf(resolved, responseReplaySupportedFor(resolved));
}

/** What the preset readout previews on the targeted connection: the route the selector would send the preset's next turn
 *  on, the params that turn carries, and what each control can do, the turn's own planners asked on every offered route. */
export function createResolvePresetPreview(ctx: ConnectionContext): ConnectionService["resolvePresetPreview"] {
  return async (params) => {
    const resolved = await resolveChatTarget(ctx, params);
    const cacheContext = cacheContextOf(resolved);
    const route = presetRouteOf(resolved, params.params, cacheContext);
    const { thinkingBudgetAddsToCap, outputCapRequired } = route.features;
    const { slopList } = params.params;
    const held = slopList === undefined ? new Set<string>() : await ctx.heldWordLists(params.principal.userId, [slopList]);
    const { carriage, refused } = presetCarriageOf(resolved, params.params, cacheContext, held);
    // The readout names a refused axis by its code alone; the planner's sentences say which setting the route cannot
    // spell, and they are operator copy.
    for (const { axis, codes, reasons } of refused) {
      getLog(ctx.logger).info(
        { event: PRESET_AXIS_REFUSED_EVENT, connectionId: resolved.connectionId, route: resolved.route, axis, codes, reasons },
        "preset preview: the route refuses an axis of this preset",
      );
    }
    return {
      route: { ...toResolvedView(route), cacheContext: cacheContextOf(route), features: { thinkingBudgetAddsToCap, outputCapRequired } },
      intent: statedOnConnection(params.params, resolved),
      carriage,
    };
  };
}

/** What each word tokenizes to on the targeted connection's server (the logit-bias editor's live display),
 *  through the runtime's cache. Only the token ids and pieces cross; never the credential. */
export function createTokenizeWords(ctx: ConnectionContext): ConnectionService["tokenizeWords"] {
  return async (params: TokenizeWordsParams): Promise<TokenizeResult> =>
    ctx.runtime.catalogs.tokenize(await resolveChatTarget(ctx, params), params.words, params.signal);
}

/** The status pane's read: the Chat role's connection by its label, and what a turn on it does with each entry. A role
 *  with no model answers with no connection and no entries, which the pane says in its own words. */
export function createWordStatus(ctx: ConnectionContext): ConnectionService["wordStatus"] {
  return async (params): Promise<WordStatusResult> => {
    let resolved: Resolved<"chat">;
    try {
      resolved = await resolveRole(ctx, "chat", params);
    } catch (error) {
      if (error instanceof RoleModelUnsetError) {
        return { connection: null, metered: false, antislop: false, entries: [] };
      }
      throw error;
    }
    // The row the role resolved to can be removed before this read; that is the same gone row the resolve refuses.
    const row = await fetchOwnedConnection(ctx.db, params.principal.userId, resolved.connectionId);
    if (row === null) {
      throw new ConnectionNotFoundError(resolved.connectionId);
    }
    // Each entry is read on the route a turn carrying it is sent on: the owner's Chat-role preset with the entries beside
    // its own words, through the same expansion and route choice a turn makes.
    const preset = await ctx.resolveChatRolePresetParams(params.principal.userId);
    const status = await ctx.runtime.catalogs.wordStatus(resolved, preset, params.entries, params.signal);
    return {
      connection: { label: row.label, model: row.model },
      metered: resolved.provider.metered,
      antislop: status.antislop,
      entries: [...status.entries],
    };
  };
}

export function createCapabilities(ctx: ConnectionContext): ConnectionService["capabilities"] {
  return async (params): Promise<ConnectionCapabilityView> => {
    // The OWNER BELT runs HERE, before the runtime read — the same pre-gate every other id-taking verb in
    // this domain runs (`diagnostics.ts::resolveRow`, `catalogs.ts::catalogModels`, `bindings.ts`). The
    // runtime holds its own belt (`@orb/inference` `ownedConnection` → `requireOwned`) and keeps it as
    // defense in depth, but it throws a `ProviderError`, which no domain class covers, so it reaches the
    // wire as a raw provider failure rather than this domain's curated 404. It USED TO answer "not yours"
    // and "no such row" differently — an existence oracle for a foreign id (caught by the transport
    // cross-tenant sweep); that belt now collapses both arms itself, so the two layers agree
    // and neither depends on the other for confidentiality. `ConnectionNotFoundError` is the domain's one
    // refusal for both, and it is what a client keys on.
    if ((await fetchOwnedConnection(ctx.db, params.principal.userId, params.connectionId)) === null) {
      throw new ConnectionNotFoundError(params.connectionId);
    }
    const read = await ctx.runtime.capabilities.for({
      connectionId: params.connectionId,
      principal: params.principal,
      signal: params.signal,
      reach: params.reach,
    });
    if (read.state === "no-server-url") {
      return read;
    }
    const cache = resolveCachePolicy({
      context: read.cacheContext,
      ...(read.capability.kind === "generation" ? { generation: requireGenerationRead(read) } : {}),
    });
    return {
      state: read.state,
      cache: cache.plan,
      cacheWarnings: cache.warnings,
      warnings: read.warnings,
      capability: read.capability,
      facts: read.facts,
      route: read.route,
      baseline: read.baseline,
      tasks: read.tasks,
      ...(read.behavedAs === undefined ? {} : { behavedAs: read.behavedAs }),
      ownServerFeatures: read.ownServerFeatures,
    };
  };
}

/** The resolver's own per-fact record for one task. The OWNER BELT runs here, before the runtime read, on the
 *  same rule `createCapabilities` follows: the runtime's own belt throws a `ProviderError` that is not this
 *  domain's curated 404, and `ConnectionNotFoundError` is what a client keys on. */
export function createResolveExplain(ctx: ConnectionContext): ConnectionService["explain"] {
  return async (params): Promise<CapabilityExplanation> => {
    if ((await fetchOwnedConnection(ctx.db, params.principal.userId, params.connectionId)) === null) {
      throw new ConnectionNotFoundError(params.connectionId);
    }
    return ctx.runtime.capabilities.explain({
      connectionId: params.connectionId,
      task: params.task,
      principal: params.principal,
      signal: params.signal,
    });
  };
}
