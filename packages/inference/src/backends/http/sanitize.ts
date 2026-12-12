// Wire-level error hygiene. An upstream error body (an HTML 502 page, a control-char-laced binary blob, an arbitrary
// provider message) must never reach a log line, a debug span or the UI verbatim. `sanitizeApiError` strips control
// characters and markup and caps the length.
//
// SECURITY: the error core never holds plaintext key material (`../../contract/errors.ts`), so this file is where an
// upstream-derived string is scrubbed before it crosses into observability or a `ProviderError.message`.
//
// ORDER LAW: scrub before you mangle. `sanitizeApiError` mutates its input: it replaces every `<…>` span with a space,
// drops C0 controls, collapses whitespace and hard-caps at `DEFAULT_SANITIZE_MAX_LEN`. Each edit can cut a known
// credential literal in half (`k<x>ey` becomes `k ey`, a key straddling the cap loses its tail), and a fragmented literal
// matches neither its raw nor its JSON-escaped spelling, so the by-value scrub (`redactSecretsFromText`) never reaches the
// remainder and the fragment rides `ProviderError.message` into the `securityEvent` and the credential audit row. Every
// caller therefore goes through `scrubbedText`, which scrubs intact text and caps already-scrubbed bytes. The reverse
// composition is a leak. The scrub's redaction markers
// (`█ ■ ◆ ● ¤ § ¶ ※`) are neither C0 controls nor markup, so `Bearer █` survives the whitespace collapse.
// Decode before both: a JSON body's `\u` escapes are decoded first (`decodedJsonText`), and words pulled out of a parsed
// body are scrubbed and sanitized after the parse.
//
// `ProviderError.message` is a plain `string`, so a brand on the result would carry no compile-time obligation and
// `sanitizeApiError` returns `string`. The brand this file carries is on the input side: `ProviderScrubSet`, which means a
// credential-bearing boundary cannot omit or fake its scrub set.
//
// THE `includeBody` ARM decides which user-authored body values count as credential material. A BYO endpoint may
// authenticate by a body field rather than a header (`includeBody: {"api_key": "…"}`), and that literal reaches the same
// sinks the API key does: `providerErrorFromHttp`'s message, the runner's captured wire body, and the "Test endpoint"
// inspector's displayed request and echoed response. The rule is a named allowlist of credential key names
// (`SECRET_BODY_KEYS`), matched on the normalized key at any depth, collecting string leaves only. Three alternatives lose:
//   • Every string value: `includeBody` also holds routing and sampling strings (`provider`, `stop`, a served model name),
//     and scrubbing those by value deletes them from every wire capture and provider error that mentions them.
//   • `SECRET_HEADER_RE`, the header-name signal in `./secret-scrub.ts`: it matches `max_tokens`, `min_tokens` and
//     `stop_token_ids`, all ordinary body fields. Header names are unpredictable, so a regex fits there; body key names
//     collide with the sampling vocabulary.
//   • A per-credential "this field is secret" mark at authoring time: it needs a contract field and a form control the
//     authoring surface does not have, and a user who forgets to tick it leaks silently. Fail-safe beats precise here.
// Limits: a wholly novel key spelling is outside the allowlist (the `Bearer …` and `sk-…` shape sweep in
// `redactSecretsFromText` is the backstop, and a new spelling is a one-line edit here), and a non-string value is skipped,
// because scrubbing a number by value would blank every unrelated occurrence of those digits. Over-redaction inside a
// credential-named subtree is deliberate: the key name declares the semantics, as it does for a custom auth header.

import { errorMessage } from "@orb/kit/error-message";
import { isPlainObject } from "@orb/kit/guards";
import { parseJsonText } from "@orb/kit/json";
import { replaceAngleSpans } from "@orb/kit/strings";
import type { ProviderScrubSet } from "#contract";
import { ProviderError } from "#contract";
import type { ScrubSource } from "#src/contract/http.ts";
import { redactSecretsFromText, secretHeaderValues } from "./secret-scrub.ts";

export const DEFAULT_SANITIZE_MAX_LEN = 500;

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

/** Upstream text as it may reach a log line, a span or a `ProviderError.message`: scrubbed of `secrets` on intact
 *  text first, then sanitized (the order law in the file header). */
