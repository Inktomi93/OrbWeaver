// packages/inference/src/backends/http/sanitize.ts — wire-level error hygiene. An upstream error body (an
// HTML 502 page, a control-char-laced binary blob, an arbitrary provider message) must never reach a log
// line, a debug span, or the UI verbatim. `sanitizeApiError` strips control chars + markup and length-caps.
//
// SECURITY: this is the wire-level secret/markup hygiene seam the providers contract names
// (`../../contract/errors.ts`) — the error CORE never holds plaintext key material, so this is the belt that
// scrubs an upstream-derived string before it crosses into observability or a `ProviderError.message`.
//
// ORDER LAW — SCRUB BEFORE YOU MANGLE (the sibling half of `redactSecretsFromText`'s spellings rule).
// `sanitizeApiError` MUTATES its input: it replaces every `<…>` span with a space, drops C0
// controls, collapses whitespace and hard-caps at {@link DEFAULT_SANITIZE_MAX_LEN}. Each of those edits can
// bite a KNOWN credential literal in half — `k<x>ey` becomes `k ey`, a key straddling the cap loses its
// tail — and once the literal is fragmented NEITHER its raw nor its JSON-escaped spelling matches, so the
// by-value belt (`redactSecretsFromText`) never reaches the remainder and the fragment rides
// `ProviderError.message` into the `securityEvent` + the credential audit row. So every caller spells
// it `sanitizeApiError(redactSecretsFromText(x, secrets))`: the by-value belt reads INTACT text, and the
// cap applies to already-scrubbed bytes. The reverse composition is a leak, not a style choice.
// Safe in this order because nothing the scrub emits is mangled by this function: the redaction markers
// (`█ ■ ◆ ● ¤ § ¶ ※`) are neither C0 controls nor markup, and `Bearer █` survives the whitespace collapse.
// DECODE BEFORE BOTH: both passes judge the text a reader will see, so a JSON body's `\u` escapes are decoded
// first (`decodedJsonText`), and words pulled out of a parsed body are scrubbed and sanitized after the parse.
//
// NOTE: `ProviderError.message` is a plain `string`, so a brand on the RESULT would carry no compile-time
// obligation here and `sanitizeApiError` returns `string`. The brand this file DOES carry is on the INPUT
// side: `ProviderScrubSet`, which does carry an obligation — a credential-bearing boundary cannot omit or
// fake its scrub set.
//
// THE `includeBody` ARM — which user-authored BODY values count as credential material. A BYO
// endpoint may authenticate by a BODY FIELD rather than a header (`includeBody: {"api_key": "…"}`), and
// that literal reaches the same sinks the apiKey does: `providerErrorFromHttp`'s message (a `securityEvent`
// plus the credential audit row), the runner's captured wire body, and the
// "Test endpoint" inspector's displayed request + echoed response. The chosen rule is a NAMED ALLOWLIST of
// credential KEY NAMES ({@link SECRET_BODY_KEYS}), matched on the normalized key at any depth, collecting
// STRING leaves only. The three arms this beat, and why:
//   • "every string value" — `includeBody` is also where routing/sampling strings live (`provider`,
//     `stop`, a served model name). Scrubbing those BY VALUE deletes them from every wire capture and
//     provider error that mentions them, blinding the fidelity harness the captures exist for.
//   • `SECRET_HEADER_RE` (the header-NAME signal, `…|token|secret`) — it matches `max_tokens`,
//     `min_tokens` and `stop_token_ids`, all ordinary body fields. Header names are unpredictable so a
//     regex is right there; body key names collide with the sampling vocabulary, so a regex is wrong here.
//   • a per-credential "this field is secret" marking at authoring time — the precise answer, but it needs
//     a contract field + form control the authoring surface does not have, and a user who forgets to tick
//     it leaks silently. Fail-safe beats precise on a credential boundary.
// LIMITS, stated rather than hidden: a wholly novel key spelling is outside the allowlist (the `Bearer …`
// / `sk-…` shape sweep in `redactSecretsFromText` is the defense-in-depth behind it, and a new spelling is
// a one-line edit here), and a NON-string value is skipped — scrubbing a number by value would blank every
// unrelated occurrence of those digits. Over-redaction inside a credential-named subtree is deliberate:
// the key name declares the semantics, exactly as it does for a custom auth header.

