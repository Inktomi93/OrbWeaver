// A scripted OpenAI-compatible chat endpoint as a `fetch`, plus the request capture it records into.

import { DEFAULT_SLEEPING_KEY } from "@orb/contracts/inference";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import { z } from "zod";
import { finiteReplies } from "../iso/finite-replies.ts";

const objectBody = z.record(z.string(), jsonValueSchema);

export interface RecordedRequest {
  readonly url: string;
  readonly body: z.infer<typeof objectBody>;
  readonly headers: Readonly<Record<string, string>>;
}

/** Read the actual Request produced by the root's egress adapter, including its consumed init fields. */
export async function recordRequest(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<RecordedRequest> {
  const request = new Request(input, init);
  const text = await request.clone().text();
  return { url: request.url, body: objectBody.parse(text === "" ? {} : JSON.parse(text)), headers: Object.fromEntries(request.headers) };
}

export interface OpenAiReply {
  readonly status?: number;
  readonly error?: string;
  /** The request field the error names as refused (`error.param`); absent unless scripted. */
  readonly param?: string;
  readonly content?: string;
  /** A streamed reply sent as these pieces, one content chunk each, the next only once the reader has taken the last, as
   *  a server streams tokens; their join is the content. A request aborted mid-stream errors the body as a fetch does. */
  readonly pieces?: readonly string[];
  /** Reasoning streamed before the reply, one `reasoning_content` chunk per piece. */
  readonly reasoning?: readonly string[];
  readonly finish?: string;
  /** Tool calls streamed after the content, one `tool_calls` chunk each; a reply with calls and no content streams none. */
  readonly toolCalls?: readonly { readonly id: string; readonly name: string; readonly arguments: string }[];
  /** The vendor's per-generation model-mix fingerprint; absent unless scripted, so a fixture cannot invent one. */
  readonly fingerprint?: string;
  /** The `service_tier` every chunk reports, as OpenAI states the tier that served it; absent unless scripted. */
  readonly serviceTier?: string;
  /** The terminal usage frame; the detail axes ride only when scripted, so a fixture cannot invent one. */
  readonly usage?: {
    readonly prompt: number;
    readonly completion: number;
    readonly cached?: number;
    readonly cacheWrite?: number;
    readonly reasoning?: number;
    /** Vendor usage keys beyond the axes above, sent at the usage frame's top level exactly as written. */
    readonly vendor?: Readonly<Record<string, JsonValue>>;
  };
}

const DEFAULT_USAGE: NonNullable<OpenAiReply["usage"]> = { prompt: 10, completion: 5 };

/** The vLLM wake probe path; both servers answer it awake without spending or recording a scripted reply. */
export const SLEEP_PROBE_SUFFIX = "/is_sleeping";

function chunk(choice: Record<string, unknown>, usage: Record<string, unknown> | undefined, answer: OpenAiReply): string {
  const { fingerprint, serviceTier } = answer;
  const data = {
    id: "gen-openai",
    object: "chat.completion.chunk",
    created: 1,
    model: "m",
    choices: [choice],
    ...(usage === undefined ? {} : { usage }),
    ...(fingerprint === undefined ? {} : { ["system_fingerprint"]: fingerprint }),
    ...(serviceTier === undefined ? {} : { ["service_tier"]: serviceTier }),
  };
  return `data: ${JSON.stringify(data)}\n\n`;
}

/** A scripted error answer, in OpenAI's error body: the message, the status as its code, and the refused field when named. */
function errorAnswer(answer: OpenAiReply, message: string): Response {
  const param = answer.param === undefined ? {} : { param: answer.param };
  return Response.json({ error: { message, code: answer.status, ...param } }, { status: answer.status ?? 400 });
}

export interface OpenAiServer extends Disposable {
  readonly execute: typeof fetch;
}

/** A scripted usage as the vendor frame. An axis the script does not name stays out of the bytes entirely,
 *  so a test can prove what the reader does with a frame that really is absent (`?? 0` coercions included). */
function usageFrame(tokens: NonNullable<OpenAiReply["usage"]>): Record<string, unknown> {
  return {
    ["prompt_tokens"]: tokens.prompt,
    ["completion_tokens"]: tokens.completion,
    ...(tokens.cached === undefined && tokens.cacheWrite === undefined
      ? {}
      : {
          ["prompt_tokens_details"]: {
            ...(tokens.cached === undefined ? {} : { ["cached_tokens"]: tokens.cached }),
            ...(tokens.cacheWrite === undefined ? {} : { ["cache_write_tokens"]: tokens.cacheWrite }),
          },
        }),
    ...(tokens.reasoning === undefined ? {} : { ["completion_tokens_details"]: { ["reasoning_tokens"]: tokens.reasoning } }),
    ...tokens.vendor,
  };
}

// The frames as a body the reader pulls one at a time. An abort of the request errors the body, as a fetch's does, so a
// reader that cancels mid-reply sees the same failure it would on the wire.
function framedStream(frames: readonly string[], signal: AbortSignal): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let next = 0;
  // An abort after the last frame finds the body already closed, which a fetch leaves as it is.
  let closed = false;
  return new ReadableStream<Uint8Array>({
    start(controller): void {
      signal.addEventListener(
        "abort",
        () => {
          if (!closed) {
            closed = true;
            controller.error(signal.reason);
          }
        },
        { once: true },
      );
    },
    pull(controller): void {
      const frame = frames[next];
      next += 1;
      if (frame === undefined) {
        closed = true;
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(frame));
    },
  });
}

