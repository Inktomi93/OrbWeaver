// Wire-level error hygiene. An upstream error body (an HTML 502 page, a control-char-laced binary blob, an arbitrary
// provider message) must never reach a log line, a debug span or the UI verbatim. `sanitizeApiError` strips control
// characters and markup and caps the length.
//
// SECURITY: the error core never holds plaintext key material (`./errors.ts`), so this file is where an upstream-derived
// string is scrubbed before it crosses into observability or a `ProviderError.message`. It sits in the contract tier so
// that every tier which words a failure or a warning, the planner and the local-light worker included, reaches it.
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
// BRANDS: this file is the scrubber, and the one mint of `ScrubbedText` and `ScrubbedError` (`./scrubbed.ts`) from a raw
// string or a thrown value. `scrubbedText` words what a server said into a sentence. `quotedText` keeps text as it was:
// the caller's own words quoted back (a knob value, a banned phrase, a schema path, a connection's label) and the
// endpoint inspector's verbatim preview, whose markup is content (a `<|im_end|>` stop string the sanitizer would blank is
// the very thing the warning names). Both scrub credentials by value and by shape. `quotedFields` walks a log line's
// fields whose values no type names and is the one mint of `QuotedFields`. A failure's message, free-text fields
// and cause, a warning's text and a diagnostic's display fields take only those brands, so provider text that skips this file fails `tsc`. The input side
// carries `ProviderScrubSet`, so a credential-bearing boundary cannot omit or fake its scrub set. `sanitizeApiError`
// returns a plain `string`: it bounds and cleans, and scrubs nothing.
//
// THE `includeBody` ARM decides which user-authored body values count as credential material. A BYO endpoint may
// authenticate by a body field rather than a header (`includeBody: {"api_key": "…"}`), and that literal reaches the same
// sinks the API key does: `providerErrorFromHttp`'s message, the runner's captured wire body, and the "Test endpoint"
// inspector's displayed request and echoed response. The rule is the kit's body-key rule (`namesCredentialKey`): a key
// whose normalized spelling ends with a word of the kit's one credential vocabulary, at any depth, collecting string
// leaves of at least `PASSWORD_VALUE_MIN` characters. Three alternatives lose:
//   • Every string value: `includeBody` also holds routing and sampling strings (`provider`, `stop`, a served model name),
//     and scrubbing those by value deletes them from every wire capture and provider error that mentions them.
//   • The header-name rule, a credential word anywhere in the name: it matches `max_tokens`, `min_tokens` and
//     `stop_token_ids`, all ordinary body fields. Header names are unpredictable, so a word anywhere fits there; body key
//     names hold the words inside the sampling vocabulary, so only the end of a key counts.
//   • A per-credential "this field is secret" mark at authoring time: it needs a contract field and a form control the
//     authoring surface does not have, and a user who forgets to tick it leaks silently. Fail-safe beats precise here.
// Limits: a key spelling that ends with no credential word is outside the rule (the `Bearer …` and `sk-…` shape sweep in
// `redactSecretsFromText` is the backstop, and a new word is a one-line edit in the kit), a shorter leaf is a flag or a
// word, never a credential, and scrubbed by value it would mask that word inside every other one, and a non-string value
// is skipped, because scrubbing a number by value would blank every unrelated occurrence of those digits. Over-redaction
// inside a credential-named subtree, and of a routing key that ends with a credential word (`prompt_cache_key`), is
// deliberate: the key name declares the semantics, as it does for a custom auth header.

import { causeChain, errorMessage } from "@orb/kit/error-message";
import { isPlainObject } from "@orb/kit/guards";
import { parseJsonText } from "@orb/kit/json";
import { namesCredentialKey, PASSWORD_VALUE_MIN } from "@orb/kit/secret-redaction";
import { replaceAngleSpans } from "@orb/kit/strings";
import type { FailureCause, ProviderScrubSet } from "./errors.ts";
import { ProviderError } from "./errors.ts";
import type { ConnectionTransport } from "./resolved.ts";
import type { ScrubbedError, ScrubbedText } from "./scrubbed.ts";
import { redactSecretsFromText, secretHeaderValues } from "./secret-scrub.ts";

export const DEFAULT_SANITIZE_MAX_LEN = 500;

/**
 * Strip control chars (C0, DEL and C1, preserving `\n`/`\t`), bidi format controls and HTML/XML tags from an
 * upstream error string, collapse whitespace, and cap the length (a truncation marker is appended past the cap).
 * Idempotent on already-clean text (the passes are no-ops), so a classifier may call it on every message —
 * including known-safe literals — without measurable cost.
 */
