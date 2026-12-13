// Only raw vendor HTTP bytes vary. Resolution, structured validation, vector decoding and accounting stay real.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import type { TokenLogprob } from "@orb/contracts/chat";
import { modelIdSchema } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { z } from "zod";
import { REFINERY_RESPONSE_FORMATS } from "../../../packages/server/src/domain/refinery/substrate/stage-resolution.ts";
import type { AnthropicStreamEvent } from "./anthropic-stream.ts";
import { anthropicSse } from "./anthropic-stream.ts";
import { servePhysicalPeer } from "./physical-peer.ts";
import type { TerminalFrameOptions } from "./provider-stream.ts";
import { terminalSseLine } from "./provider-stream.ts";

export const CORPUS_PROVIDER_ENDPOINT = "http://127.0.0.1:8704/v1";
// The path every route below is spelled under; a hosted base answers as this one.
const LOCAL_BASE = "/v1";
export const CORPUS_EMBED_MODEL = modelIdSchema.parse("corpus-embed-v2");
export const CORPUS_TEXT_MODEL = modelIdSchema.parse("corpus-text-v1");
const EMBEDDING_DIGEST = "sha512";
const BYTE_MIDPOINT = 0xff / 2;
export const CORPUS_EMBEDDING_VECTOR: readonly number[] = Object.freeze(
  Array.from({ length: createHash(EMBEDDING_DIGEST).digest().length }, (_, index) => Number(index === 0)),
);

/** Decode the fixture with its published vocabulary; only tokenizing corpus requests need the model library. */
export async function loadCorpusPassageEncoder(fixture: URL): Promise<(text: string) => readonly number[]> {
  const { PreTrainedTokenizer } = await import("@huggingface/transformers");
  const artifact = gunzipSync(await readFile(fixture));
  const { tokenizer, config } = z
    .object({ tokenizer: z.record(z.string(), z.unknown()), config: z.record(z.string(), z.unknown()) })
    .parse(JSON.parse(artifact.toString("utf8")));
  const reference = new PreTrainedTokenizer(tokenizer, config);
  return (text): readonly number[] => reference.encode(text, { ["add_special_tokens"]: false });
}

/** Stable synthetic geometry retains controlled case/whitespace neighbors without collapsing unrelated inputs. */
export function corpusEmbeddingForText(text: string): readonly number[] {
  const normalized = text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
  return Array.from(createHash(EMBEDDING_DIGEST).update(normalized).digest(), (byte) => (byte - BYTE_MIDPOINT) / BYTE_MIDPOINT);
}
const CORPUS_REFINERY_SCHEMA_NAME = "corpus_refinery_score";
export const CORPUS_REFINERY_SCHEMA_REVISION = "corpus_refinery_score_revision";

const CUSTOM_SCORE_REPLY = JSON.stringify({ overallScore: 8, notes: "The keeper preserves the ledger's character." });

/** The refinery stage replies the scripted edge answers, keyed by the wire schema name the stage requests. */
const REFINERY_SCORE_REPLY = REFINERY_RESPONSE_FORMATS.score.name;
const REFINERY_REWRITE_REPLY = REFINERY_RESPONSE_FORMATS.rewrite.name;
const REFINERY_ANALYZE_REPLY = REFINERY_RESPONSE_FORMATS.analyze.name;
export const CORPUS_REFINERY_REPLY_NAMES = [REFINERY_SCORE_REPLY, REFINERY_REWRITE_REPLY, REFINERY_ANALYZE_REPLY] as const;

