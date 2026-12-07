// The ONE JSON fetch the plain-fetch surfaces share (catalog lists, rerank, credits, the
// endpoint inspector), and the home of two controls the SDK cannot carry:
//   • HOST-PIN: `redirect: "manual"`, and ANY 3xx / opaqueredirect is a hard NON-retryable error, never
//     followed. Node's default follow re-sends `Authorization: Bearer …` to whatever host `Location` names —
//     a `302 → https://attacker/…` would exfil the key past the egress firewall, which blocks PRIVATE targets
//     and does not strip credential headers on a cross-origin hop. Applied to EVERY endpoint row (vLLM
//     included).
//   • The error body is read capped at `ERROR_BODY_LIMIT` with `reader.cancel()` past the limit, then
//     classified through the shared HTTP table with the caller's secret scrub set (REQUIRED, never defaulted).
//
// It is an upstream-prose path, so it composes its hygiene exactly like the other one (`providerErrorFromHttp`
// in `error-classify.ts`): two prose paths where one is sanitized and one is not is the inconsistency that
// bites the moment a third is added. The two ORDER laws that govern the composition below:
//   • OVER-READ, THEN SCRUB, THEN SLICE. A reader that truncates first cannot be saved by any later
//     belt: a credential straddling the cut is half-present, so neither of its spellings matches and the
//     surviving PREFIX is real key material. `secretScrubReach` is the derived over-read distance.
//   • SCRUB BEFORE YOU MANGLE. `sanitizeApiError` mutates (tag strip, control strip, whitespace
//     collapse, hard cap), each of which can bite a known literal in half, so the by-value belt reads
//     INTACT text and the cap applies to already-scrubbed bytes.
//
// `answerAnyStatus` is for a probe whose status is the answer: the host pin holds (a redirect is never followed), but a
// redirect, a non-2xx and a non-JSON body return as `{ status, json }`, so no upstream prose reaches a message.

import type { DeclaredPath } from "@orb/contracts/inference";
import { HTTP_STATUS_CLASS } from "@orb/kit/http-status";
import { parseJsonText } from "@orb/kit/json";
import { secretScrubReach } from "@orb/kit/secret-redaction";
import type { ProviderScrubSet } from "#contract";
import { ProviderError } from "#contract";
import type { FetchJsonArgs, FetchJsonResult } from "#src/contract/http.ts";
import { redactSecretsFromText } from "../wire/openai-body.ts";
import { classifyHttpAnswer, credentialDetail } from "./error-classify.ts";
import { redirectRefusalCopy } from "./redirect-copy.ts";
import { decodedJsonText, sanitizeApiError } from "./sanitize.ts";
import { CONTENT_TYPE, ERROR_BODY_LIMIT, JSON_CONTENT_TYPE, TRAILING_SLASH_RE } from "./wire-literals.ts";

/** How long a server may take to answer a read that loads nothing (its identity, its model list, its sleep state)
 *  before it reads as not answering: the reachability probe's `down`, and the bound on a catalog warm's dials. */
export const SERVER_READ_TIMEOUT_MS = 3000;

/** `Response.body` types its chunks `any`; taking the stream as a `ReadableStream<Uint8Array>` parameter keeps
 *  the byte type on every `read()` of the reader. */
export function bodyByteReader(body: ReadableStream<Uint8Array>): ReadableStreamDefaultReader<Uint8Array> {
  return body.getReader();
}

/** Read at most `limit` UTF-16 code units of the body, cancelling the stream past it. `limit` is the
 *  caller's display bound PLUS the scrub over-read — it is counted in code units because that is the
 *  unit `String.includes` matches in, so a byte-counted read against a code-unit slice would reopen the
 *  straddle hole for any body with multi-byte content ahead of the credential. */
export async function readCapped(res: Response, limit: number): Promise<string> {
  if (res.body === null) {
    return "";
  }
  const reader = bodyByteReader(res.body);
  const decoder = new TextDecoder();
  let out = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        out += decoder.decode();
        break;
      }
      out += decoder.decode(chunk.value, { stream: true });
      if (out.length >= limit) {
        await reader.cancel();
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
  return out.slice(0, limit);
}

