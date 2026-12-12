// Ollama's native chat route under the openai-compat backend (D310): the SDK still builds an OpenAI chat body
// and parses OpenAI chunks, and this file translates both ends. `/v1/chat/completions` drops `num_ctx` and
// the samplers Ollama's Go decoder has no field for, so a row whose folded `features.nativeChat` is `ollama`
// sends `/api/chat` instead. Both ends are translated inside `wrapFetch`, the request in `shapeBody` and the reply
// after its tap, so the wire capture holds the native body and the native reply while the SDK reads OpenAI chunks.

import type { ChatReplySlot, PlannedBodyKey } from "@orb/contracts/inference";
import { ANTISLOP_FIELDS, joinRoleText, PARALLEL_TOOL_CALLS_FIELD, ROUTE_BODY_KEY } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { parseJsonText } from "@orb/kit/json";
import { readingSource } from "@orb/kit/stream-read";
import { z } from "zod";
import {
  CONTENT_TYPE,
  ERROR_BODY_LIMIT,
  EVENT_STREAM,
  encodeSseData,
  JSON_CONTENT_TYPE,
  readCapped,
  requestUrlOf,
  SSE_BUFFER_LIMIT,
  SSE_DONE_LINE,
  serverRootOf,
} from "#backends/http";
import type { ReadReplyBody } from "#backends/language-model";
import type { ScrubbedText, ScrubbedWarning } from "#contract";
import { ownText, ProviderError } from "#contract";
import type { NativeThinkPlan } from "#src/contract/compose.ts";
import { EFFORT_OFF } from "#src/contract/compose.ts";
import { CHAT_BODY_KEY, CHAT_PART_TYPE, CHAT_WIRE_KEY, parseDataUrl } from "#src/contract/wire-vocabulary.ts";

const CHAT_COMPLETIONS_SUFFIX = "/chat/completions";
const NATIVE_CHAT_PATH = "/api/chat";
/** The `/api/chat` body key the thinking switch rides under; the applied-effort reader reads the same key back. */
export const OLLAMA_THINK_KEY = "think";

// The chat body keys `@ai-sdk/openai-compatible` writes (its chat model's `getArgs` and `doStream`). The vendor-literal
// suite (`tests/inference/conformance/vendor-literals.repo.int.test.ts`) pins this tuple to the installed dist, so a key a
// bump adds fails there instead of reaching `/api/chat` untranslated.
const COMPATIBLE_SDK_BODY_KEYS = [
  "model",
  "user",
  "max_tokens",
  "temperature",
  "top_p",
  "frequency_penalty",
  "presence_penalty",
  "response_format",
  "stop",
  "seed",
  "reasoning_effort",
  "verbosity",
  "messages",
  "tools",
  "tool_choice",
  "stream",
  "stream_options",
] as const;
// The OpenAI-only body keys neither the SDK nor the planner writes that a body can still carry.
const OPENAI_ONLY_BODY_KEYS = ["n"] as const;
type OpenAiBodyKey = (typeof COMPATIBLE_SDK_BODY_KEYS)[number] | (typeof OPENAI_ONLY_BODY_KEYS)[number] | PlannedBodyKey;