export function scrubbedText(raw: string, secrets: ProviderScrubSet, maxLen: number = DEFAULT_SANITIZE_MAX_LEN): string {
  return sanitizeApiError(redactSecretsFromText(raw, secrets), maxLen);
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
 * Every plaintext literal a resolved connection can leak: the secret itself, every credential value of the
 * user-authored headers (by the declared-header rule in `./secret-scrub.ts`: a credential-hinting name, or a value long
 * enough to be a key under any name), and the credential-named string leaves of `transport.includeBody` (the file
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

// The built-in classes a rebuilt error keeps. A reader tells our own programming error from the transport's refusal by the
// class at the end of the cause chain (`../wire/model-listing.ts`), and each of these constructs from a message alone.
const REBUILT_ERROR_CLASSES = [TypeError, RangeError, ReferenceError, SyntaxError, EvalError, URIError] as const;

/**
 * A thrown value rebuilt so a credential-bearing boundary may keep it: each link of its `cause` chain keeps its built-in
 * class (a plain `Error` for any other) and its system `code` (`ECONNREFUSED`), with its message scrubbed of `secrets`,
 * and nothing else. A reflected body, headers or another enumerable field a logger would serialize does not survive.
 *
 * @param message - the outermost link's message when the caller already holds a safe one (an exited child's status and
 * stderr tail); every inner link is scrubbed from its own.
 */
export function scrubbedError(error: unknown, secrets: ProviderScrubSet, message?: string): Error {
  const text = message ?? scrubbedText(errorMessage(error), secrets);
  if (!(error instanceof Error)) {
    return new Error(text);
  }
  const ErrorClass = REBUILT_ERROR_CLASSES.find((kind) => error instanceof kind) ?? Error;
  const rebuilt = new ErrorClass(text, error.cause === undefined ? undefined : { cause: scrubbedError(error.cause, secrets) });
  if ("code" in error && typeof error.code === "string") {
    // An own data property, as Node sets a system error's `code`, so the rebuilt link keeps its class.
    Object.defineProperty(rebuilt, "code", { value: error.code, enumerable: true, writable: true, configurable: true });
  }
  return rebuilt;
}

/** The `cause` an HTTP boundary keeps: the raw thrown value only under {@link NO_PROVIDER_SECRETS}, else
 *  {@link scrubbedError}'s rebuild of it. */
export function scrubbedCause(error: unknown, secrets: ProviderScrubSet): unknown {
  return secrets === NO_PROVIDER_SECRETS ? error : scrubbedError(error, secrets);
}

/**
 * A typed failure as it may leave a task: every message down its cause chain scrubbed of `secrets` by value and by
 * shape, each typed link re-minted with its carried fields, and any other chain rebuilt by {@link scrubbedError}. The
 * message is not capped again, because its producer already bounded it. A failure whose chain holds only `Error` links
 * that spell no secret is returned as the same object. A link that is not an `Error` is always rebuilt: the log
 * serializer reads any object with a string `message` as an error and writes that message, while `errorMessage` reads
 * it as `[object Object]`, so no test of its text can clear it.
 *
 * @remarks SECURITY: a producer inside a backend may quote server text in a typed failure, and every classifier passes a
 * typed failure through as it is, so this is the scrub such text meets before it reaches a span, the strike audit row or
 * the caller. A re-mint takes a fresh `stack`, because the old one repeats the old message. It cannot rejoin a key a
 * producer already cut in half; a producer that bounds server text scrubs it with {@link scrubbedText} first.
 */
export function scrubbedProviderError(error: ProviderError, secrets: ProviderScrubSet): ProviderError {
  const message = redactSecretsFromText(error.message, secrets);
  const cause = scrubbedFailureCause(error.cause, secrets);
  if (message === error.message && cause === error.cause) {
    return error;
  }
  return new ProviderError({ ...error.carried(), message, ...(cause === undefined ? {} : { cause }) });
}

function scrubbedFailureCause(cause: unknown, secrets: ProviderScrubSet): unknown {
  if (cause instanceof ProviderError) {
    return scrubbedProviderError(cause, secrets);
  }
  return cause === undefined || keepsAsIs(cause, secrets) ? cause : scrubbedError(cause, secrets);
}

// Whether an untyped cause chain may stay as it is: every link is an `Error` whose message the scrub leaves unchanged.
function keepsAsIs(error: unknown, secrets: ProviderScrubSet): boolean {
  if (!Error.isError(error) || redactSecretsFromText(error.message, secrets) !== error.message) {
    return false;
  }
  return error.cause === undefined || keepsAsIs(error.cause, secrets);
}

// The brand's one mint: the keyless constant and a resolved connection's literals are the only scrub sets.
function scrubSetOf(literals: readonly string[]): ProviderScrubSet {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 4: the ProviderScrubSet brand mints only at this seam (UNSAFE_CAST_HOMES)
  return literals as ProviderScrubSet;
}

// The unbranded half of `resolvedScrubSet`.
function resolvedSecretLiterals(source: ScrubSource): readonly string[] {
  const secret = source.credential.secret;
  const headers = source.transport?.headers ?? null;
  const includeBody = source.transport?.includeBody ?? null;
  return [...(secret !== null && secret.length > 0 ? [secret] : []), ...secretHeaderValues(headers), ...includeBodySecretLiterals(includeBody)];
}

// Body keys whose VALUE is credential material, normalized (lowercased, separators dropped) so `api_key`,
// `apiKey` and `X-Api-Key` are one entry. A CLOSED set — see the file header for why this is a named
// allowlist and not the header-name regex.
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

// One node of the `includeBody` walk. `secret` = "this node sits inside a credential-named subtree".
interface BodyWalkFrame {
  readonly value: unknown;
  readonly secret: boolean;
}

// The children of one frame. An array's items inherit the flag (a list under `api_key` is all secret); an
// object's entries gain it from their OWN key, so a credential nested under an ordinary key is still found.
function bodyWalkChildren(frame: BodyWalkFrame): BodyWalkFrame[] {
  if (Array.isArray(frame.value)) {
    return frame.value.map((item: unknown): BodyWalkFrame => ({ value: item, secret: frame.secret }));
  }
  if (isPlainObject(frame.value)) {
    return Object.entries(frame.value).map(([key, value]): BodyWalkFrame => ({ value, secret: frame.secret || isSecretBodyKey(key) }));
  }
  return [];
}

// The string leaves living under a credential-named key anywhere in a user-authored `includeBody`. The
// walk is ITERATIVE: the tree is arbitrary user JSON, and a recursive one would be bounded by the call
// stack rather than by us.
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