/** The reflected upstream error body, made safe for a `ProviderError.message`: over-read → decode a JSON body's
 *  escapes → by-value scrub → slice to the read bound → sanitize (which applies the 500-char cap every provider
 *  message obeys). The order is the laws in this file's header and `sanitize.ts`'s; do not reorder. */
async function safeErrorBody(res: Response, secrets: ProviderScrubSet): Promise<{ readonly text: string; readonly body: unknown }> {
  const raw = await readCapped(res, ERROR_BODY_LIMIT + secretScrubReach(secrets));
  // `body` is data a classifier reads a structured code from, never shown; `text` is the shown copy.
  return { text: sanitizeApiError(redactSecretsFromText(decodedJsonText(raw), secrets).slice(0, ERROR_BODY_LIMIT)), body: parseJsonText(raw) };
}

/** HOST-PIN: a 3xx, or the opaque redirect `redirect: "manual"` yields, is never followed. */
export function isRedirect(res: Response): boolean {
  return res.type === "opaqueredirect" || (res.status >= HTTP_STATUS_CLASS.redirection && res.status < HTTP_STATUS_CLASS.clientError);
}

const HTTP_ORIGIN_PROTOCOLS: readonly string[] = ["http:", "https:"];

/** The refusal of a redirect, for both fetches that pin the host: it names where the server pointed so the user can type
 *  that address as the Server URL. Only the target's origin is shown, resolved against the request URL, so a path or a
 *  query string the server chose never reaches the message; the secret scrub still runs over it, because the server
 *  holds our credential and chooses the host it names. A target that is no http(s) address is not named. */
export function redirectRefusal(args: Pick<FetchJsonArgs, "label" | "secrets">, res: Response, requestUrl: string): ProviderError {
  const location = res.headers.get("location");
  const target = location === null ? null : URL.parse(location, requestUrl);
  const address = target !== null && HTTP_ORIGIN_PROTOCOLS.includes(target.protocol) ? redactSecretsFromText(target.origin, args.secrets) : null;
  return new ProviderError({
    kind: "invalid",
    retryable: false,
    message: redirectRefusalCopy(args.label, res.status, address),
    apiErrorStatus: res.status,
  });
}

/** A thrown `fetch` → the typed error, cancellation bound to THIS request's signal (never the error's text). Every
 *  rejection of an injected fetch is its transport's answer, a refused endpoint included: inference cannot name the
 *  server's egress refusal. */
export function transportError(args: Pick<FetchJsonArgs, "label" | "signal">, cause: unknown): ProviderError {
  if (args.signal.aborted) {
    return new ProviderError({ kind: "aborted", retryable: false, message: `${args.label}: request aborted`, cause });
  }
  return new ProviderError({ kind: "server", retryable: true, message: `${args.label}: transport failure`, cause });
}

function notJsonError(args: FetchJsonArgs, status: number, cause: unknown): ProviderError {
  return new ProviderError({
    kind: "server",
    retryable: true,
    message: `${args.label}: the endpoint answered ${status} with a body that is not JSON`,
    apiErrorStatus: status,
    cause,
  });
}

function parseJson(args: FetchJsonArgs, status: number, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw notJsonError(args, status, cause);
  }
}

/** POST/GET JSON with the host pin and the capped, scrubbed error read. A 2xx whose body is not JSON is a
 *  `server` error (retryable) — never an empty success, one level up from the stream's own rule. */