// A streamed answer's frames: its reasoning, its content pieces, its tool calls, the finish with its usage, and the end.
function streamFrames(answer: OpenAiReply, content: string, finish: string, total: Record<string, unknown>): readonly string[] {
  const pieces = answer.pieces ?? (answer.toolCalls === undefined || answer.content !== undefined ? [content] : []);
  return [
    ...(answer.reasoning ?? []).map((piece) => chunk({ index: 0, delta: { ["reasoning_content"]: piece }, ["finish_reason"]: null }, undefined, answer)),
    ...pieces.map((piece) => chunk({ index: 0, delta: { role: "assistant", content: piece }, ["finish_reason"]: null }, undefined, answer)),
    ...(answer.toolCalls ?? []).map((call, index) =>
      chunk(
        {
          index: 0,
          delta: { ["tool_calls"]: [{ index, id: call.id, type: "function", function: { name: call.name, arguments: call.arguments } }] },
          ["finish_reason"]: null,
        },
        undefined,
        answer,
      ),
    ),
    chunk({ index: 0, delta: {}, ["finish_reason"]: finish }, total, answer),
    "data: [DONE]\n\n",
  ];
}

/** Answer exactly `requests` chat calls from `reply`, streaming or not as the request asks; a further call throws and a call never made fails disposal. */
export function openAiServer(recorded: RecordedRequest[], reply: (body: Record<string, JsonValue>) => OpenAiReply, requests = 1): OpenAiServer {
  using construction = new DisposableStack();
  const nextResponder = construction.use(
    finiteReplies(
      "openai-compatible",
      Array.from({ length: requests }, () => reply),
    ),
  ).take;
  const execute: typeof fetch = async (input, init): Promise<Response> => {
    const request = new Request(input, init);
    if (request.url.endsWith(SLEEP_PROBE_SUFFIX)) {
      return Promise.resolve(Response.json({ [DEFAULT_SLEEPING_KEY]: false }));
    }
    const respond = nextResponder();
    const captured = await recordRequest(request);
    const { body } = captured;
    recorded.push(captured);
    const answer = respond(body);
    if (answer.error !== undefined) {
      return Promise.resolve(errorAnswer(answer, answer.error));
    }
    const content = answer.pieces?.join("") ?? answer.content ?? "ok";
    const finish = answer.finish ?? "stop";
    const tokens = answer.usage ?? DEFAULT_USAGE;
    const total = { ...usageFrame(tokens), ["total_tokens"]: tokens.prompt + tokens.completion };
    if (body["stream"] === true) {
      const frames = streamFrames(answer, content, finish, total);
      return Promise.resolve(new Response(framedStream(frames, request.signal), { status: 200, headers: { "content-type": "text/event-stream" } }));
    }
    const completion = {
      id: "gen-openai",
      object: "chat.completion",
      created: 1,
      model: "m",
      choices: [{ index: 0, message: { role: "assistant", content }, ["finish_reason"]: finish }],
      usage: total,
      ...(answer.fingerprint === undefined ? {} : { ["system_fingerprint"]: answer.fingerprint }),
      ...(answer.serviceTier === undefined ? {} : { ["service_tier"]: answer.serviceTier }),
    };
    return Promise.resolve(Response.json(completion));
  };
  const lifetime = construction.move();
  return { execute, [Symbol.dispose]: () => lifetime.dispose() };
}

