// The connection's prompt-cache settings: a user preference, so its own column (`user_connections.prompt_cache`),
// never a `declared` feature (a statement about the server or a route). NULL on the row is `SHIPPED_PROMPT_CACHE`,
// which sends exactly the body a connection with no settings sends.

// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import { z } from "zod";

/** The user TTL vocabulary; a route may fix retention through its capability. Anthropic accepts both, spelled `{"type":"ephemeral","ttl":…}` with no `anthropic-beta`
 *  header on either route. An unknown ttl is not an upstream error on OpenRouter: it answers 200 and silently
 *  drops the whole block, so the vocabulary stays closed. */
export const PROMPT_CACHE_TTLS = ["5m", "1h"] as const;
export type PromptCacheTtl = (typeof PROMPT_CACHE_TTLS)[number];
/** The long lifetime choice: Anthropic's one-hour marker, and on a route that states a long retention (OpenAI
 *  Responses' 12 hours) the ask for that retention. Its writes bill on the long-write rate either way. */
export const PROMPT_CACHE_LONG_TTL = "1h" satisfies PromptCacheTtl;

/** Earlier OpenAI retention controls are distinct from marker TTLs and modern request options. */
export const PROMPT_CACHE_RETENTIONS = ["in_memory", "24h"] as const;
export type PromptCacheRetention = (typeof PROMPT_CACHE_RETENTIONS)[number];

export const PROMPT_CACHE_FORMATS = ["cache-control", "openai-breakpoint"] as const;
export type PromptCacheFormat = (typeof PROMPT_CACHE_FORMATS)[number];

/** The shallowest user depth: depth 0 is the volatile tail, which SHAPE never hands the placer. */
export const PROMPT_CACHE_DEPTH_MIN = 1;
/** The deepest meaningful depth, shared with the admin floor's bound: Anthropic's cache lookback spans ~20
 *  blocks, so a deeper breakpoint has nothing left to find. */
export const PROMPT_CACHE_DEPTH_CEIL = 20;

export const promptCacheSettingsSchema = z
  .object({
    /** Unset leaves the provider's model/organization retention default unchanged. */
    retention: z.enum(PROMPT_CACHE_RETENTIONS).optional(),
    /** Request-wide automatic caching is an opt-in control only on routes that support it. */
    requestAutomatic: z.boolean().optional(),
    /** Disable provider-managed implicit breakpoints only where the route has a documented control. */
    disableImplicit: z.boolean().optional(),
    /** Off ⇒ no `cache_control` anywhere in the request: tools, system block, history. */
    enabled: z.boolean(),
    /** Mark the static system block. Off leaves the history breakpoints (and the tool list) in place. */
    cacheSystem: z.boolean(),
    /**
     * The per-connection MINIMUM history depth, never an exact target; `null` ⇒ the turn's own depth.
     *
     * @remarks The turn's depth is max(chat SHAPE's depth, the admin floor `promptCacheMinDepth`, this value).
     * SHAPE's depth marks where the volatile tail begins, and a breakpoint shallower than it pays a cache write
     * every turn that is never read, so a user can push the breakpoint deeper and never shallower than the
     * admin floor. A turn SHAPE gave no depth places no history breakpoint whatever this says.
     */
    historyDepth: z.int().min(PROMPT_CACHE_DEPTH_MIN).max(PROMPT_CACHE_DEPTH_CEIL).nullable(),
    /** Requested TTL; a fixed route TTL overrides it with a warning. All markers in one turn use the same applied value. */
    ttl: z.enum(PROMPT_CACHE_TTLS),
  })
  .strip();
export type PromptCacheSettings = z.infer<typeof promptCacheSettingsSchema>;

/** What a row with no settings (`prompt_cache` NULL) gets: the wire's body when no settings are stored. */
export const SHIPPED_PROMPT_CACHE: PromptCacheSettings = { enabled: true, cacheSystem: true, historyDepth: null, ttl: "5m" };

/** The settings a turn runs on: the row's own, or the shipped behavior when it stored none. */
export function effectivePromptCache(
  stored: PromptCacheSettings | null,
  defaultEnabled = SHIPPED_PROMPT_CACHE.enabled,
  defaultTtl = SHIPPED_PROMPT_CACHE.ttl,
): PromptCacheSettings {
  return stored ?? { ...SHIPPED_PROMPT_CACHE, enabled: defaultEnabled, ttl: defaultTtl };
}