import { parseJsonText } from "@orb/kit/json";
import { replaceAngleSpans } from "@orb/kit/strings";
import type { ProviderScrubSet } from "#contract";
import type { ScrubSource } from "#src/contract/http.ts";
import { secretHeaderValues } from "../wire/openai-body.ts";

const DEFAULT_SANITIZE_MAX_LEN = 500;

/**
 * Strip control chars (C0, DEL and C1, preserving `\n`/`\t`), bidi format controls and HTML/XML tags from an
 * upstream error string, collapse whitespace, and cap the length (a truncation marker is appended past the cap).
 * Idempotent on already-clean text (the passes are no-ops), so a classifier may call it on every message —
 * including known-safe literals — without measurable cost.
 */
export function sanitizeApiError(raw: string, maxLen: number = DEFAULT_SANITIZE_MAX_LEN): string {
  // Controls (C1 holds the 8-bit terminal introducers) and bidi overrides, which reorder what a reader sees of the
  // message around them; tab, newline and carriage return stay for the whitespace collapse below.
  let cleaned = raw.replace(/[[\p{Cc}\p{Bidi_Control}]--[\t\n\r]]/gv, "");
  // Replace each HTML/XML tag with a single space so adjacent tag-wrapped tokens don't fuse
  // ("<h1>Foo</h1><p>Bar</p>" → "Foo Bar", not "FooBar"); an upstream HTML error page would otherwise
  // leak a wall of markup into our logs.
  cleaned = replaceAngleSpans(cleaned, " ", true);
  // Collapse runs of whitespace (from tag stripping or the raw body) into a single space.
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  if (cleaned.length > maxLen) {
    cleaned = `${cleaned.slice(0, maxLen)}… [truncated]`;
  }
  return cleaned;
}

/**
 * A JSON body re-spelled with its `\u` escapes decoded, or the text as given when it is not whole JSON. Run it
 * before the scrub and the sanitizer: an escape hides a markup tag, a control, a bidi override or a credential
 * from both, and a reader of the message sees the decoded text. `JSON.stringify` spells a decoded control as an
 * escape again, so the result carries no raw control a decode created.
 */
export function decodedJsonText(text: string): string {
  const parsed = parseJsonText(text);
  return parsed === undefined ? text : JSON.stringify(parsed);
}

const NO_SECRET_LITERALS: readonly string[] = Object.freeze([]);

/**
 * The ONE spelling for an HTTP boundary that carries NO credential — the public OpenRouter `/models`
 * catalog and the diagnostic peel whose result is regex-tested and discarded.
 *
 * It is not "an empty scrub set": it is the claim that there is nothing to scrub, and
 * `providerErrorFromHttp` reads it as the licence to retain the RAW error as `cause` for diagnosability.
 * Never reach for it to satisfy `tsc` on a keyed path — that is the exact hole the brand closes.
 */
export const NO_PROVIDER_SECRETS: ProviderScrubSet = scrubSetOf(NO_SECRET_LITERALS);

/**
 * Every plaintext literal a resolved connection can leak: the secret itself, EVERY secret-valued
 * user-authored header (an arbitrary endpoint's auth header name is unpredictable, so the header NAME is the
 * signal — `secretHeaderValues`), and the credential-named string leaves of `transport.includeBody` (the file
 * header states that arm and its limits). The ONE legal mint of a credential-derived {@link ProviderScrubSet}
 * — an encapsulated cast, the same shape the `ResolvedSecret` brand's own factory home uses.
 *
 * A keyless row (an open endpoint, local-light) yields an EMPTY set here, and that is NOT the same fact as
 * {@link NO_PROVIDER_SECRETS}: a credential was still handled, so the classifier keeps its reconstructed
 * cause. Never "optimise" an empty result into the keyless constant.
 */