/** One scripted reply of the `/responses` protocol: a text turn (optionally reasoned, optionally with a
 *  prompt-cache receipt on the terminal usage), a tool call, or an HTTP error. A reasoned turn's `encryptedContent`
 *  rides its reasoning item only when the request's `include` asks for it, as the vendor does. */
export type ResponsesReply =
  | {
      readonly kind: "text";
      readonly text: string;
      readonly reasoning?: string;
      readonly encryptedContent?: string;
      readonly cachedTokens?: number;
      /** The prompt tokens the turn wrote to the cache, part of the 10 input tokens. */
      readonly cacheWriteTokens?: number;
      /** The tier the completed frame reports as the one that served the turn. */
      readonly serviceTier?: string;
      /** The terminal usage counts, 10 input and 5 output unless scripted; `vendor` keys (a router's `cost`) ride at the
       *  usage object's top level exactly as written. */
      readonly usage?: { readonly input: number; readonly output: number; readonly vendor?: Readonly<Record<string, JsonValue>> };
    }
  | { readonly kind: "tool-call"; readonly name: string; readonly arguments: string }
  /** `code` is the vendor's `error.code`, as OpenAI names a refusal it can act on. */
  | { readonly kind: "error"; readonly status?: number; readonly message: string; readonly code?: string };

const DEFAULT_RESPONSES_USAGE: NonNullable<Extract<ResponsesReply, { readonly kind: "text" }>["usage"]> = { input: 10, output: 5 };

/** The Responses `include` member that asks for each reasoning item's encrypted content
 *  (https://developers.openai.com/api/reference/resources/responses). */
const ENCRYPTED_REASONING_INCLUDE = "reasoning.encrypted_content";

function encryptedAsked(body: z.infer<typeof objectBody>): boolean {
  const include = body["include"];
  return Array.isArray(include) && include.includes(ENCRYPTED_REASONING_INCLUDE);
}

/** One summarized reasoning item as the vendor streams it, its encrypted content on the closing item when there is one. */
function reasoningFrames(frame: (type: string, payload: Record<string, JsonValue>) => string, text: string, encrypted: string | undefined): readonly string[] {
  const done: Record<string, JsonValue> = { type: "reasoning", id: "rs-1", ...(encrypted === undefined ? {} : { ["encrypted_content"]: encrypted }) };
  return [
    frame("response.output_item.added", { ["output_index"]: 0, item: { type: "reasoning", id: "rs-1" } }),
    frame("response.reasoning_summary_part.added", { ["item_id"]: "rs-1", ["output_index"]: 0, ["summary_index"]: 0 }),
    frame("response.reasoning_summary_text.delta", { ["item_id"]: "rs-1", ["output_index"]: 0, ["summary_index"]: 0, delta: text }),
    frame("response.reasoning_summary_part.done", { ["item_id"]: "rs-1", ["output_index"]: 0, ["summary_index"]: 0 }),
    frame("response.output_item.done", { ["output_index"]: 0, item: done }),
  ];
}