export async function fetchJson(args: FetchJsonArgs): Promise<FetchJsonResult> {
  const method = args.method ?? "GET";
  const res = await args
    .fetch(args.url, {
      method,
      headers: { ...(args.body !== undefined ? { [CONTENT_TYPE]: JSON_CONTENT_TYPE } : {}), ...(args.headers ?? {}) },
      ...(args.body !== undefined ? { body: JSON.stringify(args.body) } : {}),
      // `fetch` writes the multipart boundary into the content type itself.
      ...(args.form !== undefined ? { body: args.form } : {}),
      redirect: "manual",
      signal: args.signal,
    })
    .catch((cause: unknown) => {
      throw transportError(args, cause);
    });
  if (isRedirect(res)) {
    if (args.answerAnyStatus === true) {
      return { status: res.status, json: null };
    }
    throw redirectRefusal(args, res, args.url);
  }
  if (args.answerAnyStatus === true) {
    return { status: res.status, json: parseJsonText(await res.text()) ?? null };
  }
  if (!res.ok) {
    const { text, body } = await safeErrorBody(res, args.secrets);
    const classified = classifyHttpAnswer(res.status, body, args.wire, Object.fromEntries(res.headers));
    throw new ProviderError({
      kind: classified.kind,
      retryable: classified.retryable,
      message: `${args.label}: HTTP ${res.status}${text.length > 0 ? ` — ${text}` : ""}`,
      apiErrorStatus: res.status,
      ...credentialDetail(classified.kind, body, args.wire),
    });
  }
  const text = await res.text();
  return { status: res.status, json: parseJson(args, res.status, text), headers: res.headers };
}

/** The header a bearer key rides on. */
export const BEARER_HEADER = "authorization";

// A key line that carries no key: empty, or a bare `Bearer` (`Headers` trims the space after it).
const EMPTY_KEY_LINE_RE = /^(?:bearer)?\s*$/iu;

/** `fetch` with `header` dropped where it carries no key. An SDK given `apiKey: ""` still writes its key line, so a row
 *  that holds no key would send an empty one; a header that carries a value, the connection's own included, is kept. */
export function withoutEmptyKeyHeader(fetchImpl: typeof fetch, header: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    const value = headers.get(header);
    if (value !== null && EMPTY_KEY_LINE_RE.test(value)) {
      headers.delete(header);
    }
    return fetchImpl(input, { ...init, headers });
  };
}

/** The bearer + extra headers a connection's request carries; `null` secret ⇒ no Authorization header. */
export function authHeaders(secret: string | null, extra: Readonly<Record<string, string>> | undefined): Record<string, string> {
  return { ...(secret !== null && secret.length > 0 ? { [BEARER_HEADER]: `Bearer ${secret}` } : {}), ...(extra ?? {}) };
}

const V1_SUFFIX_RE = /\/v1$/u;
/** A path segment that names an API version: `/v1`, `/v4`, `/v1beta`. */
const VERSION_SEGMENT_RE = /\/v\d+[a-z]*(?:\/|$)/u;

/** `<baseUrl>/<path>` with the OpenAI version segment normalized: a URL whose path already names a version
 *  (`/v1`, `/api/paas/v4`, `/v1beta/openai`) is used exactly; any other gets `/v1` appended, because a typed
 *  server root (`http://127.0.0.1:11434`) usually omits it. */
export function openAiPath(baseUrl: string, path: string): string {
  const trimmed = baseUrl.replace(TRAILING_SLASH_RE, "");
  const urlPath = URL.parse(trimmed)?.pathname ?? "";
  return `${VERSION_SEGMENT_RE.test(urlPath) ? trimmed : `${trimmed}/v1`}${path}`;
}

/** The server root under an OpenAI-compatible base URL: the URL without a trailing `/v1`, where a server's
 *  native API (Ollama's `/api/*`) lives. */
export function serverRootOf(baseUrl: string): string {
  return baseUrl.replace(TRAILING_SLASH_RE, "").replace(V1_SUFFIX_RE, "");
}

/**
 * The URL of a row's key check read: `fromOrigin` resolved against the base URL's origin.
 *
 * @remarks SECURITY: the read carries the key. A {@link DeclaredPath} is a plain `/`-led path the features parse admitted
 * (no empty, `.` or `..` segment, no backslash, `@`, `%` or control character), so it resolves on the base URL's origin.
 */
export function keyCheckUrl(baseUrl: string, fromOrigin: DeclaredPath): string {
  return new URL(fromOrigin, baseUrl).toString();
}
