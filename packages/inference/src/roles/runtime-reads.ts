// The runtime's id-taking and catalog reads: the owner check every id-taking read answers through, the capability read,
// the operator's catalog refresh, the token reads and the picker's availability list.

import type {
  CapabilityExplanation,
  CatalogReader,
  CatalogRefreshOutcome,
  ModelCatalogEntry,
  ProviderAvailability,
  ProviderDef,
  ProviderId,
  TokenizeResult,
  UserConnection,
} from "@orb/contracts/inference";
import { catalogReaderOf, connectionNotFoundMessage, providerWire } from "@orb/contracts/inference";
import type { WordStatus } from "@orb/contracts/word-lists";
import type { UserId } from "@orb/kit/ids";
import { cachePolicyContextOf, NO_PROVIDER_SECRETS, quotedText, responseReplaySupportedFor } from "#backends/http";
import { measureTokensFor, TOKENIZER_GATE_REASONS, tokenTargetOf, wordStatusOf } from "#backends/openai-compat";
import { builtinCatalog, DEFAULT_MODEL_KIND, refreshOutcomeOf, whileLoaded } from "#catalog";
import { ownText } from "#contract";
import { connectionTasks, NoServerUrlError } from "#resolve";
import { sharedCatalogDial } from "#src/contract/catalog-dial.ts";
import type { CapabilityAnswer, InferenceRuntime } from "../contract/api.ts";
import { ProviderError } from "../contract/errors.ts";
import type { ProviderRegistry } from "../contract/registry.ts";
import type { InferenceDeps } from "../contract/runtime.ts";
import type { ResolveOutcome, ResolverContext } from "../contract/task-resolution.ts";
import { passageCounterOf, planTokenCount } from "../plan/tokens.ts";
import { wordRowOf } from "../plan/words.ts";
import {
  behavedRow,
  connectionRow,
  discoveredKind,
  modelTasks,
  ownServerFeaturesOffered,
  resolveTaskExplanation,
  resolveTaskWithBaseline,
  unbuiltCause,
} from "../resolve/index.ts";
import type { BuiltBackends } from "./backends.ts";
import type { CatalogMirrors } from "./catalog-mirrors.ts";
import type { CatalogWarms } from "./catalog-warms.ts";
import { BREAKERS_AS_WRITTEN, chatTurnAsk, NO_TOOLS } from "./turn-ask.ts";
import { turnRouteOf } from "./turn-route.ts";
import { wordedIntent } from "./words.ts";

// The catalog refresh is the operator's own action, which no caller's abort ends.
const REFRESH_SIGNAL: AbortSignal = new AbortController().signal;

/** A saved connection the caller owns, parsed; any other id answers the one not-found refusal. */
export type OwnedConnectionRead = (connectionId: UserConnection["id"], ownerId: UserId) => Promise<UserConnection>;

function requireProvider(provider: ProviderDef | undefined, providerId: ProviderId): ProviderDef {
  if (provider === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`provider "${providerId}" is not registered` });
  }
  return provider;
}

// The refusal an id-taking runtime read answers with when the row is not the caller's, a stranger's row or no row at
// all. Both answers are identical in kind and text (`connectionNotFoundMessage` states why), and this check
// must never answer more precisely than the domain door it backs
// (`packages/server/src/domain/connection/contract/errors.ts`). It records no `securityEvent`, unlike the resolver's
// owner check: that one records a binding naming a stranger's row, a domain bug no caller can provoke, while this id
// arrives from the caller, so recording it would let an authenticated stranger fill the security log by typing ids.
function connectionNotFound(connectionId: UserConnection["id"]): ProviderError {
  return new ProviderError({ kind: "invalid", retryable: false, message: connectionNotFoundMessage(connectionId, ownText) });
}

export function ownedConnectionRead(deps: InferenceDeps): OwnedConnectionRead {
  return async (connectionId, ownerId) => {
    const connection = await deps.connections.get(connectionId);
    if (connection === null || connection.ownerId !== ownerId) {
      throw connectionNotFound(connectionId);
    }
    return connection.parse();
  };
}