// The terminal frame's response: usage, with the cache receipt, the serving tier and vendor keys only when the reply
// scripts them.
function completedResponse(response: Record<string, JsonValue>, answer: Exclude<ResponsesReply, { readonly kind: "error" }>): Record<string, JsonValue> {
  const text = answer.kind === "text" ? answer : undefined;
  const usage = text?.usage ?? DEFAULT_RESPONSES_USAGE;
  return {
    ...response,
    ...(text?.serviceTier === undefined ? {} : { ["service_tier"]: text.serviceTier }),
    usage: {
      ["input_tokens"]: usage.input,
      ["output_tokens"]: usage.output,
      ...usage.vendor,
      ...(text?.cachedTokens === undefined && text?.cacheWriteTokens === undefined
        ? {}
        : {
            ["input_tokens_details"]: {
              ...(text.cachedTokens === undefined ? {} : { ["cached_tokens"]: text.cachedTokens }),
              ...(text.cacheWriteTokens === undefined ? {} : { ["cache_write_tokens"]: text.cacheWriteTokens }),
            },
          }),
    },
  };
}

// The vendor's error envelope, with its `code` only when the reply names one.
function responsesErrorAnswer(answer: Extract<ResponsesReply, { readonly kind: "error" }>): Response {
  const error = { message: answer.message, type: "invalid_request_error", ...(answer.code === undefined ? {} : { code: answer.code }) };
  return Response.json({ error }, { status: answer.status ?? 400 });
}

/**
 * A scripted `/responses` endpoint as a `fetch`, on the same capture discipline as {@link openAiServer}.
 * The events are the OpenAI summary spelling (the arms `@ai-sdk/openai`'s chunk union declares); the raw
 * dialect DeepSeek actually streams (`response.reasoning_text.*`) is spelled inline by the test that
 * pins the dialect rewriter (MEASURED vendor form, 2026-11-17).
 */
export function openAiResponsesServer(
  recorded: RecordedRequest[],
  respond: (body: z.infer<typeof objectBody>) => ResponsesReply,
): {
  execute: typeof fetch;
  [Symbol.dispose]: () => void;
} {
  const execute: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith(SLEEP_PROBE_SUFFIX)) {
      return Promise.resolve(Response.json({ [DEFAULT_SLEEPING_KEY]: false }));
    }
    const captured = await recordRequest(request);
    recorded.push(captured);
    const answer = respond(captured.body);
    if (answer.kind === "error") {
      return Promise.resolve(responsesErrorAnswer(answer));
    }
    const frame = (type: string, payload: Record<string, JsonValue>): string => `event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`;
    const response: Record<string, JsonValue> = { id: "resp-1", ["created_at"]: 1, model: "m" };
    const frames: string[] = [frame("response.created", { response }), frame("response.in_progress", { response })];
    if (answer.kind === "tool-call") {
      const item: Record<string, JsonValue> = {
        type: "function_call",
        id: "fc-1",
        ["call_id"]: "call-1",
        name: answer.name,
        arguments: answer.arguments,
        status: "completed",
      };
      frames.push(
        frame("response.output_item.added", { ["output_index"]: 0, item: { ...item, arguments: "", status: "in_progress" } }),
        frame("response.function_call_arguments.delta", { ["item_id"]: "fc-1", ["output_index"]: 0, delta: answer.arguments }),
        frame("response.function_call_arguments.done", { ["item_id"]: "fc-1", ["output_index"]: 0, arguments: answer.arguments }),
        frame("response.output_item.done", { ["output_index"]: 0, item }),
      );
    } else {
      let outputIndex = 0;
      if (answer.reasoning !== undefined) {
        frames.push(...reasoningFrames(frame, answer.reasoning, encryptedAsked(captured.body) ? answer.encryptedContent : undefined));
        outputIndex = 1;
      }
      frames.push(
        frame("response.output_item.added", { ["output_index"]: outputIndex, item: { type: "message", id: "msg-1" } }),
        frame("response.output_text.delta", { ["item_id"]: "msg-1", ["output_index"]: outputIndex, delta: answer.text }),
        frame("response.output_text.done", { ["item_id"]: "msg-1", ["output_index"]: outputIndex, text: answer.text }),
        frame("response.output_item.done", {
          ["output_index"]: outputIndex,
          item: { type: "message", id: "msg-1", content: [{ type: "output_text", text: answer.text }] },
        }),
      );
    }
    frames.push(frame("response.completed", { response: completedResponse(response, answer) }));
    return Promise.resolve(new Response(frames.join(""), { status: 200, headers: { "content-type": "text/event-stream" } }));
  };
  return { execute, [Symbol.dispose]: (): void => undefined };
}
