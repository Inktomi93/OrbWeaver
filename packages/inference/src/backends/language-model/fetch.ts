// `wrapFetch`: the `fetch` every SDK provider instance on a hosted wire receives. The controls that must sit below the
// SDK live here, for every endpoint row alike:
//   • HOST-PIN: `redirect: "manual"`, and any 3xx or opaque redirect is a hard non-retryable error, never followed, since
//     Node's default follow re-sends `Authorization: Bearer …` to whatever host `Location` names.
//   • Error bodies are read capped at `ERROR_BODY_LIMIT` with `reader.cancel()` past it, then handed to the SDK as a
//     re-framed `Response` so its own failed-response handler classifies the scrubbed text. The read over-reads by
//     `secretScrubReach`, decodes, scrubs and only then slices (`backends/http/capped-body.ts`).
//   • A successful reply that declares JSON is read whole before the SDK sees it, since the SDK's own JSON handler reads
//     to its far larger download bound; a body past the call's limit is refused. The limit is `SUCCESS_BODY_LIMIT`, and
//     `IMAGE_REPLY_BODY_LIMIT` for an image generation, whose billed pictures make a reply as large as it legitimately is
//     ({@link replyBodyLimitOf}). The gate is the declared content type, as `ollama-native.ts` and `response-map.ts` read
//     it, so an event or NDJSON stream passes unread.
//   • A reply cut off mid-body, a success or an error body, keeps its status and reads as that status does
//     (`cutOffReading` in `backends/http/capped-body.ts`, which `fetchJson` shares): a 2xx is `unknown` and final, because
//     the server may have billed the work and a retry spends again. A cut the send's own signal caused stays that abort,
//     so a deadline and a cancel keep their own readings.
//   • Wire-capture bodies are secret-scrubbed by value before the ring (`transport.includeBody` can carry key-in-body
//     auth), and the entry is emitted after the attempt so the response headers ride with it. The capture lives here
//     rather than at the `doStream` result because the bytes this file holds are the final ones, after
//     `transformRequestBody` and `shapeBody`, while the SDK result's `request.body` predates the shaping.
//   • The response tap is opt-in: one tee, two customers. `capture.reply` keeps the literal reply text: the branch is
//     drained to the same `ERROR_BODY_LIMIT` cap with the same `reader.cancel()` discipline as the error body, and the
//     entry is emitted when that drain ends, so the request body, the response headers and the reply text ride one ring
//     row. A connection whose extras ask the provider to echo its upstream body (`debug.echo_upstream_body`) gets that
//     body too: the payload rides an early SSE frame (the first on chat, a `response.debug` frame on Responses), so the
//     same branch reads the head to the SSE line bound instead and records the echo beside the request, independent of
//     the reply tap. The gate is the final outgoing body, never the incoming frame: a provider that echoes unasked must
//     not fill the ring.
//     `includeRawChunks` and the V4 `raw` stream part cannot carry this capture. They only decide whether the SDK
//     re-emits each already-parsed chunk as a part, change neither the request nor the SSE bytes, and are reachable only
//     from a `doStream` call site, while this tap is the literal wire at one site for every surface.
// Request body shaping goes through `shapeBody`, so the body is parsed once, shaped, captured and re-serialised.

import type { BuddyStepRef, EchoSpelling, Task } from "@orb/contracts/inference";
import { TASKS } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import type { ChatId, InferenceTurnId } from "@orb/kit/ids";
import { parseJsonText } from "@orb/kit/json";
import {
  CONTENT_TYPE,
  cutOffReading,
  IMAGE_REPLY_BODY_LIMIT,
  isRedirect,
  JSON_CONTENT_TYPE,
  overreadLimit,
  readCapped,
  readCappedStream,
  readSuccessBody,
  redactSecretsFromText,
  redirectRefusal,
  requestUrlOf,
  SSE_BUFFER_LIMIT,
  SUCCESS_BODY_LIMIT,
  scrubbedBodyText,
  scrubbedWireText,
} from "#backends/http";
import { asksEcho, echoedBodyOf } from "#backends/wire";
import type { ProviderScrubSet, Resolved, WireCaptureScope, WireCaptureSink } from "#contract";
import type { CallApi } from "#src/contract/http.ts";
import type { WrapFetchArgs } from "./contract.ts";

