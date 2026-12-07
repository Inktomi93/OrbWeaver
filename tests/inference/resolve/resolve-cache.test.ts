import type { CachePolicyContext, GenerationCapability, PromptCacheSettings } from "@orb/contracts/inference";
import {
  cachePolicyContextSchema,
  cachePolicySchema,
  GENERATION_FLOOR,
  generationCapabilitySchema,
  SHIPPED_PROMPT_CACHE,
  WARNING_CODE,
} from "@orb/contracts/inference";
import { resolveCachePolicy } from "@orb/inference";
import { makeGenerationRead } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  APP_MARKERS_UNSUPPORTED_WARNING,
  AUTOMATIC_REPLACES_MANUAL_WARNING,
  AUTOMATIC_UNSUPPORTED_WARNING,
  CUSTOM_RETENTION_OWNS_WARNING,
  CUSTOM_RETENTION_UNDOCUMENTED_WARNING,
  DISABLE_IMPLICIT_UNSUPPORTED_WARNING,
  fixedRetentionWarning,
  REPLAY_UNSUPPORTED_WARNING,
  RETENTION_UNDOCUMENTED_WARNING,
} from "#inference/plan/cache.ts";

const ANTHROPIC_ROUTE = { provider: "anthropic", wire: "anthropic-messages", api: "anthropic-messages", path: null, nativeChat: null, samplerEnvelope: null };
const OPENROUTER_ROUTE = { provider: "openrouter", wire: "openai-compat", api: "chat-completions", path: null, nativeChat: null, samplerEnvelope: null };

test("unsupported replay retains configured retention while the producer clears effective controls", () => {
  const context = cachePolicyContextSchema.parse({
    route: ANTHROPIC_ROUTE,
    upstreamRouting: null,
    promptSettings: { ...SHIPPED_PROMPT_CACHE, enabled: false },
    responseReplaySupported: false,
    configuredReplay: { enabled: true, refresh: true, ttlSeconds: 300 },
    configuredRetention: { owned: true, value: "24h" },
  });
  const resolved = resolveCachePolicy({ context });
  expect(cachePolicySchema.parse(resolved.plan)).toEqual(resolved.plan);
  // No model facts: no marker spelling, since the spelling is the model's fact on the route and never the wire's.
  expect(resolved.plan.prefix).toEqual({
    action: "none",
    format: null,
    ttl: null,
    cacheSystem: false,
    historyDepth: null,
    preservesBlockEnds: false,
    upstreamPin: null,
  });
  expect(resolved.plan.implicit).toEqual({ supported: null, disableApplied: false, minimumRetentionSeconds: null, refreshOnHit: null, retention: "24h" });
  expect(resolved.plan.replay).toEqual({ supported: false, enabled: false, ttlSeconds: 300, refresh: false, provenance: "connection" });
});

test("supported automatic placement replaces saved manual controls and an unsupported route applies none", () => {
  const context = cachePolicyContextSchema.parse({
    route: ANTHROPIC_ROUTE,
    upstreamRouting: null,
    promptSettings: { ...SHIPPED_PROMPT_CACHE, requestAutomatic: true, historyDepth: 4, ttl: "1h" },
    responseReplaySupported: false,
    configuredReplay: {},
    configuredRetention: { owned: false, value: null },
  });
  const generation = generationCapabilitySchema.parse({
    ...GENERATION_FLOOR,
    turns: { ...GENERATION_FLOOR.turns, explicitPromptCache: true, requestAutomaticPromptCache: true, promptCacheFormat: "cache-control" },
  });
  const automatic = resolveCachePolicy({ context, generation: makeGenerationRead(generation), requestedDepth: 2 });
  expect(cachePolicySchema.parse(automatic.plan)).toEqual(automatic.plan);
  expect(automatic.plan.prefix).toEqual({
    action: "automatic-request",
    format: "cache-control",
    ttl: "1h",
    cacheSystem: false,
    historyDepth: null,
    preservesBlockEnds: true,
    upstreamPin: null,
  });
  expect(automatic.warnings).toEqual([
    {
      code: WARNING_CODE.cacheControlAdjusted,
      message: AUTOMATIC_REPLACES_MANUAL_WARNING,
    },
  ]);
  const unsupported = resolveCachePolicy({ context, generation: makeGenerationRead(GENERATION_FLOOR) });
  expect(cachePolicySchema.parse(unsupported.plan)).toEqual(unsupported.plan);
  expect(unsupported.plan.prefix).toEqual({
    action: "none",
    format: null,
    ttl: null,
    cacheSystem: false,
    historyDepth: null,
    preservesBlockEnds: false,
    upstreamPin: null,
  });
  expect(unsupported.warnings).toEqual([
    {
      code: WARNING_CODE.cacheControlAdjusted,
      message: AUTOMATIC_UNSUPPORTED_WARNING,
    },
  ]);
});

