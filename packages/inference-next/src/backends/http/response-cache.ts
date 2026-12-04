// Request controls override configured cache headers without changing unrelated headers.

import type { CachePolicy, CachePolicyContext, Dialect, GenerationCapability, ResponseCache, Task } from "@orb/contracts/inference";
import { builtinProvider, PROMPT_CACHE_RETENTIONS, responseCacheSchema } from "@orb/contracts/inference";
import type { ResponseCacheControl } from "@orb/contracts/preset";
import { RESPONSE_CACHE_TTL_BOUNDS } from "@orb/contracts/preset";
import type { ChatId } from "@orb/kit/ids";
import type { ProviderScrubSet, Resolved } from "#contract";
import { redactSecretsFromText } from "../wire/openai-body.ts";

const CACHE_ENABLED_HEADER = "x-openrouter-cache";
const CACHE_TTL_HEADER = "x-openrouter-cache-ttl";
const CACHE_REFRESH_HEADER = "x-openrouter-cache-clear";
const CACHE_STATUS_HEADER = "x-openrouter-cache-status";
const CACHE_AGE_HEADER = "x-openrouter-cache-age";
const CACHE_SOURCE_HEADER = "x-openrouter-cache-source-id";
const PROMPT_RETENTION_KEY = "prompt_cache_retention";

function configuredRetention(connection: Pick<Resolved, "transport" | "extras" | "wire" | "dialect">): CachePolicyContext["configuredRetention"] {
  const transport = connection.transport;
  if (transport?.excludeBody?.includes(PROMPT_RETENTION_KEY) === true) {
    return { owned: true, value: null };
  }
  const included = transport?.includeBody;
  const extras = connection.wire === "openai-compat" && effectiveDialectOf(connection) !== "openrouter" ? connection.extras : null;
  const body = included !== undefined && Object.hasOwn(included, PROMPT_RETENTION_KEY) ? included : extras;
  const owned = body !== null && Object.hasOwn(body, PROMPT_RETENTION_KEY);
  return { owned, value: PROMPT_CACHE_RETENTIONS.find((value) => value === body?.[PROMPT_RETENTION_KEY]) ?? null };
}

/** Normalize configured HTTP controls without exposing arbitrary headers in the policy context. */
function configuredResponseCache(headers: Readonly<Record<string, string>> | undefined): ResponseCacheControl {
  const configured = new Headers(headers);
  const enabled = configured.get(CACHE_ENABLED_HEADER);
  const ttl = configured.get(CACHE_TTL_HEADER);
  const refresh = configured.get(CACHE_REFRESH_HEADER);
  const ttlSeconds = configuredTtl(ttl);
  return {
    ...(enabled === null ? {} : { enabled: enabled.toLowerCase() === "true" }),
    ...(ttlSeconds === undefined ? {} : { ttlSeconds }),
    ...(refresh === null ? {} : { refresh: refresh.toLowerCase() === "true" }),
  };
}

function configuredTtl(value: string | null): number | undefined {
  if (value === null || !/^\d/u.test(value)) {
    return;
  }
  return Math.min(RESPONSE_CACHE_TTL_BOUNDS.max, Math.max(RESPONSE_CACHE_TTL_BOUNDS.min, Number.parseInt(value, 10)));
}

/** The compatible transport's effective dialect, shared by factory, execution and readback projection. The
 *  resolved route states it: a row may speak several protocols, and each openai-compat route names its package. */
export function effectiveDialectOf(connection: Pick<Resolved, "dialect">): Dialect {
  return connection.dialect;
}

/** Whether the route reaches OpenRouter. The openai-compat wire says so with its dialect. The Messages wire has no
 *  dialect, so a row reaches OpenRouter's `/messages` by pointing its base URL there. */
function reachesOpenRouter(connection: Pick<Resolved, "wire" | "dialect" | "baseUrl">): boolean {
  if (connection.wire === "openai-compat") {
    return effectiveDialectOf(connection) === "openrouter";
  }
  const openRouterOrigin = builtinProvider("openrouter")?.baseUrl;
  return (
    connection.wire === "anthropic-messages" &&
    connection.baseUrl !== null &&
    openRouterOrigin !== undefined &&
    URL.parse(connection.baseUrl)?.origin === URL.parse(openRouterOrigin)?.origin
  );
}

/** Only implemented OpenRouter endpoints documented by the response-cache contract are eligible: chat completions,
 *  `/responses` and `/messages` (https://openrouter.ai/docs/guides/features/response-caching). */
export function responseReplaySupportedFor(connection: Pick<Resolved, "wire" | "dialect" | "features" | "task" | "baseUrl">): boolean {
  if (!reachesOpenRouter(connection)) {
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
  connection: Pick<Resolved, "promptCache" | "transport" | "wire" | "dialect" | "factsModel" | "extras">,
  responseReplaySupported: boolean,
): CachePolicyContext {
  return {
    wire: connection.wire,
    dialect: connection.wire === "openai-compat" ? effectiveDialectOf(connection) : null,
    factsModel: connection.factsModel,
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
  if (ttl !== null) {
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
export interface ImplicitPromptCacheFields {
  readonly retention: CachePolicy["implicit"]["retention"];
  readonly key: ChatId | null;
  readonly breakpoint: { readonly mode: "implicit" | "explicit"; readonly ttl: "30m" } | null;
}

export function implicitPromptCacheFields(
  policy: CachePolicy,
  generation: GenerationCapability | undefined,
  chatId: ChatId | undefined,
): ImplicitPromptCacheFields {
  return {
    retention: policy.implicit.retention,
    key: generation?.turns?.promptCacheKey === true && chatId !== undefined ? chatId : null,
    breakpoint: policy.prefix.format === "openai-breakpoint" ? { mode: policy.implicit.disableApplied ? "explicit" : "implicit", ttl: "30m" } : null,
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