// The echo read's bound: one SSE line, the same number the stream reader refuses past. The reply tap's display cap
// would be wrong here, because an echoed prompt can be many times larger and an echo cut mid-JSON is not readable.
const ECHO_FRAME_LIMIT = SSE_BUFFER_LIMIT;

function parseBody(init: RequestInit | undefined): Record<string, unknown> | null {
  if (init === undefined || typeof init.body !== "string") {
    return null;
  }
  // A body that is not a JSON object returns null, which `outbound` reads as "send the request exactly as given":
  // shaping and wire capture are skipped and nothing is rewritten.
  const parsed = parseJsonText(init.body);
  return isPlainObject(parsed) ? parsed : null;
}

// Scrub the known credential literals out of a captured body BY VALUE, then re-parse to keep a valid object.
function scrubCapturedBody(body: Record<string, unknown>, secrets: ProviderScrubSet): Record<string, unknown> {
  if (secrets.length === 0) {
    return body;
  }
  const scrubbed: unknown = JSON.parse(redactSecretsFromText(JSON.stringify(body), secrets));
  return isPlainObject(scrubbed) ? scrubbed : {};
}

// The shaped outbound init, plus the scrubbed body the capture will record once the response is in hand.
interface Outbound {
  readonly init: RequestInit;
  readonly capturedBody: Record<string, unknown> | null;
}

function outbound(args: WrapFetchArgs, init: RequestInit | undefined): Outbound {
  const parsed = parseBody(init);
  if (parsed === null) {
    return { init: { ...init, redirect: "manual" }, capturedBody: null };
  }
  const shaped = args.shapeBody === undefined ? parsed : args.shapeBody(parsed);
  return {
    init: { ...init, ...(shaped === parsed ? {} : { body: JSON.stringify(shaped) }), redirect: "manual" },
    capturedBody: args.capture === undefined ? null : scrubCapturedBody(shaped, args.secrets),
  };
}

// Response headers → a plain record, secret-scrubbed by value like the body (a header is not a place we
// expect a credential, but the sink's contract is "scrubbed", and a contract with an exception is not one).
function capturedHeaders(headers: Headers, secrets: ProviderScrubSet): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key] = redactSecretsFromText(value, secrets);
  });
  return out;
}

// What came back, as far as this send got. Each arm is absent when the send did not ask for it, so an entry
// never claims a reply or an echo nobody requested.
interface CameBack {
  /** The response body as literal wire text, from the tap's own drain. */
  readonly reply?: string | undefined;
  /** The body the provider says it forwarded, off the stream's first echo frame. */
  readonly upstreamBody?: Record<string, unknown> | undefined;
}

// Record one send. It is emitted after the attempt so the request and what came back ride the same ring entry; a
// failed attempt still records, with no headers.
function emitCapture(args: WrapFetchArgs, body: Record<string, unknown> | null, headers: Headers | undefined, came: CameBack | undefined): void {
  if (args.capture === undefined || body === null) {
    return;
  }
  args.capture.sink({
    chatId: args.capture.chatId,
    buddyStep: args.capture.buddyStep,
    api: args.capture.api,
    wire: args.capture.wire,
    providerId: args.capture.providerId,
    model: args.capture.model,
    body,
    // Scrubbed here on the same terms as the body and the headers: a provider that echoes a request back (OpenRouter's
    // `debug.echo_upstream_body`) hands us our own key-in-body credential, and the provider's redaction is not ours.
    ...(came?.upstreamBody !== undefined ? { upstreamBody: scrubCapturedBody(came.upstreamBody, args.secrets) } : {}),
    ...(headers !== undefined ? { responseHeaders: capturedHeaders(headers, args.secrets) } : {}),
    ...(came?.reply !== undefined ? { responseBody: scrubbedWireText(came.reply, args.secrets) } : {}),
  });
}

