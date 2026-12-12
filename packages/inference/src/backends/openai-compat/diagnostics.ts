// The openai-compat diagnostics: `probe` (credential health by a cheap authenticated read), the account credits read
// (`GET /credits`), and the "Test endpoint" inspector: one few-token chat call on the route chat uses, answering the
// redacted request and the scrubbed raw response, never a throw.

import type { LanguageModelV4CallOptions } from "@ai-sdk/provider";
import type { CreditsReply, DeclaredPath } from "@orb/contracts/inference";
import { WIRE, WIRE_INSPECT_API } from "@orb/contracts/inference";
import type { AccountCredits } from "@orb/contracts/providers";
import { errorMessage } from "@orb/kit/error-message";
import { isFetchFailure } from "@orb/kit/fetch-failure";
import { secretScrubReach } from "@orb/kit/secret-redaction";
import { z } from "zod";
import {
  authHeaders,
  fetchJson,
  keyCheckUrl,
  MODELS_PATH,
  openAiPath,
  quotedText,
  readCapped,
  redactHeaders,
  requestUrlOf,
  resolvedScrubSet,
  scrubbedText,
  turnAbortSignal,
} from "#backends/http";
import { credentialHealthOfList } from "#backends/wire";
import type { DiagnosticRequest, ProviderScrubSet, Resolved, ResolvedOn, ScrubbedHealth, ScrubbedInspection, ScrubbedText } from "#contract";
import { generationReadOf, ownText, ProviderError } from "#contract";
import { SIDE_GEN_POSTURE } from "#src/contract/chat-posture.ts";
import { demandedReasoningOf } from "#src/plan/reasoning.ts";
import { resolveChat } from "#src/plan/request.ts";
import { NO_CHAT_BODY } from "#src/plan/turns.ts";
import type { DiagnosticsDeps, InspectDeps } from "./contract.ts";
import { languageModelFor } from "./model.ts";

const PING_CONTENT = "ping";
// The ping's visible cap. OpenAI's current models answer 400 rather than a `length` finish when the cap leaves room for
// no visible token, even with reasoning off (`docs/law/openai-api-surface.md`, the `max_completion_tokens` row).
const PING_MAX_TOKENS = 16;
const BODY_PREVIEW_LIMIT = 4000;
const INSPECT_LABEL = ownText`endpoint inspector`;
const INSPECT_API = WIRE_INSPECT_API[WIRE.openaiCompat];

const openRouterCreditsSchema = z.looseObject({ data: z.looseObject({ total_credits: z.number(), total_usage: z.number() }) });

// One reader per stated reply shape, so a closed table decides how a body is read and a new shape fails `tsc` here.
const CREDITS_READERS = {
  openrouter: (body): AccountCredits => {
    const parsed = openRouterCreditsSchema.parse(body);
    return { total: parsed.data.total_credits, used: parsed.data.total_usage };
  },
} as const satisfies Record<CreditsReply, (body: unknown) => AccountCredits>;

