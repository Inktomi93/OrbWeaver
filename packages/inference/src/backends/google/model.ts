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
import { captureOf, replyBodyLimitOf, wrapFetch } from "#backends/language-model";
import { upstreamEchoOf, userBodyOf, withGoogleLogprobs } from "#backends/wire";
import { ownText, ProviderError } from "#contract";
import type { GoogleCall } from "./contract.ts";
import { GOOGLE_PLACED_EXTRAS } from "./extras.ts";

export function googleBaseUrl(baseUrl: string): string {
  return baseUrl.replace(TRAILING_SLASH_RE, "");
}

export function googleProviderFor(call: GoogleCall): GoogleProvider {
  const { connection, deps, warnings } = call;
  // The Gemini API answers no request without a key, so a keyless row is refused here by name rather than sent to fail.
  // Messages and chat completions let a keyless row through because a user's own server on those wires may need none.
  if (connection.credential.secret === null || connection.credential.secret.length === 0) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`Google connection requires an API key` });
  }
  return createGoogle({
    apiKey: connection.credential.secret,
    baseURL: googleBaseUrl(connection.baseUrl),
    ...(connection.transport?.headers === undefined ? {} : { headers: connection.transport.headers }),
    generateId: deps.ids.unprefixed,
    fetch: wrapFetch({
      fetch: deps.fetch,
      now: deps.now,
      secrets: resolvedScrubSet(connection),
      label: call.label,
      upstreamEcho: upstreamEchoOf(connection),
      // The logprob ask goes in before the user's own body, which outranks every computed field.
      shapeBody: (body: Record<string, unknown>): Record<string, unknown> =>
        userBodyOf(withGoogleLogprobs(body, call.logprobs), connection, GOOGLE_PLACED_EXTRAS, warnings),
      capture: captureOf(deps, call),
      successLimit: replyBodyLimitOf(call.api),
    }),
  });
}