// What `/api/chat` gets for each OpenAI body key: the output cap becomes `options.num_predict`, a key `/api/chat` has no
// field for is dropped (translated by `computedTopLevel` or meaningless here), and the rest pass through. The samplers
// move into `options` first, under the keys the sampling planner spelled for this row (`samplerBodyKeys`).
// The route fields (`ROUTE_BODY_KEY`) and the antislop allow list pass: `/api/chat` has no field for them and its
// decoder skips an unknown key, so they change nothing on Ollama itself, but the planner writes each only where the
// row or the user's own body declared it, and a dropped key would lose that ask without a word. They stay in the
// native body as the siblings `banned_strings`, `slop_list` and `slop_strength` do, for a server behind this route that reads them.
const NATIVE_KEY_FATE = {
  model: "pass",
  user: "drop",
  ["max_tokens"]: "numPredict",
  ["max_completion_tokens"]: "numPredict",
  temperature: "pass",
  ["top_p"]: "pass",
  ["frequency_penalty"]: "pass",
  ["presence_penalty"]: "pass",
  ["response_format"]: "drop",
  stop: "pass",
  seed: "pass",
  [CHAT_BODY_KEY.reasoningEffort]: "drop",
  verbosity: "pass",
  [CHAT_BODY_KEY.messages]: "drop",
  tools: "pass",
  ["tool_choice"]: "drop",
  stream: "pass",
  ["stream_options"]: "drop",
  n: "drop",
  [PARALLEL_TOOL_CALLS_FIELD]: "drop",
  ["thinking_budget_tokens"]: "pass",
  ["thinking_token_budget"]: "pass",
  [CHAT_BODY_KEY.chatTemplateKwargs]: "pass",
  logprobs: "pass",
  ["top_logprobs"]: "pass",
  ["logit_bias"]: "drop",
  [ANTISLOP_FIELDS.slopAllow]: "pass",
  [ROUTE_BODY_KEY.cacheControl]: "pass",
  [ROUTE_BODY_KEY.promptCacheRetention]: "pass",
  [ROUTE_BODY_KEY.promptCacheKey]: "pass",
  [ROUTE_BODY_KEY.promptCacheOptions]: "pass",
  [ROUTE_BODY_KEY.sessionId]: "pass",
} as const satisfies Record<OpenAiBodyKey, "pass" | "drop" | "numPredict">;

function keysOfFate(fate: (typeof NATIVE_KEY_FATE)[OpenAiBodyKey]): ReadonlySet<string> {
  return new Set(Object.entries(NATIVE_KEY_FATE).flatMap(([key, each]) => (each === fate ? [key] : [])));
}

const OUTPUT_CAP_KEYS = keysOfFate("numPredict");
const DROPPED_KEYS = keysOfFate("drop");
const NUM_PREDICT = "num_predict";

type Json = Record<string, unknown>;

// The keys of one Ollama `/api/chat` message, in Ollama's own spelling: its role is Ollama's word, not the OpenAI
// delta's, and its reasoning rides `thinking`.
const OLLAMA_MESSAGE_KEYS = ["role", "content", "images", "tool_calls", "thinking", "tool_name", "tool_call_id"] as const;
type OllamaMessageKey = (typeof OLLAMA_MESSAGE_KEYS)[number];
/** One message of an Ollama `/api/chat` body, so a misspelled key in a message this backend builds fails `tsc`. */
type OllamaChatMessage = Readonly<Partial<Record<OllamaMessageKey, unknown>>>;

function imageData(part: Json, label: ScrubbedText): string {
  const payload = part[CHAT_PART_TYPE.imageUrl];
  const url = isPlainObject(payload) ? payload["url"] : undefined;
  const parsed = typeof url === "string" ? parseDataUrl(url) : null;
  if (parsed === null) {
    // `/api/chat` takes base64 image bytes only; it never fetches a URL.
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`${label}: Ollama's chat route takes inline images only, and this one is a URL`,
    });
  }
  return parsed.data;
}

function contentOf(content: unknown, label: ScrubbedText): { readonly text: string; readonly images: readonly string[] } {
  if (typeof content === "string" || content === null || content === undefined) {
    return { text: content ?? "", images: [] };
  }
  const parts = Array.isArray(content) ? content.filter(isPlainObject) : [];
  // `/api/chat` takes one string per message, so a run the same-role fold made one message of parts joins here.
  const text = joinRoleText(parts.flatMap((part) => (part["type"] === CHAT_PART_TYPE.text && typeof part["text"] === "string" ? [part["text"]] : [])));
  const images = parts.filter((part) => part["type"] === CHAT_PART_TYPE.imageUrl).map((part) => imageData(part, label));
  return { text, images };
}

// Bytes that do not parse cannot heal on a retry: the destination would send the same bytes again. No cause: the parser's
// error quotes the text's opening characters, a server line's or a model-written argument's, and a logger folds a cause's
// message into its line.
function notJson(message: ScrubbedText): ProviderError {
  return new ProviderError({ kind: "invalid", retryable: false, message });
}

function parsedArguments(raw: unknown): unknown {
  if (typeof raw !== "string") {
    return raw ?? {};
  }
  const parsed = parseJsonText(raw);
  if (parsed === undefined) {
    throw notJson(ownText`a replayed tool call carries arguments that are not JSON`);
  }
  return parsed;
}

