import type { CachePolicyContext } from "@orb/contracts/inference";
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
      message: "Request-wide automatic prefix caching replaces manual system/history breakpoints; their saved settings are not applied",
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
      message: "Request-wide automatic prefix caching is unsupported on this route; no automatic request control was applied",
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
  expect(manual.warnings).toEqual([
    { code: WARNING_CODE.cacheControlAdjusted, message: "This route applies 5m prefix retention; the saved 1h setting was not applied" },
  ]);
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
