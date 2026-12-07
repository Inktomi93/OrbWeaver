// Cache policy is pure; adapters spell controls and the shared placer owns conversational boundaries. The marker
// spelling and the cache upstream are the model's facts on this route (`turns.promptCacheFormat`,
// `turns.cacheUpstream`), never read off the wire or a model name.
import type { CachePolicy, CachePolicyContext, GenerationCapability, PromptCacheSettings, ResolvedWarning } from "@orb/contracts/inference";
import { clampRoleHandling, PROMPT_CACHE_LONG_TTL, PROMPT_CACHE_TTLS, turnsLevelFor } from "@orb/contracts/inference";
import { responseCacheControlSchema, responseCacheSettingsSchema } from "@orb/contracts/preset";
import { ProviderError } from "../contract/errors.ts";
import type { ResolveCachePolicyInput, ResolvedCachePolicy } from "../contract/resolve.ts";

function warn(warnings: ResolvedWarning[], message: string): void {
  warnings.push({ code: "cache_control_adjusted", message });
}

export const AUTOMATIC_UNSUPPORTED_WARNING = "Request-wide automatic prefix caching is unsupported on this route; no automatic request control was applied";
export const AUTOMATIC_REPLACES_MANUAL_WARNING =
  "Request-wide automatic prefix caching replaces manual system/history breakpoints; their saved settings are not applied";

export const APP_MARKERS_UNSUPPORTED_WARNING =
  "App-authored prefix markers are unsupported on this route; provider implicit caching, if available, is unchanged";
export const DISABLE_IMPLICIT_UNSUPPORTED_WARNING = "This route cannot disable provider implicit caching; no implicit-disable control was applied";
export const REPLAY_UNSUPPORTED_WARNING = "Complete response replay controls are unsupported on this endpoint; no replay control was applied";
export const CUSTOM_RETENTION_UNDOCUMENTED_WARNING =
  "The connection's custom body sets prompt cache retention without documented support on this route; provider acceptance is unknown";
export const CUSTOM_RETENTION_OWNS_WARNING = "The connection's custom body owns prompt cache retention; the saved retention setting was not applied";
export const RETENTION_UNDOCUMENTED_WARNING = "This route does not document the requested prompt cache retention; no retention control was applied";

/** The warning for a saved retention the route's fixed retention replaces. */
export function fixedRetentionWarning(fixed: string, saved: string): string {
  return `This route applies ${fixed} prefix retention; the saved ${saved} setting was not applied`;
}

function prefixPlan(args: ResolveCachePolicyInput, warnings: ResolvedWarning[]): CachePolicy["prefix"] {
  const { context, requestedDepth: depth } = args;
  const generation = args.generation?.generation;
  const settings = context.promptSettings;
  const facts = generation?.turns;
  const format = generation?.turns?.promptCacheFormat ?? null;
  const upstreamPin = upstreamPinOf(context, generation);
  const preservesBlockEnds =
    args.generation !== undefined &&
    clampRoleHandling(turnsLevelFor(args.generation, args.requestedRoleHandling).roleHandlingFloor, args.requestedRoleHandling) !== "none";
  const none: CachePolicy["prefix"] = { action: "none", format, ttl: null, cacheSystem: false, historyDepth: null, preservesBlockEnds: false, upstreamPin };
  if (!settings.enabled) {
    return none;
  }
  if (settings.requestAutomatic === true) {
    if (facts?.requestAutomaticPromptCache !== true) {
      warn(warnings, AUTOMATIC_UNSUPPORTED_WARNING);
      return none;
    }
    if (settings.cacheSystem || settings.historyDepth !== null) {
      warn(warnings, AUTOMATIC_REPLACES_MANUAL_WARNING);
    }
    return { ...none, action: "automatic-request", ttl: prefixTtl(settings, generation, warnings), preservesBlockEnds };
  }
  if (facts?.explicitPromptCache !== true || format === null) {
    warn(warnings, APP_MARKERS_UNSUPPORTED_WARNING);
    return none;
  }
  return {
    action: "markers",
    format,
    ttl: prefixTtl(settings, generation, warnings),
    cacheSystem: settings.cacheSystem,
    historyDepth: depth === undefined ? null : Math.max(depth, settings.historyDepth ?? 0),
    preservesBlockEnds,
    upstreamPin,
  };
}

/** The upstream a router keeps the turn on so the model's cached prefix is read where it was written: the model's cache
 *  upstream, on a route that takes an upstream preference. A user's own routing wins in the body, so the pin is only the
 *  planner's ask. */
function upstreamPinOf(context: CachePolicyContext, generation: GenerationCapability | undefined): CachePolicy["prefix"]["upstreamPin"] {
  const upstream = generation?.turns?.cacheUpstream;
  return context.upstreamRouting === null || upstream === undefined ? null : [upstream];
}