export const CORPUS_STRUCTURED_REPLIES: ReadonlyMap<string, string> = new Map([
  [
    "comparison_narrative",
    JSON.stringify({ summary: "Both keepers preserve the ledger.", overlap: "Their careful curiosity.", distinction: "One guards the orbital witnesses." }),
  ],
  ["card_answer", JSON.stringify({ answer: "The keeper remembers the orbital ledger.", grounded: true })],
  [
    REFINERY_SCORE_REPLY,
    JSON.stringify({
      fieldScores: [{ field: "description", score: 8, strengths: "A clear keeper.", weaknesses: "The task is broad.", suggestions: "Name the ledger." }],
      overallScore: 8,
      priorityImprovements: ["Make the ledger explicit."],
      summary: "The keeper has a coherent task.",
      inventedDirective: "This unrecognized model field must be itemized and stripped.",
    }),
  ],
  [REFINERY_REWRITE_REPLY, JSON.stringify({ fields: [{ field: "description", text: "A curious keeper preserves the orbital ledger and its witnesses." }] })],
  [
    REFINERY_ANALYZE_REPLY,
    JSON.stringify({
      preserved: ["The keeper's curiosity."],
      lost: [],
      gained: ["A concrete ledger."],
      soulScore: 9,
      soulAssessment: "The keeper remains the same character.",
      verdict: "ACCEPT",
      issues: [],
      recommendations: ["Keep the explicit ledger."],
    }),
  ],
  [CORPUS_REFINERY_SCHEMA_NAME, CUSTOM_SCORE_REPLY],
  [CORPUS_REFINERY_SCHEMA_REVISION, CUSTOM_SCORE_REPLY],
  ["refinery_schema_preview", CUSTOM_SCORE_REPLY],
  [
    "refinery_schema_design",
    JSON.stringify({
      name: CORPUS_REFINERY_SCHEMA_NAME,
      description: "Explain how well the card preserves the keeper.",
      fields: [{ path: "notes", type: "string", description: "Explain the score.", required: true, maxLength: 400 }],
    }),
  ],
  [
    "refinery_schema_plan",
    JSON.stringify({
      name: CORPUS_REFINERY_SCHEMA_NAME,
      description: "Explain the keeper's score.",
      fields: [{ path: "notes", intent: "Explain the score." }],
    }),
  ],
  ["refinery_schema_field", JSON.stringify({ field: { path: "notes", type: "string", description: "Explain the score.", required: true, maxLength: 400 } })],
  ["refinery_schema_hints", JSON.stringify({ hints: [{ path: "notes", role: "prose", label: "Keeper notes" }] })],
  [
    "run_analysis",
    JSON.stringify({
      arcStatus: "active",
      updatedArc: "Preserve the orbital ledger.",
      successorArc: null,
      twistOps: [{ op: "add", twist: "A courier brings the missing loom tool." }],
      guidance: "Keep the ledger's witnesses and completed scenes consistent.",
    }),
  ],
  [
    "character_distillation",
    JSON.stringify({
      genre: "science-fiction",
      subGenres: ["space-opera"],
      tone: "whimsical",
      setting: "An orbital loom",
      tags: ["loom", "traveller", "orbit"],
      elevatorPitch: "A traveller repairs the orbital loom.",
      overview: "The traveller keeps habitats bound together by the loom.",
    }),
  ],
  [
    "image_breakdown",
    JSON.stringify({
      caption: "An illustrated traveller stands beside an orbital loom.",
      artStyle: "illustration",
      palette: "cool",
      mood: "serene",
      rating: "safe",
      shotType: "portrait",
      cameraAngle: "eye-level",
      gender: "none",
      coverage: "fully-covered",
      bodyType: "not-applicable",
      outfitType: "other",
      tags: ["traveller", "loom", "orbit"],
    }),
  ],
]);

interface CorpusProviderScript {
  /** The endpoint the corpus answers; routes are read under its path, so a hosted service's base such as OpenRouter's
   *  `/api/v1` answers as the local `/v1` does. */
  readonly baseUrl?: string;
  readonly modelIds: readonly ModelId[];
  readonly embedding: readonly number[] | ((input: string) => readonly number[]);
  readonly chatText: string | ((requestBody: string) => string);
  /** Stream the scripted chat text as these separate deltas; their concatenation is `chatText`. */
  readonly chatChunks?: readonly string[];
  readonly structuredReplies: ReadonlyMap<string, string>;
  readonly images: Uint8Array[];
  readonly usage?: TerminalFrameOptions["usage"];
  /** The call a tool-offering request gets, or the call picked from the tool names the request offers. */
  readonly toolCall?: CorpusToolCall | ((offered: readonly string[]) => CorpusToolCall);
  readonly completion?: (requestBody: string) => CorpusProviderCompletion | undefined;
  /** The Messages responder sees the physical body and headers after the real converter. */
  readonly anthropicMessages?: (body: string, headers: Headers) => readonly AnthropicStreamEvent[];
}

/** One scripted tool call: the wire name and its raw arguments. */
export interface CorpusToolCall {
  readonly name: string;
  readonly argumentsJson: string;
}