// A path alone is no credit read: the server's reply body is the shape its row states.
function requireCreditsRead(connection: Resolved, label: ScrubbedText): { readonly path: DeclaredPath; readonly reply: CreditsReply } {
  const { creditsPath: path, creditsReply: reply } = connection.features;
  if (path === undefined || reply === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${label}: this server states no credit read` });
  }
  return { path, reply };
}

interface ReadArgs {
  readonly connection: ResolvedOn<"openai-compat">;
  // Under the base URL, or a path from its origin (a row's `keyCheckPath`).
  readonly path: string | { readonly fromOrigin: DeclaredPath };
  readonly label: ScrubbedText;
  readonly signal: AbortSignal;
}

function readUrl(baseUrl: string, path: ReadArgs["path"]): string {
  return typeof path === "string" ? openAiPath(baseUrl, path) : keyCheckUrl(baseUrl, path.fromOrigin);
}

async function authenticatedRead(deps: DiagnosticsDeps, args: ReadArgs): Promise<unknown> {
  const { connection, path, label, signal } = args;
  const url = readUrl(connection.baseUrl, path);
  const result = await fetchJson({
    fetch: deps.fetch,
    now: deps.now,
    url,
    headers: authHeaders(connection.credential.secret, connection.transport?.headers),
    secrets: resolvedScrubSet(connection),
    label,
    signal,
    wire: connection.wire,
  });
  return result.json;
}

function keyCheckPathOf(connection: Resolved): ReadArgs["path"] {
  const keyCheck = connection.features.keyCheckPath;
  return keyCheck === undefined ? MODELS_PATH : { fromOrigin: keyCheck };
}

/** Credential health by the cheapest authenticated read the row admits: the row's `keyCheckPath` where it states one
 *  (a service whose models list answers without a key), `/models` elsewhere, judged by the one key check
 *  ({@link credentialHealthOfList}). */
export function probeOpenAiCompat(req: DiagnosticRequest<"openai-compat">, deps: DiagnosticsDeps): Promise<ScrubbedHealth> {
  return credentialHealthOfList(
    req,
    () => authenticatedRead(deps, { connection: req.connection, path: keyCheckPathOf(req.connection), label: ownText`credential probe`, signal: req.signal }),
    deps.now,
  );
}

/** The account's credit read, where the server states one (`features.creditsPath` and the body it answers with, `creditsReply`). */
export async function accountCredits(req: DiagnosticRequest<"openai-compat">, deps: DiagnosticsDeps): Promise<AccountCredits> {
  const label = ownText`account credits`;
  const { path, reply } = requireCreditsRead(req.connection, label);
  return CREDITS_READERS[reply](await authenticatedRead(deps, { connection: req.connection, path: { fromOrigin: path }, label, signal: req.signal }));
}

function inspectionRequest(url: string, headers: Record<string, string>, body: unknown, secrets: ProviderScrubSet): ScrubbedInspection["request"] {
  return {
    url: quotedText(url, secrets),
    headers: Object.fromEntries(Object.entries(redactHeaders(headers, secrets)).map(([name, value]) => [name, quotedText(value, secrets)])),
    body: quotedText(JSON.stringify(body, null, 2), secrets),
  };
}

// The one send the model factory made, as the server received it, and its reply as the server sent it.
interface Observed {
  request?: { readonly url: string; readonly headers: Record<string, string>; readonly body: unknown };
  reply?: Response;
}

// The factory always sends a JSON string it serialised itself, so the parse cannot fail here.
function sentBody(body: RequestInit["body"]): unknown {
  return typeof body === "string" ? JSON.parse(body) : "";
}

// Sits under the factory's `wrapFetch` (and under a native route's rewrite), so it sees the final URL, headers
// and body, and keeps a copy of the reply before any translation reads it.
function observingFetch(inner: typeof fetch, observed: Observed): typeof fetch {
  return async (input, init): Promise<Response> => {
    observed.request = { url: requestUrlOf(input), headers: Object.fromEntries(new Headers(init?.headers)), body: sentBody(init?.body) };
    const res = await inner(input, init);
    observed.reply = res.clone();
    return res;
  };
}

// The ping's cap and effort word, as a side-generation turn of the ping's visible cap resolves them: reasoning off where
// the model can turn it off, else its least effort with room to reason beside the reply. A reasoning model that spends
// the bare cap thinking answers 400 rather than a `length` finish, so a working route would read as broken. A connection
// with no generation capability, or a route that spells no effort word, sends the bare cap.
function pingSizing(connection: Resolved): Pick<LanguageModelV4CallOptions, "maxOutputTokens" | "reasoning"> {
  if (connection.capability.kind !== "generation") {
    return { maxOutputTokens: PING_MAX_TOKENS };
  }
  const params = { maxOutputTokens: PING_MAX_TOKENS };
  const read = generationReadOf(connection, INSPECT_LABEL);
  const knobs = resolveChat(params, read, { posture: SIDE_GEN_POSTURE, route: connection });
  const { spelling } = demandedReasoningOf(INSPECT_API, connection, read.generation, {
    params,
    posture: SIDE_GEN_POSTURE,
    terminalToolsAttached: false,
    knobs,
  }).option;
  const word = spelling.channel === "effort-word" ? spelling.word : undefined;
  return { maxOutputTokens: knobs.maxOutputTokens ?? PING_MAX_TOKENS, ...(word === undefined ? {} : { reasoning: word }) };
}

/**
 * The "Send a test request" probe, one few-token chat call through the same model factory and route a chat turn
 * uses (D310). On an own-server row it takes the `nativeChat` route and the openai-compat body shaper: `extras`,
 * the include/exclude pair and the row's feature rules. It does not exercise the turn's computed router
 * fields (`openRouterShape` in `chat-shapes.ts`: reasoning block, plugins, session id, upstream pin) or turn-derived shaping (preset samplers, reasoning, prefill,
 * tools, structured output, cache markers). `ok` means the call came back as a reply the chat path reads. The
 * request is shown as sent, and the response as the server sent it, scrubbed before it is display-eligible.
 */
export async function inspectOpenAiCompatEndpoint(req: DiagnosticRequest<"openai-compat">, deps: InspectDeps): Promise<ScrubbedInspection> {
  const { connection } = req;
  const secrets = resolvedScrubSet(connection);
  const observed: Observed = {};
  const model = languageModelFor({
    connection,
    deps: { fetch: observingFetch(deps.fetch, observed), now: deps.now, app: deps.app },
    label: INSPECT_LABEL,
    api: INSPECT_API,
    plan: null,
    chatBody: NO_CHAT_BODY,
    foldSameRole: false,
    replyImages: false,
    warnings: [],
  });
  // The row's own idle bound, as chat arms it: a hung endpoint fails the test when it would fail a turn.
  const idle = turnAbortSignal(req.signal, connection.features.requestTimeoutMs, deps.scheduleTimeout);
  try {
    await model.doGenerate({
      prompt: [{ role: "user", content: [{ type: "text", text: PING_CONTENT }] }],
      ...pingSizing(connection),
      abortSignal: idle.signal,
    });
    return await inspectionOf(observed, secrets);
  } catch (err) {
    return { ...(await inspectionOf(observed, secrets)), ok: false, error: scrubbedText(errorMessage(err), secrets) };
  } finally {
    idle.dispose();
  }
}

// The inspection of the send `observed` saw. `ok` is the reply's own status; a chat call that threw overrides it to false at the caller.
async function inspectionOf(observed: Observed, secrets: ProviderScrubSet): Promise<ScrubbedInspection> {
  const sent = observed.request ?? { url: "", headers: {}, body: "" };
  const request = inspectionRequest(sent.url, sent.headers, sent.body, secrets);
  const reply = observed.reply;
  if (reply === undefined) {
    return { ok: false, request, response: null };
  }
  // A body that dies mid-read (fetch's `TypeError`, or the abort of the send's own deadline) degrades to an explicit
  // empty preview while status and headers remain inspectable. Any other fault rejects.
  const text = await readCapped(reply, BODY_PREVIEW_LIMIT + secretScrubReach(secrets), secrets).catch((error: unknown): string => {
    if (!isFetchFailure(error)) {
      throw error;
    }
    return "";
  });
  return {
    ok: reply.ok,
    request,
    response: {
      status: reply.status,
      statusText: quotedText(reply.statusText, secrets),
      bodyPreview: quotedText(text, secrets, BODY_PREVIEW_LIMIT),
    },
  };
}