test("manual placement respects the saved depth floor, absent safe depth and fixed route retention", () => {
  const context = cachePolicyContextSchema.parse({
    route: ANTHROPIC_ROUTE,
    upstreamRouting: null,
    promptSettings: { ...SHIPPED_PROMPT_CACHE, historyDepth: 5, ttl: "1h" },
    responseReplaySupported: false,
    configuredReplay: {},
    configuredRetention: { owned: false, value: null },
  });
  const generation = generationCapabilitySchema.parse({
    ...GENERATION_FLOOR,
    turns: { ...GENERATION_FLOOR.turns, explicitPromptCache: true, fixedCacheTtl: "5m", promptCacheFormat: "cache-control" },
  });
  const manual = resolveCachePolicy({ context, generation: makeGenerationRead(generation), requestedDepth: 2 });
  expect(cachePolicySchema.parse(manual.plan)).toEqual(manual.plan);
  expect(manual.plan.prefix).toEqual({
    action: "markers",
    format: "cache-control",
    ttl: "5m",
    cacheSystem: true,
    historyDepth: 5,
    preservesBlockEnds: true,
    upstreamPin: null,
  });
  expect(manual.warnings).toEqual([{ code: WARNING_CODE.cacheControlAdjusted, message: fixedRetentionWarning("5m", "1h") }]);
  const withoutSafeDepth = resolveCachePolicy({ context, generation: makeGenerationRead(generation) });
  expect(cachePolicySchema.parse(withoutSafeDepth.plan)).toEqual(withoutSafeDepth.plan);
  expect(withoutSafeDepth.plan.prefix).toEqual({ ...manual.plan.prefix, historyDepth: null });
});

test("a model's cache upstream is pinned on a route that takes an upstream preference, and on no route that does not", () => {
  const generation = generationCapabilitySchema.parse({
    ...GENERATION_FLOOR,
    turns: { ...GENERATION_FLOOR.turns, explicitPromptCache: true, promptCacheFormat: "cache-control", cacheUpstream: "Anthropic" },
  });
  const contextOn = (route: typeof OPENROUTER_ROUTE | typeof ANTHROPIC_ROUTE, upstreamRouting: CachePolicyContext["upstreamRouting"]): CachePolicyContext =>
    cachePolicyContextSchema.parse({
      route,
      upstreamRouting,
      promptSettings: { ...SHIPPED_PROMPT_CACHE, enabled: true },
      responseReplaySupported: false,
      configuredReplay: {},
      configuredRetention: { owned: false, value: null },
    });
  // Two servers, one model: the router's route states the preference; the vendor's own route has no upstream to pick.
  const router = resolveCachePolicy({ context: contextOn(OPENROUTER_ROUTE, "openrouter-provider"), generation: makeGenerationRead(generation) });
  expect(router.plan.prefix).toMatchObject({ action: "markers", upstreamPin: ["Anthropic"] });
  const direct = resolveCachePolicy({ context: contextOn(ANTHROPIC_ROUTE, null), generation: makeGenerationRead(generation) });
  expect(direct.plan.prefix).toMatchObject({ action: "markers", upstreamPin: null });
});

const REPLAY_TTL_ABOVE_BOUND = 86_401;

/** A route that keeps replay on request, over a stated prompt-cache setting; `replay` is the connection's own saved replay. */
function replayContext(replay: CachePolicyContext["configuredReplay"], supported = true): CachePolicyContext {
  return cachePolicyContextSchema.parse({
    route: ANTHROPIC_ROUTE,
    upstreamRouting: null,
    promptSettings: { ...SHIPPED_PROMPT_CACHE, enabled: false },
    responseReplaySupported: supported,
    configuredReplay: replay,
    configuredRetention: { owned: false, value: null },
  });
}