function nativeToolCalls(calls: unknown): Json[] | undefined {
  if (!Array.isArray(calls) || calls.length === 0) {
    return;
  }
  return calls.filter(isPlainObject).map((call) => {
    const fn = isPlainObject(call["function"]) ? call["function"] : {};
    return { ...(typeof call["id"] === "string" ? { id: call["id"] } : {}), function: { name: fn["name"], arguments: parsedArguments(fn["arguments"]) } };
  });
}

// Remember each call id's tool name, so the tool row that answers it can be named.
function rememberToolNames(calls: unknown, toolNames: Map<string, string>): void {
  for (const call of Array.isArray(calls) ? calls.filter(isPlainObject) : []) {
    const name = isPlainObject(call["function"]) ? call["function"]["name"] : undefined;
    if (typeof call["id"] === "string" && typeof name === "string") {
      toolNames.set(call["id"], name);
    }
  }
}

function nativeMessage(row: Json, toolNames: ReadonlyMap<string, string>, label: ScrubbedText): OllamaChatMessage {
  const { text, images } = contentOf(row["content"], label);
  const toolCalls = nativeToolCalls(row["tool_calls"]);
  const callId = typeof row["tool_call_id"] === "string" ? row["tool_call_id"] : undefined;
  const answered = callId === undefined ? undefined : toolNames.get(callId);
  const thinking = row[CHAT_WIRE_KEY.reasoningContent] ?? row["reasoning"];
  return {
    role: row["role"],
    content: text,
    ...(images.length > 0 ? { images: [...images] } : {}),
    ...(toolCalls !== undefined ? { ["tool_calls"]: toolCalls } : {}),
    ...(typeof thinking === "string" && thinking !== "" ? { thinking } : {}),
    ...(answered !== undefined ? { ["tool_name"]: answered } : {}),
    ...(callId !== undefined ? { ["tool_call_id"]: callId } : {}),
  };
}

// OpenAI messages to Ollama's: string content, base64 `images`, object tool arguments, replayed thinking as
// `thinking`, and tool results paired with calls by name and id. The capture records the submitted history.
// Ollama's llama-server chat path omits the separate thinking field while its Qwen3.5 renderer can place it in the
// prompt, and the connection does not report which path handled a request (`docs/law/inference-local-servers-detail.md`).
function nativeMessages(messages: unknown, label: ScrubbedText): OllamaChatMessage[] {
  const rows = Array.isArray(messages) ? messages.filter(isPlainObject) : [];
  const toolNames = new Map<string, string>();
  return rows.map((row) => {
    rememberToolNames(row["tool_calls"], toolNames);
    return nativeMessage(row, toolNames, label);
  });
}

// `response_format` as Ollama's `format`: `json` for a JSON object, the schema itself for a JSON schema.
function formatOf(responseFormat: unknown): unknown {
  if (!isPlainObject(responseFormat)) {
    return;
  }
  if (responseFormat["type"] === "json_object") {
    return "json";
  }
  return responseFormat["type"] === "json_schema" && isPlainObject(responseFormat["json_schema"]) ? responseFormat["json_schema"]["schema"] : undefined;
}

// `reasoning_effort` as Ollama's `think`: off for `none`, a word the user's own body set as they wrote it, and
// otherwise what the reasoning plan spelled for this route (`plan/reasoning.ts`) for a body with a word or with none.
function thinkOf(
  effort: unknown,
  think: NativeThinkPlan | undefined,
  userOwned: ReadonlySet<string>,
  warnings: ScrubbedWarning[] | undefined,
): boolean | string | undefined {
  if (effort === EFFORT_OFF) {
    return false;
  }
  if (typeof effort !== "string") {
    return think?.bare;
  }
  if (userOwned.has(CHAT_BODY_KEY.reasoningEffort) || think === undefined) {
    return effort;
  }
  if (think.leveled.warning !== undefined) {
    warnings?.push(think.leveled.warning);
  }
  return think.leveled.value;
}

const STREAM_KEY = "stream";
const FORMAT_KEY = "format";
const KEEP_ALIVE_KEY = "keep_alive";
const OPTIONS_KEY = "options";

