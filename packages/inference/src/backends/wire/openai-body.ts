// backends/wire/openai-body — the OpenAI-compatible REQUEST-body helpers for the bodies OUR code still builds
// after the SDK cut-over: the plain-fetch rerank/embed/image-embed POSTs and `transformRequestBody`'s
// include/exclude pass. Pure data shaping — no transport. The secret scrub helpers live here too because the
// wire capture and the "Test endpoint" inspector scrub SERIALIZED bodies (`@orb/kit/secret-redaction` owns
// the both-spellings rule).
//
// The SDK writes the sampler and `tools`/`tool_choice`/`response_format` fields now; `backends/openai-compat/body.ts`
// edits the converted object afterwards.

import { redactKnownSecrets, secretSafeRedactionMarker } from "@orb/kit/secret-redaction";

// Header-name patterns that mark a secret during redaction.
const SECRET_HEADER_RE = /authorization|api[-_]?key|token|secret/i;

// Shape-based fallbacks for the inspector body-preview scrub (hoisted; run per inspection). These are
// DEFENSE-IN-DEPTH only — the primary guarantee is scrubbing the KNOWN secret literals by value. They
// catch the case where an echoing endpoint re-encodes/reshapes the token around a recognizable frame we
// still hold no exact literal for. The token class is CREDENTIAL chars only (`\w.\-+/=`) — it deliberately
// STOPS at a quote / JSON delimiter / whitespace so a reflected token inside a JSON body doesn't swallow
// the surrounding structure (and won't re-consume a marker a prior literal-scrub left).
// Single bounded class, no nesting → ReDoS-safe.
const BEARER_TOKEN_RE = /Bearer\s+[\w.\-+/=]+/gi;
const SK_KEY_RE = /sk-[A-Za-z0-9_-]{16,}/g;

/** Mask secrets in a header map before it is surfaced (observability span / inspector preview).
 *  `Authorization` + any header whose NAME hints at a key/token/secret is replaced; values are never
 *  inspected (the name is the signal). */
export function redactHeaders(headers: Readonly<Record<string, string>>, secrets: readonly string[] = secretHeaderValues(headers)): Record<string, string> {
  const marker = secretSafeRedactionMarker(secrets);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    out[key] = redactKnownSecrets(SECRET_HEADER_RE.test(key) ? marker : value, secrets);
  }
  return out;
}

/** The secret-valued entries of a header map: the VALUE of every header whose NAME hints at a key/token/
 *  secret (the same signal {@link redactHeaders} masks by). These are the exact literals a raw-body scrub
 *  must strip if an endpoint echoes them back. */
export function secretHeaderValues(headers: Readonly<Record<string, string>> | null): string[] {
  if (headers === null) {
    return [];
  }
  const out: string[] = [];
  for (const [key, value] of Object.entries(headers)) {
    if (SECRET_HEADER_RE.test(key) && value.length > 0) {
      out.push(value);
    }
  }
  return out;
}

/**
 * Scrub secret material out of an UNTRUSTED response body before it becomes display-eligible (the BYO
 * "Test endpoint" inspector's `bodyPreview`). An endpoint that echoes the request — httpbin, a debug proxy,
 * a misconfigured BYO server — reflects the plaintext `Authorization: Bearer <apiKey>` (and any custom auth
 * header value) straight back into the body, so the raw body is a secret sink.
 *
 * PRIMARY guarantee: every known secret LITERAL in `secrets` is replaced by value — in its raw AND its
 * JSON-escaped spelling, since most callers hand this a SERIALIZED document (`@orb/kit/secret-redaction` owns
 * that rule) — so an endpoint cannot leak a secret we scrubbed by its exact value, regardless of framing.
 * DEFENSE-IN-DEPTH: `Bearer …` and `sk-…`-shaped substrings are also masked in case the token is
 * re-encoded/reshaped on the way back. Empty values are skipped; every non-empty configured credential is
 * scrubbed even when short. A custom auth header defines the value's secret semantics — collision-driven
 * over-redaction is safer than leakage.
 *
 * ORDER IS LOAD-BEARING: the by-value belt runs FIRST, on intact text. The shape sweep's token class
 * stops at a `\`, so on an ESCAPED credential inside a `Bearer …` frame it used to bite the literal in half
 * (masking `Bearer byo`, leaving the rest of the key standing) — and with the literal now fragmented, both
 * spellings were absent and nothing else could catch it. Running the primary belt first cannot be undone by
 * the sweep afterwards: the sweep's class excludes the marker, so it never re-consumes a redacted span.
 * The PRICE of that order, stated rather than hidden: if an endpoint reflects a token that has our exact
 * literal as a strict PREFIX (`Bearer <ourKey><suffix>`), the literal pass leaves `Bearer █<suffix>` and the
 * sweep stops at the marker, so the suffix — which is NOT our credential — survives. Removing OUR literal is
 * the guarantee; masking an unknown superstring is the bonus, and a bonus never outranks the guarantee.
 */
export function redactSecretsFromText(text: string, secrets: readonly string[]): string {
  const marker = secretSafeRedactionMarker(secrets);
  const scrubbed = redactKnownSecrets(text, secrets);
  return scrubbed.replace(BEARER_TOKEN_RE, `Bearer ${marker}`).replace(SK_KEY_RE, marker);
}

/**
 * Apply a user's per-endpoint body transforms: merge `includeBody` over the base (user wins), then strip
 * `excludeBody` keys (applied LAST so a user can remove a field the endpoint rejects even if `includeBody`
 * re-added it). Shallow by design. Rebuilds the object rather than `delete`-ing (delete is banned + deopts
 * the shape).
 */
export function applyIncludeExclude(
  base: Readonly<Record<string, unknown>>,
  includeBody: Readonly<Record<string, unknown>> | null,
  excludeBody: readonly string[] | null,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base, ...(includeBody ?? {}) };
  if (excludeBody === null || excludeBody.length === 0) {
    return merged;
  }
  const exclude = new Set(excludeBody);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(merged)) {
    if (!exclude.has(key)) {
      out[key] = value;
    }
  }
  return out;
}