/** Physical completion bytes for a request-specific script, before native provider parsing. */
export interface CorpusProviderCompletion {
  readonly text: string;
  readonly toolCalls: readonly CorpusToolCall[];
  readonly usage?: TerminalFrameOptions["usage"];
  /** The terminal frame's reason. Defaults to what the reply carries — `tool_calls` when it calls, `stop` otherwise.
   *  A case pins `length` to script a step whose output cap ran out mid-turn. */
  readonly finishReason?: string;
  /** An HTTP status the provider answers with instead of a reply, as a provider that refuses the request does. */
  readonly refusal?: number;
  /** The refusal body's `error.message`: the vendor's own words, for a case that classifies them. */
  readonly refusalMessage?: string;
  /** The reply's tokens with their scores, streamed one chunk per token to a request that asked for `logprobs`; a request
   *  that did not ask gets the plain `text`. Their concatenation is `text`. */
  readonly scoredTokens?: readonly TokenLogprob[];
}

const requestSchema = z.object({
  model: z.string(),
  input: z.union([z.string(), z.array(z.string())]).optional(),
  stream: z.boolean().optional(),
  n: z.int().positive().optional(),
  logprobs: z.boolean().optional(),
  tools: z.array(z.object({ type: z.literal("function"), function: z.object({ name: z.string() }) })).optional(),
  ["response_format"]: z.object({ ["json_schema"]: z.object({ name: z.string() }).optional() }).optional(),
});

const messagesRequestSchema = requestSchema.pick({ model: true });

type ProviderRequest = z.infer<typeof requestSchema>;

/** The tool names a physical completion request offers, in its order. */
export function offeredToolNames(requestBody: string): readonly string[] {
  return (requestSchema.parse(JSON.parse(requestBody)).tools ?? []).map((offered) => offered.function.name);
}
interface CorpusProviderExecution {
  readonly execute: typeof fetch;
  readonly requests: string[];
}

// `dimensions` rides only for a model that honours it (`mrl`), so a fixed-width encoder's request names none.
const imageEmbeddingRequestSchema = z.object({
  ["add_generation_prompt"]: z.literal(true),
  dimensions: z.int().positive().optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user"]),
        content: z
          .array(
            z.discriminatedUnion("type", [
              z.object({ type: z.literal("text"), text: z.string() }),
              z.object({ type: z.literal("image_url"), ["image_url"]: z.object({ url: z.url() }) }),
            ]),
          )
          .nonempty(),
      }),
    )
    .nonempty(),
});

function embeddingReply(script: CorpusProviderScript, fields: ProviderRequest, requestBody: string): Response {
  const { inputs, dimensions } = embeddingInputs(fields, requestBody);
  const data = inputs.map((input, index) => {
    const embedding = typeof script.embedding === "function" ? script.embedding(input) : script.embedding;
    if (dimensions !== undefined && embedding.length !== dimensions) {
      throw new Error("corpus image embedding request width does not match its scripted model");
    }
    return { object: "embedding", index, embedding };
  });
  return Response.json({ object: "list", model: fields.model, data });
}

function embeddingInputs(fields: ProviderRequest, requestBody: string): { readonly inputs: readonly string[]; readonly dimensions: number | undefined } {
  if (fields.input === undefined) {
    const conversation = imageEmbeddingRequestSchema.parse(JSON.parse(requestBody));
    return { inputs: [JSON.stringify(conversation.messages)], dimensions: conversation.dimensions };
  }
  return { inputs: typeof fields.input === "string" ? [fields.input] : fields.input, dimensions: undefined };
}

function imageReply(script: CorpusProviderScript, fields: ProviderRequest): Response {
  if (fields.n === undefined || script.images.length < fields.n) {
    throw new Error("corpus image request exceeds its supplied physical image bytes");
  }
  const data = script.images
    .splice(0, fields.n)
    .map((bytes) => `{"b64_json":${JSON.stringify(Buffer.from(bytes).toString("base64"))}}`)
    .join(",");
  return new Response(`{"created":0,"data":[${data}]}`, { headers: { "content-type": "application/json" } });
}

function completionText(script: CorpusProviderScript, fields: ProviderRequest, requestBody: string): string {
  const name = fields.response_format?.json_schema?.name;
  if (name === undefined) {
    return typeof script.chatText === "string" ? script.chatText : script.chatText(requestBody);
  }
  const text = script.structuredReplies.get(name);
  if (text === undefined) {
    throw new Error(`unscripted corpus structured response: ${name}`);
  }
  return text;
}

function completionCalls(
  script: CorpusProviderScript,
  fields: ProviderRequest,
  completion: CorpusProviderCompletion | undefined,
): CorpusProviderCompletion["toolCalls"] {
  const offered = (fields.tools ?? []).map((tool) => tool.function.name);
  const scripted = typeof script.toolCall === "function" ? script.toolCall(offered) : script.toolCall;
  const calls = completion?.toolCalls ?? (offered.length === 0 || scripted === undefined ? [] : [scripted]);
  for (const call of calls) {
    if (!offered.includes(call.name)) {
      throw new Error(`corpus provider was not offered its scripted tool: ${call.name}; offered ${offered.join(", ")}`);
    }
  }
  return calls;
}

