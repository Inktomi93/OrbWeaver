// The secret scrubs for headers and serialized bodies. They sit in the transport floor because every error reader, the
// wire capture and the "Test endpoint" inspector scrub with them (`@orb/kit/secret-redaction` owns the both-spellings rule).
//
// THE DECLARED-HEADER RULE decides which values of a connection's user-declared headers (`transport.headers`) are
// credential material, scrubbed by value from every error, capture and inspector view, and masked where a header map is
// shown. A value counts when its header's NAME hints at a credential and the value is as long as a password
// (`PASSWORD_VALUE_MIN`), or when the VALUE is long enough to be a key (`KEY_VALUE_MIN`), whatever the name. The
// connection's own secret is scrubbed by value under any name anyway. A hinted name's value is still masked whole where
// the header map is shown, at any length. A shorter hinted value is a name that matched by accident (`X-Cache-Key: on`);
// scrubbed by value, it would mask that word inside every other word of every text.
// Two alternatives lose:
//   • The name alone: a header name is whatever the user's server reads, so a key under `X-Upstream-Route` would show.
//   • Every declared value: a short ordinary value (`X-Debug: 1`) would then be masked wherever it occurs, which garbles
//     every error and preview, and breaks the captured request body, which `../language-model/fetch.ts` parses again
//     after the scrub.
// The price: a long ordinary value under an unhinted name (a referer URL, an app title) is masked too. Collision-driven
// over-redaction is safer than leakage.

import { KEY_VALUE_MIN, PASSWORD_VALUE_MIN, redactKnownSecrets, secretSafeRedactionMarker } from "@orb/kit/secret-redaction";

// Header-name patterns that mark a credential: `auth` covers `Authorization` and `X-Custom-Auth`, `key` covers
// `X-Api-Key`, `X-Auth-Key` and `Ocp-Apim-Subscription-Key`.
const SECRET_HEADER_RE = /auth|key|token|secret|pass(?:word|wd)|credential|cookie/i;

// Shape-based fallbacks for the inspector body-preview scrub. These are
// DEFENSE-IN-DEPTH only — the primary guarantee is scrubbing the KNOWN secret literals by value. They
// catch the case where an echoing endpoint re-encodes/reshapes the token around a recognizable frame we
// still hold no exact literal for. The token class is CREDENTIAL chars only (`\w.\-+/=`) — it deliberately
// STOPS at a quote / JSON delimiter / whitespace so a reflected token inside a JSON body doesn't swallow
// the surrounding structure (and won't re-consume a marker a prior literal-scrub left).
// Single bounded class, no nesting → ReDoS-safe.
const BEARER_TOKEN_RE = /Bearer\s+[\w.\-+/=]+/gi;
const SK_KEY_RE = /sk-[A-Za-z0-9_-]{16,}/g;

/** Mask secrets in a header map before it is surfaced (the inspector's shown request). A header whose NAME hints at a
 *  credential is replaced whole; every other value is scrubbed of `secrets` by value, which holds the connection's
 *  secret and its declared credential headers ({@link secretHeaderValues}). */
export function redactHeaders(headers: Readonly<Record<string, string>>, secrets: readonly string[]): Record<string, string> {
  const marker = secretSafeRedactionMarker(secrets);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    out[key] = redactKnownSecrets(SECRET_HEADER_RE.test(key) ? marker : value, secrets);
  }
  return out;
}

/** The credential values of a user-declared header map, by the declared-header rule in this file's header. These are
 *  the exact literals a raw-body scrub must strip if an endpoint echoes them back. */
export function secretHeaderValues(headers: Readonly<Record<string, string>> | null): string[] {
  if (headers === null) {
    return [];
  }
  const out: string[] = [];
  for (const [key, value] of Object.entries(headers)) {
    if (value.length >= KEY_VALUE_MIN || (value.length >= PASSWORD_VALUE_MIN && SECRET_HEADER_RE.test(key))) {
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
 * scrubbed even when short (a declared header's value is one by the rule in this file's header). A custom auth header
 * defines the value's secret semantics — collision-driven over-redaction is safer than leakage.
 *
 * ORDER MATTERS: the by-value pass runs FIRST, on intact text. The shape sweep's token class stops at a `\`, so on an
 * ESCAPED credential inside a `Bearer …` frame it would bite the literal in half, fragment it, and leave no spelling
 * for the by-value pass to match. The sweep's class excludes the marker, so it never re-consumes a redacted span.
 * The PRICE of that order: if an endpoint reflects a token that has our exact literal as a strict PREFIX
 * (`Bearer <ourKey><suffix>`), the literal pass leaves `Bearer █<suffix>` and the sweep stops at the marker, so the
 * suffix — which is NOT our credential — survives. Removing OUR literal is the guarantee; masking an unknown
 * superstring is the bonus, and a bonus never outranks the guarantee.
 */
export function redactSecretsFromText(text: string, secrets: readonly string[]): string {
  const marker = secretSafeRedactionMarker(secrets);
  const scrubbed = redactKnownSecrets(text, secrets);
  return scrubbed.replace(BEARER_TOKEN_RE, `Bearer ${marker}`).replace(SK_KEY_RE, marker);
}