export function modelKindRead(ctx: ResolverContext): InferenceRuntime["modelKind"] {
  return async (connection, signal) => (await discoveredKind(ctx, connection, "full", signal)) ?? DEFAULT_MODEL_KIND;
}

export function capabilityReads(ctx: ResolverContext, ownedConnection: OwnedConnectionRead): InferenceRuntime["capabilities"] {
  return {
    for: async ({ connectionId, principal, signal, reach }): Promise<CapabilityAnswer> => {
      const connection = await ownedConnection(connectionId, principal.userId);
      const provider = requireProvider(connectionRow(ctx.registry, connection), connection.providerId);
      // The same discovered kind the resolve below reads, so the task it picks is one the row serves.
      const kind = (await discoveredKind(ctx, connection, reach, signal)) ?? DEFAULT_MODEL_KIND;
      // The ceiling is the registered row's; the detected server states facts, never what the row serves.
      const tasks = connectionTasks(provider, kind);
      const task = tasks[0];
      if (task === undefined) {
        throw new ProviderError({
          kind: "forbidden",
          retryable: false,
          message: ownText`connection "${quotedText(connection.label, NO_PROVIDER_SECRETS)}" (${provider.id}, ${kind}) serves no task`,
        });
      }
      const outcome = await resolveTaskWithBaseline(ctx, { task, principal, connectionId, signal, reach }).catch((error: unknown) => {
        // A row with no server URL is that row's own state, which the editor shows; every other refusal stays one.
        if (error instanceof NoServerUrlError) {
          return null;
        }
        throw error;
      });
      if (outcome === null) {
        return { state: "no-server-url" };
      }
      const behaved = behavedRow(ctx, provider, connection);
      return {
        state: "read",
        capability: outcome.resolved.capability,
        facts: outcome.resolved.facts,
        cacheContext: cachePolicyContextOf(outcome.resolved, responseReplaySupportedFor(outcome.resolved)),
        route: outcome.resolved.route,
        baseline: outcome.baseline,
        warnings: outcome.warnings,
        tasks: await modelTasks(ctx, connection, { reach: "held" }),
        ...(behaved.source === null ? {} : { behavedAs: { source: behaved.source, providerId: behaved.row.id } }),
        ownServerFeatures: ownServerFeaturesOffered(outcome.resolved),
      };
    },
    explain: async ({ connectionId, task, principal, signal }): Promise<CapabilityExplanation> => {
      await ownedConnection(connectionId, principal.userId);
      return (await resolveTaskExplanation(ctx, { task, principal, connectionId, signal, reach: "full" })).explanation;
    },
  };
}

export function builtinCatalogRead(registry: ProviderRegistry): InferenceRuntime["catalogs"]["builtin"] {
  return (providerId, viewer): readonly ModelCatalogEntry[] | null => {
    const provider = requireProvider(registry.get(providerId, viewer), providerId);
    return provider.catalog === "builtin" ? builtinCatalog(provider) : null;
  };
}

export function catalogRefresh(registry: ProviderRegistry, mirrors: CatalogMirrors, warms: CatalogWarms): InferenceRuntime["catalogs"]["refresh"] {
  // A fixed URL names its mirrors across every reader; an endpoint provider has no fixed URL, so every connection's own
  // mirror is invalidated.
  const endpointRefresh = async (provider: ProviderDef): Promise<CatalogRefreshOutcome> => {
    await mirrors.invalidateEndpointMirrors(provider.baseUrl);
    return { state: "cleared" };
  };
  // Each reader's forced refresh. Total over the readers, so a new one fails `tsc` until it says what a refresh drops.
  const refreshes: Readonly<Record<CatalogReader, (provider: ProviderDef) => Promise<CatalogRefreshOutcome>>> = {
    openrouter: async () => {
      mirrors.openRouterCatalog.invalidate();
      return refreshOutcomeOf(await warms.warmOpenRouterCatalog(REFRESH_SIGNAL));
    },
    "agent-sdk": async () => {
      await mirrors.clearAgentSdkCatalogs();
      return { state: "cleared" };
    },
    google: endpointRefresh,
    "openai-models": endpointRefresh,
    anthropic: endpointRefresh,
    none: endpointRefresh,
  };
  return async (providerId): Promise<CatalogRefreshOutcome> => {
    const provider = requireProvider(registry.deploymentRow(providerId), providerId);
    return await refreshes[catalogReaderOf(provider)](provider);
  };
}

