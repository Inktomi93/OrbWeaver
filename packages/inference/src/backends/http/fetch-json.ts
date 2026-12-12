// The one JSON fetch the plain-fetch surfaces share (catalog lists, rerank, credits, the endpoint inspector), and the home
// of two controls the SDK cannot carry:
//   • HOST-PIN: `redirect: "manual"`, and any 3xx or opaque redirect is a hard non-retryable error, never followed.
//     Node's default follow re-sends `Authorization: Bearer …` to whatever host `Location` names, so a
//     `302 → https://attacker/…` would exfiltrate the key past the egress firewall, which blocks private targets and does
//     not strip credential headers on a cross-origin hop. It applies to every endpoint row.
//   • The error body is read capped at `ERROR_BODY_LIMIT` with `reader.cancel()` past the limit, then classified through
//     the shared HTTP table with the caller's secret scrub set (required, never defaulted).
//
// The error body is upstream prose, so it gets the same hygiene as `providerErrorFromHttp` (`./error-classify.ts`), in
// this order:
//   • Over-read, then scrub, then slice. A reader that truncates first leaves a credential straddling the cut half-present,
//     so neither of its spellings matches and the surviving prefix is real key material. `secretScrubReach` is the
//     over-read distance.
//   • Scrub before you mangle. `sanitizeApiError` mutates (tag strip, control strip, whitespace collapse, hard cap), and
//     each edit can cut a known literal in half, so the by-value scrub reads intact text and the cap applies to
//     already-scrubbed bytes.
//
// `answerAnyStatus` is for a probe whose status is the answer: the host pin holds (a redirect is never followed), but a
// redirect, a non-2xx and a non-JSON body return as `{ status, json }`, so no upstream prose reaches a message.

import type { DeclaredPath } from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import { HTTP_STATUS_CLASS } from "@orb/kit/http-status";
import { parseJsonText } from "@orb/kit/json";
import type { ScrubbedText } from "#contract";
import { ownText, ProviderError } from "#contract";
import type { FetchJsonArgs, FetchJsonResult } from "#src/contract/http.ts";
import { scrubbedCause, scrubbedText } from "#src/contract/sanitize.ts";
import { cutOffReading, overreadLimit, readCapped, readSuccessBody, scrubbedBodyText } from "./capped-body.ts";
import { classifyFailedAnswer, classifyHttpStatus, credentialDetail, refusalWords } from "./error-classify.ts";
import { isIdleTrip } from "./idle-timeout.ts";
import { retryAfterResetsAt } from "./rate-limit-headers.ts";
import { redirectRefusalCopy } from "./redirect-copy.ts";
import { requestIdOf } from "./request-ids.ts";
import { CONTENT_TYPE, JSON_CONTENT_TYPE, PROBE_BODY_LIMIT, TRAILING_SLASH_RE } from "./wire-literals.ts";

/** How long a server may take to answer a read that loads nothing (its identity, its model list, its sleep state)
 *  before it reads as not answering: the reachability probe's `down`, and the bound on a catalog warm's dials. */
export const SERVER_READ_TIMEOUT_MS = 3000;

// The reflected upstream error body, made safe for a `ProviderError.message`: over-read → decode a JSON body's
// escapes → by-value scrub → slice to the read bound → sanitize, which applies the cap every provider message obeys.
// The order is the one this file's header and `packages/inference/src/contract/sanitize.ts` state.
async function safeErrorBody(args: FetchJsonArgs, res: Response): Promise<{ readonly text: ScrubbedText; readonly raw: string }> {
  const { secrets } = args;
  const raw = await readCapped(res, overreadLimit(secrets), secrets).catch((cut: unknown) => {
    throw cutOffReading(cut, res, args, args.signal.aborted);
  });
  // `raw` is data a classifier reads a structured code from, never shown; `text` is the shown copy.
  return { text: scrubbedText(scrubbedBodyText(raw, secrets), secrets), raw };
}

/** The URL a `fetch` input names, which a relative redirect resolves against. */
export function requestUrlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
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
  const address = target !== null && HTTP_ORIGIN_PROTOCOLS.includes(target.protocol) ? target.origin : null;
  return new ProviderError({
    kind: "invalid",
    retryable: false,
    message: scrubbedText(redirectRefusalCopy(args.label, res.status, address), args.secrets),
    apiErrorStatus: res.status,
  });
}

