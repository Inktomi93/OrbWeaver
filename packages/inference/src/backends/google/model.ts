// Native SDK factories use the resolved key explicitly; a missing key must never select a host environment key.
//
// FORBIDDEN: `name:` on `createGoogle` (no call site sets it, ruled in `docs/law/ai-sdk-surface.md`). The SDK picks its
// options and metadata keys from the factory name (`["googleVertex", "vertex"]` when the name contains "vertex", else
// `["google"]`), and response parts emit `providerMetadata` only under those names. A name containing "vertex" therefore
// re-keys the bag off `google` and silently zeroes its readers: the thought-signature replay reads
// `providerMetadata.google` in `applyReasoningMeta`, `applyTextSignature` and `applyFile` in
// `packages/inference/src/backends/language-model/stream.ts`.

import type { GoogleProvider } from "@ai-sdk/google";
import { createGoogle } from "@ai-sdk/google";
import { resolvedScrubSet, TRAILING_SLASH_RE } from "#backends/http";
import { captureOf, wrapFetch } from "#backends/language-model";
import { mergeUserBody, upstreamEchoOf, withGoogleLogprobs } from "#backends/wire";
import { ProviderError } from "#contract";
import type { GoogleCall } from "./contract.ts";
import { GOOGLE_PLACED_EXTRAS } from "./options.ts";

const MODEL_PREFIX = "models/";

export function googleModelId(model: string): string {
  return model.startsWith(MODEL_PREFIX) ? model.slice(MODEL_PREFIX.length) : model;
}

export function googleBaseUrl(baseUrl: string): string {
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
