// The openai-compatible reply reshaper: a row's `transport.responseMap` and `features.reasoningKeys` re-spell each SSE chunk
// or the JSON body through the user's dot paths before the SDK parses it, so a non-OpenAI reply still lands on the SDK's
// chunk schema. It runs after the wire capture's tap (`packages/inference/src/backends/language-model/fetch.ts`), so the
// capture holds the bytes the server sent, and only on a 2xx: an error body reaches the SDK's own failed-response handler
// as the server wrote it.
//   • A declared-JSON 2xx that does not parse is a retryable `server` error, never an empty success.

import { isPlainObject } from "@orb/kit/guards";
import { CONTENT_TYPE, EVENT_STREAM, encodeSseData, JSON_CONTENT_TYPE, parseOpenAiSse, readSuccessBody, SSE_DONE_LINE } from "#backends/http";
import type { ResponseMap } from "#contract";
import { ProviderError } from "#contract";
import { CHAT_WIRE_KEY, SYSTEM_FINGERPRINT_WIRE_KEY } from "#src/contract/wire-vocabulary.ts";

/** What one reshape reads: the row's map and reasoning spellings, and the label a refusal names. */
interface ReshapeArgs {
  readonly responseMap: ResponseMap | undefined;
  readonly reasoningKeys: readonly string[] | undefined;
  readonly label: string;
}

const REFUSAL_KEY = "refusal";
const USAGE_KEY = "usage";

// Every path present — `Required<ResponseMap>` keeps `| undefined` under `exactOptionalPropertyTypes`.
type FullResponseMap = { readonly [K in keyof ResponseMap]-?: string };

// The OpenAI-compatible defaults the user's dot paths OVERRIDE (an unset path keeps the default).
const STREAM_DEFAULT_MAP: FullResponseMap = {
  contentPath: "choices.0.delta.content",
  reasoningPath: "choices.0.delta.reasoning",
  finishReasonPath: "choices.0.finish_reason",
  promptTokensPath: "usage.prompt_tokens",
  completionTokensPath: "usage.completion_tokens",
  errorMessagePath: "error.message",
  errorCodePath: "error.code",
  toolCallsPath: "choices.0.delta.tool_calls",
};
const BODY_DEFAULT_MAP: FullResponseMap = {
  contentPath: "choices.0.message.content",
  reasoningPath: "choices.0.message.reasoning",
  finishReasonPath: "choices.0.finish_reason",
  promptTokensPath: "usage.prompt_tokens",
  completionTokensPath: "usage.completion_tokens",
  errorMessagePath: "error.message",
  errorCodePath: "error.code",
  toolCallsPath: "choices.0.message.tool_calls",
};

function withResponseMap(base: FullResponseMap, override: ResponseMap | undefined): FullResponseMap {
  if (override === undefined) {
    return base;
  }
  return {
    contentPath: override.contentPath ?? base.contentPath,
    reasoningPath: override.reasoningPath ?? base.reasoningPath,
    finishReasonPath: override.finishReasonPath ?? base.finishReasonPath,
    promptTokensPath: override.promptTokensPath ?? base.promptTokensPath,
    completionTokensPath: override.completionTokensPath ?? base.completionTokensPath,
    errorMessagePath: override.errorMessagePath ?? base.errorMessagePath,
    errorCodePath: override.errorCodePath ?? base.errorCodePath,
    toolCallsPath: override.toolCallsPath ?? base.toolCallsPath,
  };
}