test("a response-cache control outside whole seconds in its range is refused by name, and the bound itself is accepted", () => {
  const context = replayContext({});
  const refusal = { kind: "invalid", retryable: false, message: "Invalid response-cache control: retention must be whole seconds within the supported range" };
  expect(() => resolveCachePolicy({ context, request: { ttlSeconds: 0 } })).toThrow(expect.objectContaining(refusal));
  expect(() => resolveCachePolicy({ context, request: { ttlSeconds: 1.5 } })).toThrow(expect.objectContaining(refusal));
  expect(() => resolveCachePolicy({ context, preset: { enabled: true, ttlSeconds: REPLAY_TTL_ABOVE_BOUND } })).toThrow(expect.objectContaining(refusal));
  expect(resolveCachePolicy({ context, request: { enabled: true, ttlSeconds: 86_400 } }).plan.replay).toMatchObject({ enabled: true, ttlSeconds: 86_400 });
});

test.for([
  { name: "nothing states it", args: {}, replay: { enabled: false, ttlSeconds: 60 }, enabled: false, ttl: 60, provenance: "connection" },
  { name: "no layer states it", args: {}, replay: {}, enabled: false, ttl: null, provenance: "default" },
  {
    name: "the preset turns it on",
    args: { preset: { enabled: true, ttlSeconds: 120 } },
    replay: { enabled: false, ttlSeconds: 60 },
    enabled: true,
    ttl: 120,
    provenance: "preset",
  },
  {
    name: "the request turns it off over a preset that turns it on",
    args: { request: { enabled: false }, preset: { enabled: true } },
    replay: {},
    enabled: false,
    ttl: null,
    provenance: "request",
  },
  {
    name: "a fresh read is asked for",
    args: { fresh: true, preset: { enabled: true } },
    replay: { enabled: true, refresh: true, ttlSeconds: 60 },
    enabled: false,
    ttl: 60,
    provenance: "fresh",
  },
] as const)("replay when $name is $enabled at $ttl seconds, from the $provenance layer", ({ args, replay, enabled, ttl, provenance }) => {
  const resolved = resolveCachePolicy({ context: replayContext(replay), ...args });
  expect(resolved.plan.replay).toMatchObject({ supported: true, enabled, ttlSeconds: ttl, provenance });
  expect(resolved.warnings).toEqual([]);
});

test("a refresh rides only where replay is on, and a fresh read never refreshes", () => {
  const context = replayContext({ enabled: true, refresh: true, ttlSeconds: 60 });
  expect(resolveCachePolicy({ context }).plan.replay.refresh).toBe(true);
  expect(resolveCachePolicy({ context, request: { refresh: false } }).plan.replay.refresh).toBe(false);
  expect(resolveCachePolicy({ context, request: { enabled: false } }).plan.replay.refresh).toBe(false);
  expect(resolveCachePolicy({ context, fresh: true }).plan.replay.refresh).toBe(false);
});

test("a replay control on an endpoint that cannot replay is named once, and a turn that asks for none is told nothing", () => {
  const unsupported = replayContext({}, false);
  const asked = resolveCachePolicy({ context: unsupported, request: { enabled: true } });
  expect(asked.plan.replay).toMatchObject({ supported: false, enabled: false, refresh: false });
  expect(asked.warnings).toEqual([{ code: WARNING_CODE.cacheControlAdjusted, message: REPLAY_UNSUPPORTED_WARNING }]);
  expect(resolveCachePolicy({ context: unsupported }).warnings).toEqual([]);
});

const ROUTE_TAKING_BOTH: GenerationCapability = generationCapabilitySchema.parse({
  ...GENERATION_FLOOR,
  turns: {
    ...GENERATION_FLOOR.turns,
    explicitPromptCache: true,
    promptCacheFormat: "cache-control",
    providerImplicitPromptCache: true,
    disablesImplicitPromptCache: true,
    promptCacheRetentions: ["in_memory", "24h"],
  },
});