// `options` as sent: the user's own object over ours key by key; one they set to a non-object, or excluded,
// stands as they left it, so none of ours is sent.
function nativeOptions(body: Json, ours: Json, userOwned: ReadonlySet<string>): Json {
  const theirs = body[OPTIONS_KEY];
  if (isPlainObject(theirs)) {
    return { [OPTIONS_KEY]: { ...ours, ...theirs } };
  }
  if (userOwned.has(OPTIONS_KEY)) {
    return OPTIONS_KEY in body ? { [OPTIONS_KEY]: theirs } : {};
  }
  return { [OPTIONS_KEY]: ours };
}

// The top-level keys this file computes, each skipped where the user's body settled it: a `messages` array
// the user set rides as they wrote it, untranslated. Thunks, so a settled key's translation never runs.
function computedTopLevel(
  body: Json,
  args: {
    readonly label: ScrubbedText;
    readonly think?: NativeThinkPlan | undefined;
    readonly keepAlive?: string | undefined;
    readonly warnings?: ScrubbedWarning[] | undefined;
  },
  userOwned: ReadonlySet<string>,
): Json {
  const computed: [string, () => unknown][] = [
    // `/api/chat` streams unless told otherwise, and the SDK's non-streaming generate sends no `stream` key.
    [STREAM_KEY, (): boolean => body[STREAM_KEY] === true],
    [CHAT_BODY_KEY.messages, (): OllamaChatMessage[] => nativeMessages(body[CHAT_BODY_KEY.messages], args.label)],
    [FORMAT_KEY, (): unknown => formatOf(body["response_format"])],
    [OLLAMA_THINK_KEY, (): boolean | string | undefined => thinkOf(body[CHAT_BODY_KEY.reasoningEffort], args.think, userOwned, args.warnings)],
    [KEEP_ALIVE_KEY, (): string | undefined => args.keepAlive],
  ];
  const out: Json = userOwned.has(CHAT_BODY_KEY.messages) && CHAT_BODY_KEY.messages in body ? { [CHAT_BODY_KEY.messages]: body[CHAT_BODY_KEY.messages] } : {};
  for (const [key, value] of computed) {
    const resolved = userOwned.has(key) ? undefined : value();
    if (resolved !== undefined) {
      out[key] = resolved;
    }
  }
  return out;
}

/**
 * The OpenAI chat body the SDK built (after `extras` and `includeBody`) as an `/api/chat` body. `numCtx` is the
 * resolved window, sent as `options.num_ctx` so the server runs the window the capability states.
 * `samplerKeys` are the body keys the sampler seam spells for this row; each moves into `options` as is.
 * `keepAlive` and `numBatch` are the connection's own (`features.keepAlive`, `features.numBatch`). Keys
 * this file does not know pass through unchanged, so a native field set in `includeBody` reaches the server,
 * and an `options` object set there wins over the translated one key by key. `userOwned` is every top-level key
 * the user's body set or excluded (`userOwnedBodyKeys`): no key this file computes (`stream`, `messages`, `format`,
 * `think`, `keep_alive`) is written over one of them, so a set key stands as the user wrote it, untranslated, and
 * an excluded one stays absent.
 */
export function toOllamaChat(
  body: Json,
  args: {
    readonly numCtx: number | undefined;
    readonly samplerKeys: ReadonlySet<string>;
    readonly label: ScrubbedText;
    readonly think: NativeThinkPlan | undefined;
    readonly userOwned: ReadonlySet<string>;
    readonly keepAlive: string | undefined;
    readonly numBatch: number | undefined;
    /** Where a level `think` cannot spell is said. */
    readonly warnings: ScrubbedWarning[];
  },
): Json {
  const options: Json = {};
  const rest: Json = {};
  for (const [key, value] of Object.entries(body)) {
    if (args.samplerKeys.has(key)) {
      options[key] = value;
    } else if (OUTPUT_CAP_KEYS.has(key)) {
      options[NUM_PREDICT] = value;
    } else if (!DROPPED_KEYS.has(key) && key !== OPTIONS_KEY) {
      rest[key] = value;
    }
  }
  const { userOwned } = args;
  return {
    ...rest,
    ...computedTopLevel(body, args, userOwned),
    ...nativeOptions(
      body,
      {
        ...options,
        ...(args.numCtx !== undefined ? { ["num_ctx"]: args.numCtx } : {}),
        ...(args.numBatch !== undefined ? { ["num_batch"]: args.numBatch } : {}),
      },
      userOwned,
    ),
  };
}

