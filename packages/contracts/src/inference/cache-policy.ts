import { z } from "zod";
import { responseCacheControlSchema, responseCacheTtlSchema } from "../preset/response-cache.ts";
import type { ResolvedRouteFeatures } from "./features.ts";
import { UPSTREAM_ROUTINGS } from "./features.ts";
import { PROMPT_CACHE_FORMATS, PROMPT_CACHE_RETENTIONS, PROMPT_CACHE_TTLS, promptCacheSettingsSchema } from "./prompt-cache.ts";
import type { ResolvedConnectionView } from "./resolved.ts";
import { routeKeySchema } from "./route-key.ts";

/** What a turn does with its prompt prefix cache: nothing, markers at chosen positions, or a request-wide key. */
export const PREFIX_CACHE_ACTIONS = ["none", "markers", "automatic-request"] as const;
const CACHE_POLICY_PROVENANCES = ["fresh", "request", "preset", "connection", "default"] as const;

/** Secret-free connection input shared by execution and effective editor reads. */
export const cachePolicyContextSchema = z.strictObject({
  route: routeKeySchema,
  /** How the route takes an upstream preference, which a cache pin rides; `null` where it takes none. */
  upstreamRouting: z.enum(UPSTREAM_ROUTINGS).nullable(),
  promptSettings: promptCacheSettingsSchema,
  responseReplaySupported: z.boolean(),
  configuredReplay: responseCacheControlSchema,
  configuredRetention: z.strictObject({ owned: z.boolean(), value: z.enum(PROMPT_CACHE_RETENTIONS).nullable() }),
});
export type CachePolicyContext = z.infer<typeof cachePolicyContextSchema>;

// Internal capability port: the public resolved view remains unchanged.
export interface ResolvedCacheConnectionView extends ResolvedConnectionView {
  readonly cacheContext: CachePolicyContext;
  /** The route's output facts, so a preview sizes the cap exactly as the turn's `resolveChat` does. */
  readonly features: Pick<ResolvedRouteFeatures, "thinkingBudgetAddsToCap" | "outputCapRequired">;
}

/** The upstreams a router is asked to keep the turn on, in order, so a cached prefix is read where it was written; `null`
 *  where the route states no upstream routing or the model names no cache upstream. */
const upstreamPinSchema = z.array(z.string().min(1)).readonly().nullable();

const prefixCacheSchemas = {
  none: z.strictObject({
    action: z.literal(PREFIX_CACHE_ACTIONS[0]),
    format: z.enum(PROMPT_CACHE_FORMATS).nullable(),
    ttl: z.null(),
    cacheSystem: z.literal(false),
    historyDepth: z.null(),
    preservesBlockEnds: z.literal(false),
    upstreamPin: upstreamPinSchema,
  }),
  "automatic-request": z.strictObject({
    action: z.literal(PREFIX_CACHE_ACTIONS[2]),
    format: z.enum(PROMPT_CACHE_FORMATS).nullable(),
    ttl: z.enum(PROMPT_CACHE_TTLS).nullable(),
    cacheSystem: z.literal(false),
    historyDepth: z.null(),
    preservesBlockEnds: z.boolean(),
    upstreamPin: upstreamPinSchema,
  }),
  markers: z.strictObject({
    action: z.literal(PREFIX_CACHE_ACTIONS[1]),
    format: z.enum(PROMPT_CACHE_FORMATS),
    ttl: z.enum(PROMPT_CACHE_TTLS).nullable(),
    cacheSystem: z.boolean(),
    historyDepth: z.int().nonnegative().nullable(),
    preservesBlockEnds: z.boolean(),
    upstreamPin: upstreamPinSchema,
  }),
} satisfies { [K in (typeof PREFIX_CACHE_ACTIONS)[number]]: z.ZodType<{ readonly action: K }> };
const { none: noPrefixCacheSchema, ...activePrefixCacheSchemas } = prefixCacheSchemas;

/** Effective controls are not cache-hit claims, token counters, or resource authority. */
export const cachePolicySchema = z.strictObject({
  prefix: z.discriminatedUnion("action", [noPrefixCacheSchema, ...Object.values(activePrefixCacheSchemas)]),
  implicit: z.strictObject({
    supported: z.boolean().nullable(),
    disableApplied: z.boolean(),
    minimumRetentionSeconds: z.int().positive().nullable(),
    refreshOnHit: z.boolean().nullable(),
    retention: z.enum(PROMPT_CACHE_RETENTIONS).nullable(),
  }),
  replay: z.discriminatedUnion("supported", [
    z.strictObject({
      supported: z.literal(false),
      enabled: z.literal(false),
      ttlSeconds: responseCacheTtlSchema.nullable(),
      refresh: z.literal(false),
      provenance: z.enum(CACHE_POLICY_PROVENANCES),
    }),
    z.strictObject({
      supported: z.literal(true),
      enabled: z.boolean(),
      ttlSeconds: responseCacheTtlSchema.nullable(),
      refresh: z.boolean(),
      provenance: z.enum(CACHE_POLICY_PROVENANCES),
    }),
  ]),
});
export type CachePolicy = z.infer<typeof cachePolicySchema>;