// What a backend's transport deps carry for capture: the sink, the scope that narrows it, the reply opt-in.
interface CaptureDeps {
  readonly captureWire?: WireCaptureSink | undefined;
  readonly captureWireScope?: WireCaptureScope | undefined;
  readonly captureWireReply?: boolean | undefined;
}

// What a call states about the send it builds a transport for.
interface CaptureCall {
  readonly connection: Resolved;
  readonly chatId?: ChatId | undefined;
  readonly buddyStep?: BuddyStepRef | undefined;
  readonly api: CallApi;
  readonly turnId?: InferenceTurnId | undefined;
}

/** The capture arm of one call's `wrapFetch`, or none when the runtime has no sink or its scope does not admit this
 *  send. The ONE place a backend decides to capture, so a scope narrows every wire the same way. */
export function captureOf(deps: CaptureDeps, call: CaptureCall): WrapFetchArgs["capture"] {
  const { captureWire, captureWireScope } = deps;
  const { connection } = call;
  if (captureWire === undefined) {
    return undefined;
  }
  const admitted = captureWireScope?.admits({
    route: connection.route,
    connectionId: connection.connectionId,
    turnId: call.turnId,
  });
  if (admitted === false) {
    return undefined;
  }
  return {
    sink: captureWire,
    chatId: call.chatId,
    buddyStep: call.buddyStep,
    api: call.api,
    wire: connection.wire,
    providerId: connection.providerId,
    model: connection.model,
    reply: deps.captureWireReply === true,
  };
}

function capturesReply(args: WrapFetchArgs): boolean {
  return args.capture?.reply === true;
}

// The response tap: hand the SDK one tee branch and drain the other ourselves, then emit the one entry the whole send
// produced. Owning a branch rather than wrapping the consumer's is what makes the deferral safe: a consumer that stops
// early (a fold failure cancels the stream mid-reply) would never run a pass-through's flush, and the entry of a turn
// that broke is the one worth having.
//
// One tee serves two customers: the reply bytes when `capture.reply` asked, the provider's echo when the connection did.
// An echo-only send reads to the SSE line bound (the echo frame can dwarf a display cap) and drops the reply text; a
// reply-only send keeps its `ERROR_BODY_LIMIT` head read.
function tapResponse(res: Response, args: WrapFetchArgs, body: Record<string, unknown> | null, echo: EchoSpelling | null): Response {
  if (res.body === null) {
    emitCapture(args, body, res.headers, undefined);
    return res;
  }
  const retainsReply = capturesReply(args);
  const [downstream, ours] = res.body.tee();
  const emit = (text: string): void => {
    const echoed = echo === null ? undefined : echoedBodyOf(echo, text);
    emitCapture(args, body, res.headers, {
      ...(retainsReply ? { reply: text } : {}),
      ...(echoed === undefined ? {} : { upstreamBody: echoed }),
    });
  };
  void readCappedStream(ours, echo === null ? overreadLimit(args.secrets) : ECHO_FRAME_LIMIT, args.secrets).then(
    (read) => {
      emit(read.text);
    },
    // Unreachable by construction — `readCappedStream` CARRIES its tear-down in `CappedRead` rather than
    // throwing. The arm is here because that guarantee is internal to this file while the floating read is
    // the only thing standing between a send and its ring row: it emits, then lets the defect reject unhandled.
    (error: unknown) => {
      emit("");
      throw error;
    },
  );
  return new Response(downstream, { status: res.status, statusText: res.statusText, headers: res.headers });
}

// The error body capped and scrubbed, then re-framed so the SDK's failed-response handler reads a bounded body. The
// capture rides the same text: on a failure the error body is the reply, and it is already in hand.
async function failedResponse(args: WrapFetchArgs, res: Response, body: Record<string, unknown> | null, sent: RequestInit): Promise<Response> {
  const raw = await readCapped(res, overreadLimit(args.secrets), args.secrets).catch((cut: unknown) => {
    throw cutOffReading(cut, res, args, sent.signal?.aborted === true);
  });
  // The entry takes the RAW over-read text: `emitCapture` scrubs then slices in the same order, and handing it
  // the already-sliced copy would re-introduce the truncate-first order the pair exists to avoid.
  emitCapture(args, body, res.headers, capturesReply(args) ? { reply: raw } : undefined);
  return await translated(
    args,
    new Response(scrubbedBodyText(raw, args.secrets), { status: res.status, statusText: res.statusText, headers: res.headers }),
    sent,
  );
}

