// Native SDK factories use the resolved key explicitly; a missing key must never select a host environment key.
//
// FORBIDDEN: `name:` on `createGoogle` (no call site sets it — ruled in `ai-sdk-surface.md`). The SDK picks
// the options/metadata keys from the factory name:
// `providerOptionsNames = config.provider.includes("vertex") ? ["googleVertex", "vertex"] : ["google"]`
// (`@ai-sdk/google@4.0.133`, whose default name is `"google.generative-ai"`), and
// the response parts emit `providerMetadata` ONLY under those names (`wrapProviderMetadata`, which builds its
// keys from that same list).
// A name containing "vertex" therefore re-keys the bag off `google` and silently zeroes its readers — the
// thought-signature replay reads `providerMetadata.google` in `applyReasoningMeta`, `applyTextSignature` and
// `applyContentPart` in `packages/inference/src/backends/v4/stream.ts`.

import type { GoogleProvider } from "@ai-sdk/google";
import { createGoogle } from "@ai-sdk/google";
import type { GoogleCall } from "#contract";
import { ProviderError } from "#contract";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { TRAILING_SLASH_RE } from "../http/wire-literals.ts";
import { captureOf, wrapFetch } from "../v4/fetch.ts";
import { withGoogleLogprobs } from "../wire/logprobs.ts";
import { upstreamEchoOf } from "../wire/upstream-echo.ts";
import { mergeUserBody } from "../wire/user-body.ts";
import { GOOGLE_PLACED_EXTRAS } from "./options.ts";

const MODEL_PREFIX = "models/";

export function googleModelId(model: string): string {
  return model.startsWith(MODEL_PREFIX) ? model.slice(MODEL_PREFIX.length) : model;
}

export function googleBaseUrl(baseUrl: string | null): string {
  if (baseUrl === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: "Google connection carries no base URL" });
  }
  return baseUrl.replace(TRAILING_SLASH_RE, "");
}

export function googleProviderFor(call: GoogleCall): GoogleProvider {
  const { connection, deps, warnings } = call;
  if (connection.credential.secret === null || connection.credential.secret.length === 0) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: "Google connection requires an API key" });
  }
  return createGoogle({
    apiKey: connection.credential.secret,
    baseURL: googleBaseUrl(connection.baseUrl),
    ...(connection.transport?.headers === undefined ? {} : { headers: connection.transport.headers }),
    generateId: deps.ids.unprefixed,
    fetch: wrapFetch({
      fetch: deps.fetch,
      secrets: resolvedScrubSet(connection),
      label: call.label,
      responseMap: undefined,
      reasoningKeys: undefined,
      upstreamEcho: upstreamEchoOf(connection),
      // The logprob ask goes in before the user's own body, which outranks every computed field.
      shapeBody: (body: Record<string, unknown>): Record<string, unknown> =>
        mergeUserBody(withGoogleLogprobs(body, call.logprobs), connection.extras, GOOGLE_PLACED_EXTRAS, warnings),
      capture: captureOf(deps, call),
    }),
  });
}