/** The provider's own refusal: a status and, when the case scripts one, the vendor's words in `error.message`. */
function refusalResponse(status: number, message: string | undefined): Response {
  return new Response(JSON.stringify({ error: { message: message ?? "the corpus provider refused this request" } }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** The text chunks a plain reply streams piece by piece: only when the case scripted them and the request asked for
 *  neither a completion nor a structured answer. */
function scriptedChunksOf(
  script: CorpusProviderScript,
  completion: CorpusProviderCompletion | undefined,
  fields: ProviderRequest,
): readonly string[] | undefined {
  return completion === undefined && fields.response_format?.json_schema === undefined ? script.chatChunks : undefined;
}

/** One streamed choice per scored token: its text as the delta, its score and alternatives as the wire's `logprobs`. */
function scoredChoices(text: string, scored: readonly TokenLogprob[]): string[] {
  if (scored.map(({ token }) => token).join("") !== text) {
    throw new Error("corpus scored tokens do not concatenate to the scripted completion text");
  }
  return scored.map(
    ({ token, logprob, top }) =>
      `{"delta":{"content":${JSON.stringify(token)}},"logprobs":{"content":[{"token":${JSON.stringify(token)},"logprob":${logprob},"top_logprobs":${JSON.stringify(top)}}]}}`,
  );
}

/** The streamed choices of a reply: its tool calls beside the text, one per scored token (`scored` is set only for a request that
 *  asked for `logprobs`), else its text pieces. */
function streamedChoices(
  text: string,
  calls: CorpusProviderCompletion["toolCalls"],
  scored: readonly TokenLogprob[] | undefined,
  chunks: readonly string[] | undefined,
): string[] {
  if (calls.length > 0) {
    const tools = calls.map((call, index) => ({
      index,
      id: `corpus-tool-call-${index}`,
      type: "function",
      function: { name: call.name, arguments: call.argumentsJson },
    }));
    return [`{"delta":{"content":${JSON.stringify(text)},"tool_calls":${JSON.stringify(tools)}}}`];
  }
  if (scored !== undefined) {
    return scoredChoices(text, scored);
  }
  return (chunks ?? [text]).map((chunk) => `{"delta":{"content":${JSON.stringify(chunk)}}}`);
}

function chatReply(script: CorpusProviderScript, fields: ProviderRequest, requestBody: string): Response {
  const completion = script.completion?.(requestBody);
  if (completion?.refusal !== undefined) {
    return refusalResponse(completion.refusal, completion.refusalMessage);
  }
  const text = completion?.text ?? completionText(script, fields, requestBody);
  const calls = completionCalls(script, fields, completion);
  if (fields.stream === true) {
    const usage = completion?.usage ?? script.usage;
    // The terminal frame's reason: the script's own, or the shape the reply took.
    const finishReason = completion?.finishReason ?? (calls.length === 0 ? "stop" : "tool_calls");
    const scriptedChunks = scriptedChunksOf(script, completion, fields);
    const choices = streamedChoices(text, calls, fields.logprobs === true ? completion?.scoredTokens : undefined, scriptedChunks);
    const frames = choices.map((choice) => `data: {"choices":[${choice}]}\n\n`).join("");
    const terminal = `${terminalSseLine({ finishReason, ...(usage === undefined ? {} : { usage }) })}\n\n`;
    return new Response(`${frames}${terminal}data: [DONE]\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });
  }
  if (calls.length > 0) {
    throw new Error("corpus tool execution requires the actual streaming chat request");
  }
  return new Response(
    `{"id":"corpus-completion","object":"chat.completion","created":0,"model":${JSON.stringify(fields.model)},"choices":[{"index":0,"message":{"role":"assistant","content":${JSON.stringify(text)}},"finish_reason":"stop"}]}`,
    {
      headers: { "content-type": "application/json" },
    },
  );
}

function postReply(script: CorpusProviderScript, path: string, fields: ProviderRequest, requestBody: string): Response {
  switch (path) {
    case "/v1/embeddings":
      return embeddingReply(script, fields, requestBody);
    case "/v1/images/generations":
      return imageReply(script, fields);
    case "/v1/chat/completions":
      return chatReply(script, fields, requestBody);
    default:
      throw new Error(`unscripted corpus provider execution: POST ${path}`);
  }
}

// A request's route under the endpoint's own path, spelled under the local base. An origin-only endpoint, such as
// Anthropic's, has its client spell the versioned path itself, so the request path already is the route.
function localRoute(endpoint: URL, url: URL): string {
  if (url.origin !== endpoint.origin) {
    throw new Error(`unscripted corpus provider origin: ${url.origin}`);
  }
  const base = endpoint.pathname.replace(/\/$/u, "");
  if (base === "") {
    return url.pathname;
  }
  if (!url.pathname.startsWith(`${base}/`)) {
    throw new Error(`unscripted corpus provider path: ${url.pathname}`);
  }
  return `${LOCAL_BASE}${url.pathname.slice(base.length)}`;
}

/** Shared physical input for corpus producers, never a role-client, Resolved or persistence substitute. */
export function createCorpusProviderExecution(script: CorpusProviderScript): CorpusProviderExecution {
  const endpoint = new URL(script.baseUrl ?? CORPUS_PROVIDER_ENDPOINT);
  const requests: string[] = [];
  const execute: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    requests.push(`${request.method} ${url.pathname}`);
    const path = localRoute(endpoint, url);
    if (request.method === "GET" && path === "/v1/models") {
      const data = script.modelIds.map((id) => `{"id":${JSON.stringify(id)},"object":"model","created":0,"owned_by":"corpus"}`).join(",");
      return new Response(`{"data":[${data}]}`, { headers: { "content-type": "application/json" } });
    }
    if (request.method !== "POST") {
      throw new Error(`unscripted corpus provider execution: ${request.method} ${path}`);
    }
    const body = await request.text();
    const decoded: unknown = JSON.parse(body);
    const messages = path === "/v1/messages" ? script.anthropicMessages : undefined;
    const fields = messages === undefined ? requestSchema.parse(decoded) : messagesRequestSchema.parse(decoded);
    if (!script.modelIds.includes(fields.model)) {
      throw new Error(`unscripted corpus provider model: ${fields.model}`);
    }
    return messages === undefined ? postReply(script, path, fields, body) : anthropicSse(messages(body, request.headers));
  };
  return { execute, requests };
}

export const CORPUS_PROVIDER_BODY_LIMIT_BYTES = 4 * 1024 * 1024;

export interface CorpusProviderServer extends AsyncDisposable {
  readonly baseUrl: string;
  readonly requests: readonly string[];
}

/** The request body's chunks, or null once it passes the limit. */
async function readBoundedBody(body: ReadableStream<unknown> | null): Promise<readonly Uint8Array[] | null> {
  const chunks: Uint8Array[] = [];
  if (body === null) {
    return chunks;
  }
  let length = 0;
  const reader = body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    if (!(part.value instanceof Uint8Array)) {
      throw new Error("Corpus provider request body yielded a non-byte chunk");
    }
    length += part.value.byteLength;
    if (length > CORPUS_PROVIDER_BODY_LIMIT_BYTES) {
      return null;
    }
    chunks.push(part.value);
  }
  return chunks;
}

/** Bind only a dynamically allocated loopback socket; errors never echo request bodies or credentials. */
export async function createCorpusProviderServer(createExecution: (baseUrl: string) => Promise<CorpusProviderExecution>): Promise<CorpusProviderServer> {
  let execution: CorpusProviderExecution | undefined;
  await using construction = new AsyncDisposableStack();
  // biome-ignore lint/nursery/useDisposables: construction owns this peer and construction.move transfers it to the returned server; local using would close it before return.
  const peer = await servePhysicalPeer(async (request): Promise<Response> => {
    try {
      if (execution === undefined) {
        return new Response("Corpus provider is starting", { status: 503 });
      }
      const chunks = await readBoundedBody(request.body);
      if (chunks === null) {
        return new Response("Corpus provider request is too large", { status: 413 });
      }
      return await execution.execute(request.url, {
        method: request.method,
        signal: request.signal,
        ...(chunks.length === 0 ? {} : { body: Buffer.concat(chunks) }),
      });
    } catch {
      // Invalid or unscripted physical input is a failed request, never a server crash or a private diagnostic.
      return new Response("Corpus provider rejected an unscripted request", { status: 400 });
    }
  });
  construction.use(peer);
  const baseUrl = `${peer.origin}/v1`;
  execution = await createExecution(baseUrl);
  const lifetime = construction.move();
  return { baseUrl, requests: execution.requests, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}