// A thrown `fetch` → the typed error, cancellation bound to THIS request's signal (never the error's text). Every
// rejection of an injected fetch is its transport's answer, a refused endpoint included: inference cannot name the
// server's egress refusal.
function transportError(args: Pick<FetchJsonArgs, "label" | "signal" | "secrets">, thrown: unknown): ProviderError {
  const cause = scrubbedCause(thrown, args.secrets);
  // A request deadline that tripped is a stalled server, not the caller's cancel (`./idle-timeout.ts`).
  if (isIdleTrip(args.signal.reason)) {
    return new ProviderError({
      kind: "server",
      retryable: true,
      message: ownText`${args.label}: ${scrubbedText(errorMessage(args.signal.reason), args.secrets)}`,
      cause,
    });
  }
  if (args.signal.aborted) {
    return new ProviderError({ kind: "aborted", retryable: false, message: ownText`${args.label}: request aborted`, cause });
  }
  return new ProviderError({ kind: "server", retryable: true, message: ownText`${args.label}: transport failure`, cause });
}

/** A success whose body is not JSON, read as its status reads ({@link classifyHttpStatus}): the server accepted the
 *  request, so the failure is final. It carries no cause, because the parser's error quotes the body's opening
 *  characters, which can be a cut of a credential that matches no spelling the by-value scrub knows, and a logger folds a
 *  cause's message into its line. */
export function notJsonReply(label: ScrubbedText, status: number): ProviderError {
  return new ProviderError({
    ...classifyHttpStatus(status),
    message: ownText`${label}: the endpoint answered ${status} with a body that is not JSON`,
    apiErrorStatus: status,
  });
}

function parseJson(args: FetchJsonArgs, status: number, text: string): unknown {
  const json = parseJsonText(text);
  if (json === undefined) {
    throw notJsonReply(args.label, status);
  }
  return json;
}

// A non-2xx answer as the typed failure: classified by the same reader as an SDK failure, worded by the service's own words
// where it states any, and carrying the status and the vendor's request id.
async function failedAnswer(args: FetchJsonArgs, res: Response): Promise<ProviderError> {
  const { text, raw } = await safeErrorBody(args, res);
  const headers = Object.fromEntries(res.headers);
  const classified = classifyFailedAnswer({ status: res.status, bodyText: raw, headers }, args.wire);
  const words = refusalWords(parseJsonText(raw), args.secrets) ?? text;
  const requestId = requestIdOf(headers, args.secrets);
  const resetsAt = classified.kind === "rate_limit" ? retryAfterResetsAt(headers, args.now()) : undefined;
  return new ProviderError({
    ...classified,
    message: words.length > 0 ? ownText`${args.label}: HTTP ${res.status} — ${words}` : ownText`${args.label}: HTTP ${res.status}`,
    apiErrorStatus: res.status,
    ...(requestId === undefined ? {} : { requestId }),
    ...(resetsAt === undefined ? {} : { resetsAt }),
    ...credentialDetail(classified.kind, parseJsonText(raw), args.wire),
  });
}

/** POST/GET JSON with the host pin and the capped, scrubbed error read. A 2xx whose body is not JSON is the final
 *  {@link notJsonReply}, never an empty success. */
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
      // A wrapped fetch that read the answer (a reply cut off after its status) throws the typed verdict it built from
      // that status; recasting it as a transport failure would lose the kind, the status and the reset.
      if (cause instanceof ProviderError) {
        throw cause;
      }
      // A keyed boundary never keeps the raw thrown object: a transport error is the injected fetch's own text.
      throw transportError(args, scrubbedCause(cause, args.secrets));
    });
  if (isRedirect(res)) {
    if (args.answerAnyStatus === true) {
      return { status: res.status, json: null };
    }
    throw redirectRefusal(args, res, args.url);
  }
  if (args.answerAnyStatus === true) {
    const probed = await readCapped(res, PROBE_BODY_LIMIT).catch((cut: unknown) => {
      throw cutOffReading(cut, res, args, args.signal.aborted);
    });
    return { status: res.status, json: parseJsonText(probed) ?? null };
  }
  if (!res.ok) {
    throw await failedAnswer(args, res);
  }
  const text = await readSuccessBody(res, args.label, args.successLimit).catch((cut: unknown) => {
    throw cutOffReading(cut, res, args, args.signal.aborted);
  });
  return { status: res.status, json: parseJson(args, res.status, text), headers: res.headers };
}

/** A GET under the host pin whose answer the caller reads through a capped reader and judges by its own status rule
 *  (server detection reads a 2xx as an identity and anything else as none). A rejected fetch propagates as thrown, so
 *  the caller tells "nothing answered", and a fetch decorator's own refusal such as the proxy's not-loaded, from an
 *  answer. */
export async function pinnedGet(
  args: Pick<FetchJsonArgs, "fetch" | "url" | "signal"> & { readonly headers: Readonly<Record<string, string>> },
): Promise<Response> {
  return await args.fetch(args.url, { headers: args.headers, redirect: "manual", signal: args.signal });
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
// A path segment that names an API version: `/v1`, `/v4`, `/v1beta`.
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
