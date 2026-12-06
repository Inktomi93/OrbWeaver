// The `anthropic-messages` model factory — one `LanguageModelV4` per CALL over `@ai-sdk/anthropic`
// (`createAnthropic({ apiKey, baseURL, fetch })`). Per call so the wrapped fetch closes over this
// call's capture context. The row's `baseUrl` is the API ORIGIN; the SDK wants the `/v1` prefix.
//
// FORBIDDEN: `name:` on `createAnthropic` (neither factory in this package takes it, and no call site sets
// it — ruled in `ai-sdk-surface.md`). The SDK derives the options/metadata key from the factory name,
// `providerOptionsName = provider.split(".")[0]` — the chat path's `getProviderOptionsName` applies the same
// rule, and the default name `"anthropic.messages"` splits to `"anthropic"` (`@ai-sdk/anthropic@4.0.85`) —
// and that key re-keys BOTH the `providerOptions` it reads (`customProviderOptions`) and the `providerMetadata`
// it re-emits (`providerMetadata[providerOptionsName]`, gated on `usedCustomProviderKey`). Our readers key on
// `anthropic` — the thinking-drop alarm (`prefixBindingDropsOf` in
// `packages/inference/src/backends/wire/provider-metadata.ts`) and the refusal taxonomy
// (`packages/inference/src/backends/anthropic-messages/refusal.ts`) — so a renamed factory silently zeroes
// them.

import { createAnthropic } from "@ai-sdk/anthropic";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { builtinProvider } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import type { Resolved } from "#contract";
import { ProviderError } from "#contract";
import type { AnthropicCall } from "#src/contract/anthropic-backend.ts";
import { responseCacheHeaders } from "../http/response-cache.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { TRAILING_SLASH_RE } from "../http/wire-literals.ts";
import { captureOf, wrapFetch } from "../v4/fetch.ts";
import { upstreamEchoOf } from "../wire/upstream-echo.ts";
import { mergeUserBody } from "../wire/user-body.ts";
import { ANTHROPIC_PLACED_EXTRAS } from "./extras.ts";

const V1_PATH = "/v1";

/** The `providerOptions` key the anthropic converter reads. */

const OUTPUT_CONFIG_KEY = "output_config";

/** The request body with the planned schema in `output_config.format`, where the SDK wrote one. */
function withPlannedSchema(body: Record<string, unknown>, schema: Record<string, unknown>): Record<string, unknown> {
  const config = body[OUTPUT_CONFIG_KEY];
  const format = isPlainObject(config) ? config["format"] : undefined;
  if (!(isPlainObject(config) && isPlainObject(format))) {
    return body;
  }
  return { ...body, [OUTPUT_CONFIG_KEY]: { ...config, format: { ...format, schema } } };
}

/** Only the direct Anthropic service is qualified for the tool-examples beta header. */
export function supportsToolInputExamples(connection: Pick<Resolved, "api" | "wire" | "baseUrl">): boolean {
  const directOrigin = builtinProvider("anthropic")?.baseUrl;
  return (
    connection.api === "anthropic-messages" &&
    connection.wire === "anthropic-messages" &&
    connection.baseUrl !== null &&
    directOrigin !== undefined &&
    URL.parse(connection.baseUrl)?.origin === directOrigin
  );
}

export function anthropicBaseUrl(connection: Pick<Resolved, "baseUrl">, label: string): string {
  if (connection.baseUrl === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: the connection carries no base URL` });
  }
  const origin = connection.baseUrl.replace(TRAILING_SLASH_RE, "");
  return origin.endsWith(V1_PATH) ? origin : `${origin}${V1_PATH}`;
}

export function anthropicModelFor(call: AnthropicCall): LanguageModelV4 {
  const { connection, deps } = call;
  const planned = call.plannedSchema;
  const provider = createAnthropic({
    baseURL: anthropicBaseUrl(connection, call.label),
    ...(connection.credential.secret !== null ? { apiKey: connection.credential.secret } : {}),
    // OpenRouter's response replay covers `/messages` (https://openrouter.ai/docs/guides/features/response-caching).
    ...(call.cachePolicy?.replay.supported === true ? { headers: responseCacheHeaders({ plan: call.cachePolicy }) } : {}),
    generateId: deps.ids.unprefixed,
    fetch: wrapFetch({
      fetch: deps.fetch,
      secrets: resolvedScrubSet(connection),
      label: call.label,
      responseMap: undefined,
      reasoningKeys: undefined,
      upstreamEcho: upstreamEchoOf(connection),
      translateResponse: call.translateResponse,
      shapeBody: (body: Record<string, unknown>): Record<string, unknown> =>
        mergeUserBody(
          { ...(planned === undefined ? body : withPlannedSchema(body, planned)), ...call.samplerBody },
          connection.extras,
          ANTHROPIC_PLACED_EXTRAS,
          call.warnings,
        ),
      capture: captureOf(deps, call),
    }),
  });
  return provider.chat(connection.model);
}