// Per-stream state: tool calls get a running index and an id, and a turn that called a tool finishes as one.
interface StreamState {
  toolCalls: number;
}

function usageOf(line: Json): Json | undefined {
  if (line["done"] !== true) {
    return;
  }
  const prompt = typeof line["prompt_eval_count"] === "number" ? line["prompt_eval_count"] : 0;
  const completion = typeof line["eval_count"] === "number" ? line["eval_count"] : 0;
  const cached = line["prompt_eval_cached_count"];
  return {
    ["prompt_tokens"]: prompt,
    ["completion_tokens"]: completion,
    ["total_tokens"]: prompt + completion,
    ...(typeof cached === "number" ? { ["prompt_tokens_details"]: { ["cached_tokens"]: cached } } : {}),
  };
}

function openAiToolCalls(calls: unknown, state: StreamState): Json[] | undefined {
  if (!Array.isArray(calls) || calls.length === 0) {
    return;
  }
  return calls.filter(isPlainObject).map((call) => {
    const fn = isPlainObject(call["function"]) ? call["function"] : {};
    const index = state.toolCalls;
    state.toolCalls += 1;
    const args = fn["arguments"];
    return {
      index,
      id: typeof call["id"] === "string" ? call["id"] : `call_${index}`,
      type: "function",
      function: { name: fn["name"], arguments: typeof args === "string" ? args : JSON.stringify(args ?? {}) },
    };
  });
}

function finishReasonOf(line: Json, state: StreamState): string | null {
  if (line["done"] !== true) {
    return null;
  }
  if (state.toolCalls > 0) {
    return "tool_calls";
  }
  return line["done_reason"] === "length" ? "length" : "stop";
}

function slotOf(message: unknown, state: StreamState): ChatReplySlot {
  const msg = isPlainObject(message) ? message : {};
  const toolCalls = openAiToolCalls(msg["tool_calls"], state);
  return {
    role: "assistant",
    content: typeof msg["content"] === "string" ? msg["content"] : "",
    ...(typeof msg["thinking"] === "string" && msg["thinking"] !== "" ? { [CHAT_WIRE_KEY.reasoningContent]: msg["thinking"] } : {}),
    ...(toolCalls !== undefined ? { ["tool_calls"]: toolCalls } : {}),
  };
}

function errorOf(line: Json): Json | undefined {
  return typeof line["error"] === "string" ? { error: { message: line["error"] } } : undefined;
}

function chunkOf(line: Json, state: StreamState): Json {
  const error = errorOf(line);
  if (error !== undefined) {
    return error;
  }
  const usage = usageOf(line);
  return {
    object: "chat.completion.chunk",
    model: line["model"],
    choices: [{ index: 0, delta: slotOf(line["message"], state), ["finish_reason"]: finishReasonOf(line, state) }],
    ...(usage !== undefined ? { usage } : {}),
  };
}

function completionOf(line: Json): Json {
  const error = errorOf(line);
  if (error !== undefined) {
    return error;
  }
  const state: StreamState = { toolCalls: 0 };
  const message = slotOf(line["message"], state);
  return {
    object: "chat.completion",
    model: line["model"],
    choices: [{ index: 0, message, ["finish_reason"]: finishReasonOf({ ...line, done: true }, state) }],
    usage: usageOf({ ...line, done: true }),
  };
}

const ollamaChatResponseSchema = z.looseObject({
  model: z.string().optional(),
  error: z.string().optional(),
  done: z.boolean().optional(),
  done_reason: z.string().optional(),
  prompt_eval_count: z.int().nonnegative().optional(),
  eval_count: z.int().nonnegative().optional(),
  prompt_eval_cached_count: z.int().nonnegative().optional(),
  message: z
    .looseObject({
      content: z.string().optional(),
      thinking: z.string().optional(),
      tool_calls: z
        .array(
          z.looseObject({
            id: z.string().optional(),
            function: z.looseObject({ name: z.string(), arguments: z.unknown() }),
          }),
        )
        .optional(),
    })
    .optional(),
});

