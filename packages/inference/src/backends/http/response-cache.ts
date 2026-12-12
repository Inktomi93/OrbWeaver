// Request controls override configured cache headers without changing unrelated headers.

import type { CachePolicy, CachePolicyContext, GenerationCapability, ResponseCache, Task } from "@orb/contracts/inference";
import { PROMPT_CACHE_RETENTIONS, responseCacheSchema } from "@orb/contracts/inference";
import { RESPONSE_CACHE_TTL_BOUNDS } from "@orb/contracts/preset";
import type { ChatId } from "@orb/kit/ids";
import type { ProviderScrubSet, Resolved } from "#contract";
import { redactSecretsFromText } from "#src/contract/secret-scrub.ts";
import { CHAT_WIRE_KEY } from "#src/contract/wire-vocabulary.ts";

const CACHE_ENABLED_HEADER = "x-openrouter-cache";
const CACHE_TTL_HEADER = "x-openrouter-cache-ttl";
const CACHE_REFRESH_HEADER = "x-openrouter-cache-clear";
const CACHE_STATUS_HEADER = "x-openrouter-cache-status";
const CACHE_AGE_HEADER = "x-openrouter-cache-age";
const CACHE_SOURCE_HEADER = "x-openrouter-cache-source-id";

function configuredRetention(connection: Pick<Resolved, "transport" | "extras" | "features">): CachePolicyContext["configuredRetention"] {
  const transport = connection.transport;
  if (transport?.excludeBody?.includes(CHAT_WIRE_KEY.promptCacheRetention) === true) {
    return { owned: true, value: null };
  }
  const included = transport?.includeBody;
  const extras = connection.features.mergesExtras ? connection.extras : null;
  const body = included !== undefined && Object.hasOwn(included, CHAT_WIRE_KEY.promptCacheRetention) ? included : extras;
  const owned = body !== null && Object.hasOwn(body, CHAT_WIRE_KEY.promptCacheRetention);
  return { owned, value: PROMPT_CACHE_RETENTIONS.find((value) => value === body?.[CHAT_WIRE_KEY.promptCacheRetention]) ?? null };
}

// Normalize configured HTTP controls without exposing arbitrary headers in the policy context.
function configuredResponseCache(headers: Readonly<Record<string, string>> | undefined): CachePolicyContext["configuredReplay"] {
  const configured = new Headers(headers);
  const enabled = configured.get(CACHE_ENABLED_HEADER);
  const ttl = configured.get(CACHE_TTL_HEADER);
  const refresh = configured.get(CACHE_REFRESH_HEADER);
  const ttlSeconds = configuredTtl(ttl);
  return {
    ...(enabled === null ? {} : { enabled: enabled.toLowerCase() === "true" }),
    ...(ttlSeconds === undefined ? {} : { ttlSeconds }),
    ...(ttl === null || ttlSeconds !== undefined ? {} : { unusableTtl: ttl }),
    ...(refresh === null ? {} : { refresh: refresh.toLowerCase() === "true" }),
  };
}

function configuredTtl(value: string | null): number | undefined {
  if (value === null || !/^\d/u.test(value)) {
    return;
  }
  return Math.min(RESPONSE_CACHE_TTL_BOUNDS.max, Math.max(RESPONSE_CACHE_TTL_BOUNDS.min, Number.parseInt(value, 10)));
}

/** Whether the route answers the response-replay headers ({@link responseCacheOf}) and takes their controls: the
 *  server states it (`features.responseReplay`), on whichever wire it serves. */
export function speaksResponseReplay(connection: Pick<Resolved, "features">): boolean {
  return connection.features.responseReplay !== undefined;
}

/** Only implemented OpenRouter endpoints documented by the response-cache contract are eligible: chat completions,
 *  `/responses` and `/messages` (https://openrouter.ai/docs/guides/features/response-caching). */
export function responseReplaySupportedFor(connection: Pick<Resolved, "features" | "task">): boolean {
  if (!speaksResponseReplay(connection)) {
    return false;
  }
  const tasks: Readonly<Record<Task, boolean>> = {
    chat: true,
    summarize: true,
    structured: true,
    generateImage: connection.features.images !== "images-api",
    embed: true,
    imageEmbed: true,
    rerank: false,
    buddy: true,
  };
  return tasks[connection.task];
}

/** Project only secret-free cache inputs from a resolved connection. */
export function cachePolicyContextOf(
  connection: Pick<Resolved, "promptCache" | "transport" | "features" | "extras">,
  responseReplaySupported: boolean,
): CachePolicyContext {
  return {
    promptSettings: connection.promptCache,
    responseReplaySupported,
    configuredReplay: configuredResponseCache(connection.transport?.headers),
    configuredRetention: configuredRetention(connection),
  };
}

/** Spell the resolved replay plan while preserving unrelated configured headers. */
export function responseCacheHeaders(args: {
  readonly configured?: Readonly<Record<string, string>> | undefined;
  readonly plan: CachePolicy;
}): Record<string, string> {
  const headers = new Headers(args.configured);
  headers.set(CACHE_ENABLED_HEADER, String(args.plan.replay.enabled));
  const ttl = args.plan.replay.ttlSeconds;
  if (ttl === null) {
    // A configured lifetime the policy could not read has no plan value; it must not ride as typed.
    headers.delete(CACHE_TTL_HEADER);
  } else {
    headers.set(CACHE_TTL_HEADER, String(ttl));
  }
  if (args.plan.replay.refresh) {
    headers.set(CACHE_REFRESH_HEADER, "true");
  } else {
    headers.delete(CACHE_REFRESH_HEADER);
  }
  return Object.fromEntries(headers);
}