export function tokenReads(
  deps: InferenceDeps,
  built: BuiltBackends,
  warms: CatalogWarms,
): Pick<InferenceRuntime["catalogs"], "passageCounter" | "tokenize" | "wordStatus"> {
  // No turn stands behind an editor read, so it never starts a stopped model behind a proxy: each word's request asks
  // the proxy first, and a word not held fails with what the proxy said. Held words still answer.
  const proxyGateOf = (resolved: ResolveOutcome["resolved"]): (() => Promise<string | undefined>) | undefined => {
    const proxyBase = resolved.modelServerUrl === undefined ? null : resolved.baseUrl;
    return proxyBase === null
      ? undefined
      : async (): Promise<string | undefined> => {
          const readiness = await warms.upstreamReadiness(
            { model: resolved.model, headers: resolved.transport?.headers },
            proxyBase,
            resolved.credential.secret,
            (message) => {
              deps.log.warn({ providerId: resolved.providerId }, message);
            },
          );
          return TOKENIZER_GATE_REASONS[readiness];
        };
  };

  return {
    // A preview has no turn behind it, so behind a proxy each count first asks whether the model is loaded; a stopped
    // one fails the count and the fit falls back to its estimate.
    passageCounter: (resolved, use) =>
      passageCounterOf(
        planTokenCount(resolved),
        measureTokensFor(
          {
            fetch:
              use === "turn" || resolved.modelServerUrl === undefined || resolved.baseUrl === null
                ? deps.sdkFetch
                : whileLoaded(
                    {
                      dial: sharedCatalogDial(deps.sdkFetch),
                      baseUrl: resolved.baseUrl,
                      secret: resolved.credential.secret,
                      headers: resolved.transport?.headers,
                      scheduleTimeout: deps.scheduleTimeout,
                      now: deps.now,
                    },
                    resolved.model,
                  ).fetch,
            scheduleTimeout: deps.scheduleTimeout,
            now: deps.now,
          },
          resolved,
        ),
      ),
    tokenize: async (resolved, words, signal): Promise<TokenizeResult> => {
      const target = tokenTargetOf(resolved);
      if (target === null) {
        return { available: false, words: [] };
      }
      const gate = proxyGateOf(resolved);
      return {
        available: true,
        words: (await built.openAiCompat.tokens.lookup(target, { items: words, wordOf: (word) => word, signal, gate })).map(({ tokens }) => tokens),
      };
    },
    wordStatus: async (resolved, { intent, stops }, entries, signal): Promise<{ readonly antislop: boolean; readonly entries: readonly WordStatus[] }> => {
      // A turn on the Chat role with no room behind it: the owner's own stops, which every room they host sends, but no
      // names and no macro context for its breakers, which only a room has.
      const { ask } = await chatTurnAsk((connection, stated, names) => wordedIntent(deps.readWordLists, connection, stated, names), resolved, {
        preset: { ...intent, wordExtras: [...(intent.wordExtras ?? []), ...entries] },
        stops,
        breakers: BREAKERS_AS_WRITTEN,
        names: null,
        tools: NO_TOOLS,
        terminal: NO_TOOLS,
        continues: false,
        structured: null,
      });
      const sent = turnRouteOf(ask).connection;
      const gate = proxyGateOf(sent);
      const { lookup, forget } = built.openAiCompat.tokens;
      const gated: typeof built.openAiCompat.tokens = { lookup: async (target, query) => await lookup(target, { ...query, gate }), forget };
      return { antislop: wordRowOf(resolved, undefined).antislop, entries: await wordStatusOf(sent, entries, gated, signal) };
    },
  };
}

export function providersAvailable(registry: ProviderRegistry, built: BuiltBackends): InferenceRuntime["providers"]["available"] {
  return (principal): readonly ProviderAvailability[] =>
    registry.list(principal.userId).map((provider) => {
      const wire = providerWire(provider);
      const skipped = built.skipped.get(wire);
      if (skipped === undefined) {
        return { provider, available: true };
      }
      return { provider, available: false, cause: unbuiltCause(wire) };
    });
}