export function sanitizeApiError(raw: string, maxLen: number = DEFAULT_SANITIZE_MAX_LEN): string {
  let cleaned = withoutControls(raw);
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
export function scrubbedText(raw: string, secrets: ProviderScrubSet, maxLen: number = DEFAULT_SANITIZE_MAX_LEN): ScrubbedText {
  return minted(sanitizeApiError(redactSecretsFromText(raw, secrets), maxLen));
}

/** Text kept as it was, as {@link ScrubbedText}: credentials scrubbed by value and by shape and the controls stripped,
 *  its markup kept, and cut at `maxLen` only after the scrub. For the caller's own words quoted back, a verbatim
 *  preview, and a log line that must name every row a list left out; a sentence that words a server's failure is
 *  {@link scrubbedText}, which also strips markup and bounds it. */
export function quotedText(raw: string, secrets: ProviderScrubSet, maxLen: number = Number.POSITIVE_INFINITY): ScrubbedText {
  return minted(withoutControls(redactSecretsFromText(raw, secrets)).slice(0, maxLen));
}

// A value a log field takes once `quotedFields` walked it: every text leaf minted, at any depth.
type QuotedValue = ScrubbedText | FailureCause | number | bigint | boolean | null | undefined | readonly QuotedValue[] | QuotedFields;

declare const quotedFieldsBrand: unique symbol;

/** A record of {@link QuotedValue}s that {@link quotedFields} walked: a log line's fields when the code cannot name their
 *  values' types. The brand, not the shape, admits it whole, so a record that holds an `any` at depth is still walked. */
export type QuotedFields = { readonly [field: string]: QuotedValue } & { readonly [quotedFieldsBrand]: true };

/**
 * A record whose values no type names, made fit for a log line: each key and each string leaf kept as it was through
 * {@link quotedText}, each thrown value rebuilt by {@link scrubbedError} under its own quoted message, and every other JSON
 * value as it is. A function or a symbol is dropped, as the log serializer drops it.
 *
 * @remarks For a bag of the caller's own values whose shape the code does not type (a request's sent knobs) and for
 * fields that crossed a structured clone, which carries no brand.
 */
export function quotedFields(fields: Readonly<Record<string, unknown>>, secrets: ProviderScrubSet): QuotedFields {
  const walked: { readonly [field: string]: QuotedValue } = Object.fromEntries(
    Object.entries(fields).map(([field, value]) => [quotedText(field, secrets), quotedValue(value, secrets)]),
  );
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 4: the QuotedFields brand mints only here, over a record whose every leaf the walk minted (UNSAFE_CAST_HOMES)
  return walked as QuotedFields;
}

function quotedValue(value: unknown, secrets: ProviderScrubSet): QuotedValue {
  if (typeof value === "string") {
    return quotedText(value, secrets);
  }
  if (typeof value === "number" || typeof value === "bigint" || typeof value === "boolean" || value === null) {
    return value;
  }
  if (Error.isError(value)) {
    return scrubbedError(value, secrets, quotedText(value.message, secrets));
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => quotedValue(item, secrets));
  }
  return isPlainObject(value) ? quotedFields(value, secrets) : undefined;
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
 * catalog, the diagnostic peel whose result is regex-tested and discarded, and text no connection stands behind (a
 * plugin's provider row, a local model's worker).
 *
 * It is not "an empty scrub set": it is the claim that there is nothing to scrub by value, so only the credential-shape
 * sweep runs. A cause is still rebuilt under it, because a raw cause a log serializer prints is the hole the cause brand
 * closes. Never reach for it to satisfy `tsc` on a keyed path — that is the exact hole the brand closes.
 */
export const NO_PROVIDER_SECRETS: ProviderScrubSet = scrubSetOf(NO_SECRET_LITERALS);

/** The credential-bearing half of a resolved connection the scrub reads — the shape `Resolved` carries and
 *  the "Test endpoint" inspector holds before a row is even saved. */
export interface ScrubSource {
  readonly credential: { readonly secret: string | null };
  readonly transport: ConnectionTransport | null;
}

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
// class at the end of the cause chain (`packages/inference/src/backends/wire/model-listing.ts`), and each of these
// constructs from a message alone.
const REBUILT_ERROR_CLASSES = [TypeError, RangeError, ReferenceError, SyntaxError, EvalError, URIError] as const;

/**
 * A thrown value rebuilt so a credential-bearing boundary may keep it: each link of its `cause` chain keeps its built-in
 * class (a plain `Error` for any other) and its system `code` (`ECONNREFUSED`), with its message scrubbed of `secrets`,
 * and nothing else. A reflected body, headers or another enumerable field a logger would serialize does not survive.
 *
 * @param message - the outermost link's message when the caller already holds a safe one (an exited child's status and
 * stderr tail); every inner link is scrubbed from its own.
 */
export function scrubbedError(error: unknown, secrets: ProviderScrubSet, message?: ScrubbedText): ScrubbedError {
  // The chain's `Error` links, outermost first, and the first link past them that is not an `Error`: that one is
  // rebuilt as a plain message and ends the chain. A cycle ends where `causeChain` ends it.
  const links: Error[] = [];
  let past: { readonly value: unknown } | undefined;
  for (const link of causeChain(error)) {
    if (!(link instanceof Error)) {
      past = { value: link };
      break;
    }
    links.push(link);
  }
  const textAt = (index: number, value: unknown): ScrubbedText => (index === 0 && message !== undefined ? message : scrubbedText(errorMessage(value), secrets));
  let rebuilt: Error | undefined = past === undefined ? undefined : new Error(textAt(links.length, past.value));
  for (const [index, link] of [...links.entries()].toReversed()) {
    const ErrorClass = REBUILT_ERROR_CLASSES.find((kind) => link instanceof kind) ?? Error;
    const next: Error = new ErrorClass(textAt(index, link), rebuilt === undefined ? undefined : { cause: rebuilt });
    if ("code" in link && typeof link.code === "string") {
      // An own data property, as Node sets a system error's `code`, so the rebuilt link keeps its class.
      Object.defineProperty(next, "code", { value: link.code, enumerable: true, writable: true, configurable: true });
    }
    rebuilt = next;
  }
  return mintedError(rebuilt ?? new Error(textAt(0, error)));
}

/** The `cause` a boundary keeps of a thrown value: a typed failure scrubbed as one, any other value rebuilt by
 *  {@link scrubbedError}. */
export function scrubbedCause(error: unknown, secrets: ProviderScrubSet): FailureCause {
  return error instanceof ProviderError ? scrubbedProviderError(error, secrets) : scrubbedError(error, secrets);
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
  const typed: ProviderError[] = [];
  for (const link of causeChain(error)) {
    if (!(link instanceof ProviderError)) {
      break;
    }
    typed.push(link);
  }
  // The innermost typed link's cause is the untyped tail, or a typed link the walk already met on a cycle, which the
  // rebuilt chain drops.
  const tail = typed.at(-1)?.cause;
  let cause = tail === undefined || tail instanceof ProviderError ? undefined : scrubbedUntypedCause(tail, secrets);
  let rebuilt = error;
  for (const link of typed.toReversed()) {
    const message = minted(redactSecretsFromText(link.message, secrets));
    rebuilt =
      message === link.message && cause === link.cause ? link : new ProviderError({ ...link.carried(), message, ...(cause === undefined ? {} : { cause }) });
    cause = rebuilt;
  }
  return rebuilt;
}

// An untyped cause kept as it is when its chain spells no secret, else rebuilt scrubbed.
function scrubbedUntypedCause(cause: ScrubbedError, secrets: ProviderScrubSet): FailureCause {
  return keepsAsIs(cause, secrets) ? cause : scrubbedError(cause, secrets);
}

// Whether an untyped cause chain may stay as it is: every link is an `Error` whose message the scrub leaves unchanged,
// and the chain ends. A chain that loops back is rebuilt, so the scrubbed chain a reader walks always ends.
function keepsAsIs(error: unknown, secrets: ProviderScrubSet): boolean {
  let last: Error | undefined;
  for (const link of causeChain(error)) {
    if (!Error.isError(link) || redactSecretsFromText(link.message, secrets) !== link.message) {
      return false;
    }
    last = link;
  }
  return last?.cause === undefined;
}

// The brand's one mint: the keyless constant and a resolved connection's literals are the only scrub sets.
function scrubSetOf(literals: readonly string[]): ProviderScrubSet {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 4: the ProviderScrubSet brand mints only at this seam (UNSAFE_CAST_HOMES)
  return literals as ProviderScrubSet;
}

// Controls (C1 holds the 8-bit terminal introducers) and bidi overrides, which reorder what a reader sees of the text
// around them; tab, newline and carriage return stay.
function withoutControls(text: string): string {
  return text.replace(/[[\p{Cc}\p{Bidi_Control}]--[\t\n\r]]/gv, "");
}

// The scrubbed-text brand's mint from a raw string: only text this file scrubbed reaches it.
function minted(scrubbed: string): ScrubbedText {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 4: the ScrubbedText brand mints from a raw string only at this seam (UNSAFE_CAST_HOMES)
  return scrubbed as ScrubbedText;
}

// The scrubbed-error brand's mint: only an error `scrubbedError` rebuilt reaches it.
function mintedError(rebuilt: Error): ScrubbedError {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 4: the ScrubbedError brand mints only at this seam (UNSAFE_CAST_HOMES)
  return rebuilt as ScrubbedError;
}

// The unbranded half of `resolvedScrubSet`.
function resolvedSecretLiterals(source: ScrubSource): readonly string[] {
  const secret = source.credential.secret;
  const headers = source.transport?.headers ?? null;
  const includeBody = source.transport?.includeBody ?? null;
  return [...(secret !== null && secret.length > 0 ? [secret] : []), ...secretHeaderValues(headers), ...includeBodySecretLiterals(includeBody)];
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
    return Object.entries(frame.value).map(([key, value]): BodyWalkFrame => ({ value, secret: frame.secret || namesCredentialKey(key) }));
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
      if (frame.secret && frame.value.length >= PASSWORD_VALUE_MIN) {
        out.push(frame.value);
      }
      continue;
    }
    pending.push(...bodyWalkChildren(frame));
  }
  return out;
}