/** The implicit prompt-cache controls a turn sends, decided ONCE per turn so the chat body and the
 *  `/responses` provider options cannot gate the same question two ways. `retention` is the resolved policy's
 *  (already narrowed to what the route documents), `key` needs both the capability's `promptCacheKey` fact and
 *  a chat id to name, and `breakpoint` is only spelled on a row whose format IS the OpenAI breakpoint. */
export interface ImplicitPromptCacheFields<Ttl extends BreakpointTtl = BreakpointTtl> {
  readonly retention: CachePolicy["implicit"]["retention"];
  readonly key: ChatId | null;
  readonly breakpoint: { readonly mode: "implicit" | "explicit"; readonly ttl: Ttl } | null;
}

// The OpenAI breakpoint lifetimes by the retention they keep (`docs/law/openai-api-surface.md`, prompt caching): `30m` on
// every route, `12h` on a Responses turn whose row states it as its long retention.
const THIRTY_MINUTES_SECONDS = 1800;
const TWELVE_HOURS_SECONDS = 43_200;
const STANDARD_BREAKPOINT = { ttl: "30m", seconds: THIRTY_MINUTES_SECONDS } as const;
const LONG_BREAKPOINT = { ttl: "12h", seconds: TWELVE_HOURS_SECONDS } as const;
const BREAKPOINT_TTLS = [STANDARD_BREAKPOINT, LONG_BREAKPOINT] as const;
type BreakpointTtl = (typeof BREAKPOINT_TTLS)[number]["ttl"];
// The one lifetime Chat takes: `12h` answers 400 there whatever the model.
type ChatBreakpointTtl = typeof STANDARD_BREAKPOINT.ttl;
/** The controls a Chat turn sends, whose breakpoint can only keep the standard lifetime. */
export type ChatPromptCacheFields = ImplicitPromptCacheFields<ChatBreakpointTtl>;

// The breakpoint lifetime the resolved retention spells; the standard `30m` for any other retention.
function breakpointTtlOf(policy: CachePolicy): BreakpointTtl {
  return BREAKPOINT_TTLS.find((entry) => entry.seconds === policy.implicit.minimumRetentionSeconds)?.ttl ?? STANDARD_BREAKPOINT.ttl;
}

// The breakpoint lifetime each openai-compat api sends: Responses spells the resolved retention, Chat only the standard.
const API_BREAKPOINT_TTL: Readonly<Record<"chat-completions" | "responses", (policy: CachePolicy) => BreakpointTtl>> = {
  "chat-completions": () => STANDARD_BREAKPOINT.ttl,
  responses: breakpointTtlOf,
};

/** Whether the breakpoint the turn sends keeps the long lifetime, so its cache writes bill at the long-write rate. */
export function breakpointKeepsLong(fields: ImplicitPromptCacheFields): boolean {
  return fields.breakpoint?.ttl === LONG_BREAKPOINT.ttl;
}

export function implicitPromptCacheFields(
  policy: CachePolicy,
  generation: GenerationCapability | undefined,
  chatId: ChatId | undefined,
  api: "chat-completions",
): ImplicitPromptCacheFields<ChatBreakpointTtl>;
export function implicitPromptCacheFields(
  policy: CachePolicy,
  generation: GenerationCapability | undefined,
  chatId: ChatId | undefined,
  api: "responses",
): ImplicitPromptCacheFields;
export function implicitPromptCacheFields(
  policy: CachePolicy,
  generation: GenerationCapability | undefined,
  chatId: ChatId | undefined,
  api: "chat-completions" | "responses",
): ImplicitPromptCacheFields {
  const ttl = API_BREAKPOINT_TTL[api](policy);
  return {
    retention: policy.implicit.retention,
    key: generation?.turns?.promptCacheKey === true && chatId !== undefined ? chatId : null,
    breakpoint: policy.prefix.format === "openai-breakpoint" ? { mode: policy.implicit.disableApplied ? "explicit" : "implicit", ttl } : null,
  };
}

function reportedSeconds(value: string | null): number | null {
  if (value === null || !/^\d+$/u.test(value)) {
    return null;
  }
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

/** Absent or unrecognized response headers establish no cache status. */
export function responseCacheOf(headers: Readonly<Record<string, string>> | undefined, secrets: ProviderScrubSet): ResponseCache | undefined {
  const reported = new Headers(headers);
  const status = reported.get(CACHE_STATUS_HEADER)?.toLowerCase();
  if (status !== "hit" && status !== "miss") {
    return;
  }
  const sourceGenerationId = reported.get(CACHE_SOURCE_HEADER);
  const safeSource = sourceGenerationId === null ? null : redactSecretsFromText(sourceGenerationId, secrets);
  return responseCacheSchema.parse({
    status,
    ageSeconds: reportedSeconds(reported.get(CACHE_AGE_HEADER)),
    ttlSeconds: reportedSeconds(reported.get(CACHE_TTL_HEADER)),
    sourceGenerationId: safeSource === "" || safeSource !== sourceGenerationId ? null : safeSource,
  });
}