function prefixTtl(settings: PromptCacheSettings, generation: GenerationCapability | undefined, warnings: ResolvedWarning[]): CachePolicy["prefix"]["ttl"] {
  if (generation?.turns?.promptCacheFormat === "openai-breakpoint") {
    return null;
  }
  const fixed = generation?.turns?.fixedCacheTtl;
  if (fixed !== undefined) {
    if (settings.ttl !== fixed) {
      warn(warnings, fixedRetentionWarning(fixed, settings.ttl));
    }
    return fixed;
  }
  const ttl = PROMPT_CACHE_TTLS.find((value) => value === settings.ttl);
  if (ttl === undefined) {
    warn(warnings, "Invalid prefix retention was not sent; the provider's five-minute default applies");
  }
  return ttl ?? null;
}

/** The request-wide retention the route keeps an implicit prefix for: its long retention when the settings ask for the
 *  long lifetime and the route states one, else its standard retention. */
function implicitRetentionSeconds(settings: PromptCacheSettings, facts: GenerationCapability["turns"]): number | null {
  if (facts?.providerImplicitPromptCache !== true) {
    return null;
  }
  const long = settings.ttl === PROMPT_CACHE_LONG_TTL ? facts.longCacheRetentionSeconds : undefined;
  return long ?? facts.cacheRetentionSeconds ?? null;
}

function replayPlan(args: ResolveCachePolicyInput, warnings: ResolvedWarning[]): CachePolicy["replay"] {
  const { context, request, preset } = args;
  const configured = context.configuredReplay;
  const enabled = args.fresh === true ? false : (request?.enabled ?? preset?.enabled ?? configured.enabled ?? false);
  const provenance = replayProvenance(args);
  const ttlSeconds = request?.ttlSeconds ?? preset?.ttlSeconds ?? configured.ttlSeconds ?? null;
  const refresh = args.fresh !== true && enabled && (request?.refresh ?? configured.refresh ?? false);
  if (!context.responseReplaySupported && (enabled || request?.ttlSeconds !== undefined || request?.refresh === true || preset?.ttlSeconds !== undefined)) {
    warn(warnings, REPLAY_UNSUPPORTED_WARNING);
  }
  return context.responseReplaySupported
    ? { supported: true, enabled, ttlSeconds, refresh, provenance }
    : { supported: false, enabled: false, ttlSeconds, refresh: false, provenance };
}

function replayProvenance(args: ResolveCachePolicyInput): CachePolicy["replay"]["provenance"] {
  if (args.fresh === true) {
    return "fresh";
  }
  if (args.request?.enabled !== undefined) {
    return "request";
  }
  if (args.preset?.enabled !== undefined) {
    return "preset";
  }
  return args.context.configuredReplay.enabled === undefined ? "default" : "connection";
}

function implicitRetention(args: ResolveCachePolicyInput, warnings: ResolvedWarning[]): CachePolicy["implicit"]["retention"] {
  const requested = args.context.promptSettings.retention;
  const configured = args.context.configuredRetention;
  if (configured.owned) {
    if (configured.value !== null && args.generation?.generation.turns?.promptCacheRetentions?.includes(configured.value) !== true) {
      warn(warnings, CUSTOM_RETENTION_UNDOCUMENTED_WARNING);
    }
    if (requested !== undefined && requested !== configured.value) {
      warn(warnings, CUSTOM_RETENTION_OWNS_WARNING);
    }
    return configured.value;
  }
  if (requested === undefined) {
    return null;
  }
  if (args.generation?.generation.turns?.promptCacheRetentions?.includes(requested) !== true) {
    warn(warnings, RETENTION_UNDOCUMENTED_WARNING);
    return null;
  }
  return requested;
}

/** Resolve separate prefix, provider-implicit and complete-response controls for execution and editor readback. */
export function resolveCachePolicy(args: ResolveCachePolicyInput): ResolvedCachePolicy {
  if (
    (args.request !== undefined && !responseCacheControlSchema.safeParse(args.request).success) ||
    (args.preset !== undefined && !responseCacheSettingsSchema.safeParse(args.preset).success)
  ) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: "Invalid response-cache control: retention must be whole seconds within the supported range",
    });
  }
  const warnings: ResolvedWarning[] = [];
  const settings = args.context.promptSettings;
  const facts = args.generation?.generation.turns;
  const disableApplied = settings.disableImplicit === true && facts?.disablesImplicitPromptCache === true;
  if (settings.disableImplicit === true && !disableApplied) {
    warn(warnings, DISABLE_IMPLICIT_UNSUPPORTED_WARNING);
  }
  return {
    plan: {
      prefix: prefixPlan(args, warnings),
      implicit: {
        supported: facts?.providerImplicitPromptCache ?? null,
        disableApplied,
        minimumRetentionSeconds: implicitRetentionSeconds(settings, facts),
        refreshOnHit: facts?.providerImplicitPromptCache === true ? (facts.cacheRetentionRefresh ?? null) : null,
        retention: implicitRetention(args, warnings),
      },
      replay: replayPlan(args, warnings),
    },
    warnings,
  };
}