export function resolvedScrubSet(source: ScrubSource): ProviderScrubSet {
  return scrubSetOf(resolvedSecretLiterals(source));
}

// The brand's one mint: the keyless constant and a resolved connection's literals are the only scrub sets.
function scrubSetOf(literals: readonly string[]): ProviderScrubSet {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 4: the ProviderScrubSet brand mints only at this seam (UNSAFE_CAST_HOMES)
  return literals as ProviderScrubSet;
}

/** The unbranded half of {@link resolvedScrubSet}. */
function resolvedSecretLiterals(source: ScrubSource): readonly string[] {
  const secret = source.credential.secret;
  const headers = source.transport?.headers ?? null;
  const includeBody = source.transport?.includeBody ?? null;
  return [...(secret !== null && secret.length > 0 ? [secret] : []), ...secretHeaderValues(headers), ...includeBodySecretLiterals(includeBody)];
}

/** Body keys whose VALUE is credential material, normalized (lowercased, separators dropped) so `api_key`,
 *  `apiKey` and `X-Api-Key` are one entry. A CLOSED set — see the file header for why this is a named
 *  allowlist and not the header-name regex. */
const SECRET_BODY_KEYS: ReadonlySet<string> = new Set([
  "accesskey",
  "accesstoken",
  "apikey",
  "apisecret",
  "auth",
  "authorization",
  "authtoken",
  "bearer",
  "clientsecret",
  "idtoken",
  "key",
  "passphrase",
  "passwd",
  "password",
  "pwd",
  "refreshtoken",
  "secret",
  "secretkey",
  "sessionkey",
  "token",
  "xapikey",
]);

const KEY_SEPARATOR_RE = /[-_. ]/g;

function isSecretBodyKey(key: string): boolean {
  return SECRET_BODY_KEYS.has(key.toLowerCase().replace(KEY_SEPARATOR_RE, ""));
}

// File-local: narrow an unknown to a string-keyed record (arrays are handled before this is reached).
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

/** One node of the `includeBody` walk. `secret` = "this node sits inside a credential-named subtree". */
interface BodyWalkFrame {
  readonly value: unknown;
  readonly secret: boolean;
}

/** The children of one frame. An array's items inherit the flag (a list under `api_key` is all secret); an
 *  object's entries gain it from their OWN key, so a credential nested under an ordinary key is still found. */
function bodyWalkChildren(frame: BodyWalkFrame): BodyWalkFrame[] {
  if (Array.isArray(frame.value)) {
    return frame.value.map((item: unknown): BodyWalkFrame => ({ value: item, secret: frame.secret }));
  }
  if (isRecord(frame.value)) {
    return Object.entries(frame.value).map(([key, value]): BodyWalkFrame => ({ value, secret: frame.secret || isSecretBodyKey(key) }));
  }
  return [];
}

/** The string leaves living under a credential-named key anywhere in a user-authored `includeBody`. The
 *  walk is ITERATIVE: the tree is arbitrary user JSON, and a recursive one would be bounded by the call
 *  stack rather than by us. */
function includeBodySecretLiterals(includeBody: Readonly<Record<string, unknown>> | null): string[] {
  if (includeBody === null) {
    return [];
  }
  const out: string[] = [];
  const pending: BodyWalkFrame[] = [{ value: includeBody, secret: false }];
  for (let frame = pending.pop(); frame !== undefined; frame = pending.pop()) {
    if (typeof frame.value === "string") {
      if (frame.secret && frame.value.length > 0) {
        out.push(frame.value);
      }
      continue;
    }
    pending.push(...bodyWalkChildren(frame));
  }
  return out;
}

export type { ScrubSource } from "#src/contract/http.ts";