function readPath(root: unknown, path: string): unknown {
  let cur: unknown = root;
  for (const seg of path.split(".")) {
    if (Array.isArray(cur)) {
      cur = cur[Number(seg)];
    } else if (isPlainObject(cur)) {
      cur = cur[seg];
    } else {
      return;
    }
  }
  return cur;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

// The two token totals come from the user's paths; every other field the reply's `usage` carries rides through under its
// OpenAI spelling, because the usage readers look for them there: the cached and cache-written tokens, the reasoning
// tokens, and a router's reported cost with its split.
function reshapedUsage(raw: unknown, map: FullResponseMap): Record<string, unknown> {
  const promptTokens = readPath(raw, map.promptTokensPath);
  const completionTokens = readPath(raw, map.completionTokensPath);
  if (typeof promptTokens !== "number" && typeof completionTokens !== "number") {
    return {};
  }
  const carried = readPath(raw, USAGE_KEY);
  return {
    [USAGE_KEY]: {
      ...(isPlainObject(carried) ? carried : {}),
      prompt_tokens: numberOrNull(promptTokens),
      completion_tokens: numberOrNull(completionTokens),
    },
  };
}

function reshapedError(raw: unknown, map: FullResponseMap): Record<string, unknown> {
  const errorMessage = readPath(raw, map.errorMessagePath);
  return typeof errorMessage === "string" ? { error: { message: errorMessage, code: readPath(raw, map.errorCodePath) ?? null } } : {};
}

// OpenAI's refusal channel has no map path: a vendor that sends one sends it under the OpenAI spelling, so it is carried
// through the rebuild from there. Rebuilt away, the raw-chunk tap (`packages/inference/src/backends/openai-compat/raw-tap.ts`)
// never sees it and a refused turn reads as an empty answer.
function reshapedSlot(raw: unknown, map: FullResponseMap, stream: boolean): Record<string, unknown> {
  const content = readPath(raw, map.contentPath);
  const reasoning = readPath(raw, map.reasoningPath);
  const toolCalls = readPath(raw, map.toolCallsPath);
  const refusal = readPath(raw, `choices.0.${stream ? "delta" : "message"}.${REFUSAL_KEY}`);
  return {
    content: typeof content === "string" ? content : null,
    ...(typeof refusal === "string" ? { [REFUSAL_KEY]: refusal } : {}),
    ...(typeof reasoning === "string" ? { [CHAT_WIRE_KEY.reasoningContent]: reasoning } : {}),
    ...(Array.isArray(toolCalls) ? { tool_calls: toolCalls } : {}),
    ...(stream ? {} : { role: "assistant" }),
  };
}

// The usage details, the served model id and the system fingerprint have no map path: a reply that carries them
// carries them under the OpenAI spelling, so the rebuild keeps them from there and the cache, reasoning, cost, served-model
// and fingerprint readouts survive a map that renames one other path.
// Re-spell one raw event (a stream chunk or the whole body) onto the OpenAI shape the SDK's schema reads,
// through the user's dot paths. `delta` vs `message` follows the map in use.
function reshape(raw: unknown, map: FullResponseMap, stream: boolean): Record<string, unknown> {
  const finishReason = readPath(raw, map.finishReasonPath);
  const carried = isPlainObject(raw) ? raw : {};
  return {
    ...(typeof carried["id"] === "string" ? { id: carried["id"] } : {}),
    ...(typeof carried["model"] === "string" ? { model: carried["model"] } : {}),
    ...(typeof carried[SYSTEM_FINGERPRINT_WIRE_KEY] === "string" ? { [SYSTEM_FINGERPRINT_WIRE_KEY]: carried[SYSTEM_FINGERPRINT_WIRE_KEY] } : {}),
    choices: [{ [stream ? "delta" : "message"]: reshapedSlot(raw, map, stream), finish_reason: typeof finishReason === "string" ? finishReason : null }],
    ...reshapedUsage(raw, map),
    ...reshapedError(raw, map),
  };
}

// `features.reasoningKeys`: the first present key in the delta or message becomes `reasoning_content`, the one key the
// SDK's chunk schema reads first (it also reads `reasoning`). A server that spells it any other way is why the key list
// is configurable: a fixed read would silently drop every reasoning token.
function normalizeReasoningKeys(raw: unknown, keys: readonly string[], stream: boolean): unknown {
  if (!(isPlainObject(raw) && Array.isArray(raw["choices"]))) {
    return raw;
  }
  const slotKey = stream ? "delta" : "message";
  const choices = raw["choices"].map((choice: unknown) => {
    if (!(isPlainObject(choice) && isPlainObject(choice[slotKey]))) {
      return choice;
    }
    const slot = choice[slotKey];
    const found = keys.find((key) => typeof slot[key] === "string" && slot[key] !== "");
    return found === undefined || found === CHAT_WIRE_KEY.reasoningContent
      ? choice
      : { ...choice, [slotKey]: { ...slot, [CHAT_WIRE_KEY.reasoningContent]: slot[found] } };
  });
  return { ...raw, choices };
}

function reshapeEvent(raw: unknown, args: ReshapeArgs, stream: boolean): unknown {
  const mapped = args.responseMap === undefined ? raw : reshape(raw, withResponseMap(stream ? STREAM_DEFAULT_MAP : BODY_DEFAULT_MAP, args.responseMap), stream);
  return args.reasoningKeys === undefined ? mapped : normalizeReasoningKeys(mapped, args.reasoningKeys, stream);
}

function reshapedStream(body: ReadableStream<Uint8Array>, args: ReshapeArgs): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const source = parseOpenAiSse(body);
  return new ReadableStream<Uint8Array>({
    async pull(controller): Promise<void> {
      const next = await source.next();
      if (next.done === true) {
        controller.enqueue(encoder.encode(SSE_DONE_LINE));
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(encodeSseData(reshapeEvent(next.value, args, true))));
    },
    async cancel(): Promise<void> {
      await source.return(undefined);
    },
  });
}

function notJsonError(label: string, cause: unknown): ProviderError {
  return new ProviderError({ kind: "server", retryable: true, message: `${label}: the endpoint declared a JSON body that did not parse`, cause });
}

function parseDeclaredJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw notJsonError(label, cause);
  }
}

async function reshapedResponse(res: Response, args: ReshapeArgs): Promise<Response> {
  const contentType = (res.headers.get(CONTENT_TYPE) ?? "").toLowerCase();
  if (contentType.includes(EVENT_STREAM) && res.body !== null) {
    return new Response(reshapedStream(res.body, args), { status: res.status, statusText: res.statusText, headers: res.headers });
  }
  if (contentType.includes(JSON_CONTENT_TYPE)) {
    // A declared-JSON 2xx that does not parse is a `server` error, never an empty success.
    const text = await readSuccessBody(res, args.label);
    const parsed = parseDeclaredJson(text, args.label);
    return new Response(JSON.stringify(reshapeEvent(parsed, args, false)), { status: res.status, statusText: res.statusText, headers: res.headers });
  }
  return res;
}

/** The reply translation a row's response map and reasoning spellings ask for, or `undefined` when the row states
 *  neither, so its reply passes through by reference. */
export function responseMapTranslation(args: ReshapeArgs): ((res: Response) => Promise<Response>) | undefined {
  if (args.responseMap === undefined && (args.reasoningKeys === undefined || args.reasoningKeys.length === 0)) {
    return;
  }
  return (res) => (res.ok ? reshapedResponse(res, args) : Promise.resolve(res));
}