function parseLine(text: string, label: ScrubbedText): Json {
  const parsed = parseJsonText(text);
  if (parsed === undefined) {
    // Not retryable, so a malformed body never spends the turn three times. A TRUNCATED body is the transient case, and
    // it is refused retryable elsewhere (`Ollama answered with no body`).
    throw notJson(ownText`${label}: Ollama sent a line that is not JSON`);
  }
  const result = ollamaChatResponseSchema.safeParse(parsed);
  if (!result.success) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${label}: Ollama sent a malformed native chat response` });
  }
  return result.data;
}

// Ollama's NDJSON stream as OpenAI SSE: one `data:` chunk per line, then `[DONE]`. The shared reader cancels the server's
// stream on every exit, a refused line and the consumer's cancel included, so an abort reaches the socket.
function sseFromNdjson(body: ReadableStream<Uint8Array>, label: ScrubbedText): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const source = readingSource<Uint8Array, Uint8Array>(body, async function* (chunks): AsyncGenerator<Uint8Array> {
    const decoder = new TextDecoder();
    const state: StreamState = { toolCalls: 0 };
    const encoded = (line: string): Uint8Array[] => (line.trim() === "" ? [] : [encoder.encode(encodeSseData(chunkOf(parseLine(line, label), state)))]);
    let buffer = "";
    for await (const chunk of chunks) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      if (buffer.length > SSE_BUFFER_LIMIT) {
        throw new ProviderError({ kind: "server", retryable: false, message: ownText`${label}: an Ollama line ran past ${SSE_BUFFER_LIMIT} characters` });
      }
      for (const line of lines) {
        yield* encoded(line);
      }
    }
    yield* encoded(buffer + decoder.decode());
    yield encoder.encode(SSE_DONE_LINE);
  });
  return new ReadableStream<Uint8Array>(source);
}

function headersWith(res: Response, contentType: string): Headers {
  const headers = new Headers(res.headers);
  headers.set(CONTENT_TYPE, contentType);
  headers.delete("content-length");
  return headers;
}

// An Ollama error body (`{"error":"…"}`) in the OpenAI error shape the SDK's error handler reads.
async function failedResponse(res: Response): Promise<Response> {
  const text = await readCapped(res, ERROR_BODY_LIMIT);
  // A non-JSON error body is still the server's message, handed on whole.
  const parsed = parseJsonText(text);
  const message = isPlainObject(parsed) && typeof parsed["error"] === "string" ? parsed["error"] : text;
  return new Response(JSON.stringify({ error: { message } }), { status: res.status, statusText: res.statusText, headers: headersWith(res, JSON_CONTENT_TYPE) });
}

/** Ollama's reply (NDJSON, a JSON completion, or its error body) in the OpenAI shape the SDK reads. */
export async function fromOllamaChat(res: Response, readBody: ReadReplyBody, label: ScrubbedText): Promise<Response> {
  if (!res.ok) {
    return await failedResponse(res);
  }
  const contentType = (res.headers.get(CONTENT_TYPE) ?? "").toLowerCase();
  if (contentType.includes(JSON_CONTENT_TYPE)) {
    const body = completionOf(parseLine(await readBody(res), label));
    return new Response(JSON.stringify(body), { status: res.status, statusText: res.statusText, headers: headersWith(res, JSON_CONTENT_TYPE) });
  }
  if (res.body === null) {
    throw new ProviderError({ kind: "server", retryable: true, message: ownText`${label}: Ollama answered with no body` });
  }
  return new Response(sseFromNdjson(res.body, label), { status: res.status, statusText: res.statusText, headers: headersWith(res, EVENT_STREAM) });
}

/** The fetch under `wrapFetch` for a native row: the SDK's `…/v1/chat/completions` becomes `/api/chat` on the
 *  server root. The reply comes back as Ollama sent it; `wrapFetch` taps it, then translates it with
 *  {@link fromOllamaChat}. Any other path passes through. */
export function ollamaNativeFetch(inner: typeof fetch, args: { readonly baseUrl: string }): typeof fetch {
  return async (input, init): Promise<Response> =>
    await inner(requestUrlOf(input).endsWith(CHAT_COMPLETIONS_SUFFIX) ? `${serverRootOf(args.baseUrl)}${NATIVE_CHAT_PATH}` : input, init);
}