// A native route's reply as the SDK reads it; any other reply untouched. A translator reads a body only through the
// bounded read here, because a reply that does not declare JSON reaches it unread.
function translated(args: WrapFetchArgs, res: Response, sent: RequestInit): Promise<Response> {
  const readBody = async (reply: Response, limit: number = args.successLimit ?? SUCCESS_BODY_LIMIT): Promise<string> =>
    await readSuccessBody(reply, args.label, limit).catch((cut: unknown) => {
      throw cutOffReading(cut, reply, args, sent.signal?.aborted === true);
    });
  return args.translateResponse === undefined ? Promise.resolve(res) : args.translateResponse(res, readBody);
}

/** The wrapped `fetch`: host-pinned, error-body-capped, response-translated, wire-captured. */
export function wrapFetch(args: WrapFetchArgs): typeof fetch {
  return async (input, init): Promise<Response> => {
    const prepared = outbound(args, init);
    let res: Response;
    try {
      res = await args.fetch(input, prepared.init);
    } catch (err) {
      emitCapture(args, prepared.capturedBody, undefined, undefined);
      throw err;
    }
    if (isRedirect(res)) {
      // A redirect's body is never read, so there is nothing to defer for: emit now.
      emitCapture(args, prepared.capturedBody, res.headers, undefined);
      throw redirectRefusal(args, res, requestUrlOf(input));
    }
    if (!res.ok) {
      return await failedResponse(args, res, prepared.capturedBody, prepared.init);
    }
    // Tapped BEFORE any translation or reshaping: the capture's whole claim is that it holds the literal wire, and
    // both re-spell a non-OpenAI reply onto the SDK's schema. The echo gate is this send's FINAL body, so a
    // provider that echoes a request nobody asked about leaves no field behind.
    const echo = asksEcho(args.upstreamEcho, prepared.capturedBody) ? args.upstreamEcho : null;
    const taps = capturesReply(args) || echo !== null;
    const tapped = taps ? tapResponse(res, args, prepared.capturedBody, echo) : res;
    if (!taps) {
      emitCapture(args, prepared.capturedBody, res.headers, undefined);
    }
    return await translated(args, await boundedSuccess(args, tapped, prepared.init), prepared.init);
  };
}

// The reply as the SDK may read it: a declared-JSON body bounded, a stream untouched.
async function boundedSuccess(args: WrapFetchArgs, res: Response, sent: RequestInit): Promise<Response> {
  if (!(res.headers.get(CONTENT_TYPE) ?? "").toLowerCase().includes(JSON_CONTENT_TYPE)) {
    return res;
  }
  const text = await readSuccessBody(res, args.label, args.successLimit).catch((cut: unknown) => {
    throw cutOffReading(cut, res, args, sent.signal?.aborted === true);
  });
  return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });
}

const TASK_APIS: readonly CallApi[] = TASKS;

// Each task's reply body limit: an image generation's reply holds every picture the vendor billed.
const TASK_REPLY_LIMIT = {
  chat: SUCCESS_BODY_LIMIT,
  buddy: SUCCESS_BODY_LIMIT,
  summarize: SUCCESS_BODY_LIMIT,
  structured: SUCCESS_BODY_LIMIT,
  embed: SUCCESS_BODY_LIMIT,
  imageEmbed: SUCCESS_BODY_LIMIT,
  rerank: SUCCESS_BODY_LIMIT,
  generateImage: IMAGE_REPLY_BODY_LIMIT,
} as const satisfies Record<Task, number>;

const isTask = (api: CallApi): api is Task => TASK_APIS.includes(api);

/** The most of a successful JSON reply a call reads whole: its task's limit, and `SUCCESS_BODY_LIMIT` for a chat api. */
export function replyBodyLimitOf(api: CallApi): number {
  return isTask(api) ? TASK_REPLY_LIMIT[api] : SUCCESS_BODY_LIMIT;
}