/** The route above with one cell changed. */
function routeWith(turns: Partial<NonNullable<GenerationCapability["turns"]>>): ReturnType<typeof makeGenerationRead> {
  return makeGenerationRead(generationCapabilitySchema.parse({ ...ROUTE_TAKING_BOTH, turns: { ...ROUTE_TAKING_BOTH.turns, ...turns } }));
}

function settingsContext(
  settings: Partial<PromptCacheSettings>,
  retention: CachePolicyContext["configuredRetention"] = { owned: false, value: null },
): CachePolicyContext {
  return cachePolicyContextSchema.parse({
    route: OPENROUTER_ROUTE,
    upstreamRouting: null,
    promptSettings: { ...SHIPPED_PROMPT_CACHE, enabled: true, ...settings },
    responseReplaySupported: false,
    configuredReplay: {},
    configuredRetention: retention,
  });
}

test("disabling the provider's implicit cache applies where the route can and is named where it cannot", () => {
  const context = settingsContext({ disableImplicit: true });
  const applied = resolveCachePolicy({ context, generation: makeGenerationRead(ROUTE_TAKING_BOTH) });
  expect(applied.plan.implicit.disableApplied).toBe(true);
  expect(applied.warnings).toEqual([]);
  const named = resolveCachePolicy({ context, generation: routeWith({ disablesImplicitPromptCache: false }) });
  expect(named.plan.implicit.disableApplied).toBe(false);
  expect(named.warnings).toEqual([{ code: WARNING_CODE.cacheControlAdjusted, message: DISABLE_IMPLICIT_UNSUPPORTED_WARNING }]);
});

test("a saved implicit retention rides where the route documents it, and is named and dropped where it does not", () => {
  const generation = makeGenerationRead(ROUTE_TAKING_BOTH);
  const documented = resolveCachePolicy({ context: settingsContext({ retention: "24h" }), generation });
  expect(documented.plan.implicit.retention).toBe("24h");
  expect(documented.warnings).toEqual([]);
  const undocumented = resolveCachePolicy({ context: settingsContext({ retention: "24h" }), generation: routeWith({ promptCacheRetentions: ["in_memory"] }) });
  expect(undocumented.plan.implicit.retention).toBeNull();
  expect(undocumented.warnings).toEqual([{ code: WARNING_CODE.cacheControlAdjusted, message: RETENTION_UNDOCUMENTED_WARNING }]);
  expect(resolveCachePolicy({ context: settingsContext({}), generation }).plan.implicit.retention).toBeNull();
});

test("a custom body that sets retention owns it: the saved setting is named as not applied and an undocumented value is named as unknown", () => {
  const generation = makeGenerationRead(ROUTE_TAKING_BOTH);
  const owned = resolveCachePolicy({ context: settingsContext({ retention: "in_memory" }, { owned: true, value: "24h" }), generation });
  expect(owned.plan.implicit.retention).toBe("24h");
  expect(owned.warnings).toEqual([{ code: WARNING_CODE.cacheControlAdjusted, message: CUSTOM_RETENTION_OWNS_WARNING }]);
  const undocumented = resolveCachePolicy({
    context: settingsContext({}, { owned: true, value: "24h" }),
    generation: routeWith({ promptCacheRetentions: ["in_memory"] }),
  });
  expect(undocumented.plan.implicit.retention).toBe("24h");
  expect(undocumented.warnings).toEqual([{ code: WARNING_CODE.cacheControlAdjusted, message: CUSTOM_RETENTION_UNDOCUMENTED_WARNING }]);
  // Control: a custom body that sets none names nothing.
  expect(resolveCachePolicy({ context: settingsContext({}, { owned: true, value: null }), generation }).warnings).toEqual([]);
});

test("prefix markers on a route that spells none are named", () => {
  const unmarked = resolveCachePolicy({ context: settingsContext({}), generation: makeGenerationRead(generationCapabilitySchema.parse(GENERATION_FLOOR)) });
  expect(unmarked.plan.prefix.action).toBe("none");
  expect(unmarked.warnings).toEqual([{ code: WARNING_CODE.cacheControlAdjusted, message: APP_MARKERS_UNSUPPORTED_WARNING }]);
});
