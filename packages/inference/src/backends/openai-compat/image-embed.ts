// The joint image+text embed task on the openai-compat wire: one plain `POST /v1/embeddings` per input, in the body of
// the route the server states (`features.imageEmbedApi`), else `embedding-items` for a model whose capability states its
// `imageItem` (a server feature would join every embedder's generation identity, Tier-3b-Providers.md §9):
//   • `vllm-messages`: the chat-style `messages` body (vLLM's documented multimodal embedding request: images cannot
//     ride the raw `input` path; `add_generation_prompt: true` reproduces the official similarity matrix).
//   • `embedding-items`: the OpenAI `input` array with one item, in the item form the model's capability states
//     (`imageItem`); a model that states none is refused before any dial, never sent a guessed form. No instruction
//     rides this route: NanoGPT's Nemotron refuses retrieval prefixes. A model that takes `input_type` is sent its
//     word for the item's side (`inputTypes`), and its image word for an item that carries an image.
// Served only when the resolved embedding capability declares `input ∋ image` (`connectionTasks` + `requirementMet`
// decide at resolve, re-asserted here). Same space, same width as the text task (one unified multimodal space): the
// connection's stated `dims`. The user's own body and the row's include/exclude pair ride every POST (D311).

import type { EmbeddingBatchSlot } from "@orb/contracts/embeddings";
import type { EmbeddingCapability, EmbeddingImageItem } from "@orb/contracts/inference";
import { canEmbedImages } from "@orb/contracts/inference";
import type { ImageEmbedResult } from "@orb/contracts/providers";
import type { ImageEmbedInput, ImageEmbedPair } from "@orb/contracts/role-clients";
import { z } from "zod";
import type { ImageEmbedRequest } from "#contract";
import { ProviderError } from "#contract";
import type { ImageEmbedDeps, ModelCall } from "#src/contract/openai-backend.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import { toImageUrl } from "#src/plan/media.ts";
import { NO_CHAT_BODY } from "#src/plan/turns.ts";
import { authHeaders, fetchJson, openAiPath } from "../http/fetch-json.ts";
import { logTaskWarnings, providerLogger } from "../http/provider-log.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { embeddingCostOf } from "../wire/embedding-cost.ts";
import { decodeEmbeddingVector } from "../wire/embedding-decode.ts";
import { DOC_INSTRUCTION, fitToDim, QUERY_INSTRUCTION } from "../wire/embedding-input.ts";
import { taskPostFetch } from "./model.ts";

const EMBEDDINGS_PATH = "/embeddings";
/** The {@link ModelCall.api} an image embed send names on its capture entry. */
const IMAGE_EMBED_API = "imageEmbed";

type ContentPart = { readonly type: "text"; readonly text: string } | { readonly type: "image_url"; readonly image_url: { readonly url: string } };
interface WireMessage {
  readonly role: "system" | "user";
  readonly content: ContentPart[];
}
const embeddingsResponseSchema = z.looseObject({
  data: z.array(z.looseObject({ index: z.number(), embedding: z.union([z.array(z.number()), z.string()]) })),
  model: z.string().min(1).nullish(),
  usage: z
    .object({ prompt_tokens: z.number().int().nonnegative().nullish(), total_tokens: z.number().int().nonnegative().nullish() })
    .strip()
    .nullish()
    .catch(null),
});
type EmbeddingsResponse = z.infer<typeof embeddingsResponseSchema>;

type Body = Readonly<Record<string, unknown>>;
const INPUT_TYPE_KEY = "input_type";
// The words of a model whose row states none.
const DEFAULT_INPUT_TYPES = { query: "query", document: "document" } satisfies NonNullable<EmbeddingCapability["inputTypes"]>;

function toMessages(instruction: string, content: ContentPart[]): WireMessage[] {
  return [
    { role: "system", content: [{ type: "text", text: instruction }] },
    { role: "user", content },
  ];
}

function imagePart(url: string): ContentPart {
  return { type: "image_url", image_url: { url } };
}

async function pairParts(pair: ImageEmbedPair, normalize: NormalizeImageBytes): Promise<ContentPart[]> {
  const parts: ContentPart[] = [imagePart(await toImageUrl(pair.image, normalize))];
  if (pair.text.trim().length > 0) {
    parts.push({ type: "text", text: pair.text });
  }
  return parts;
}

/** Each input's content: a text side stays a string, an image side is its parts (`null` = a filtered/empty slot). */
async function toContents(input: ImageEmbedInput, normalize: NormalizeImageBytes): Promise<(string | ContentPart[] | null)[]> {
  if (input.kind === "text") {
    const texts = Array.isArray(input.input) ? input.input : [input.input];
    return texts.map((text) => (text.trim().length > 0 ? text : null));
  }
  if (input.kind === "image") {
    const images = Array.isArray(input.input) ? input.input : [input.input];
    return await Promise.all(images.map(async (image) => [imagePart(await toImageUrl(image, normalize))]));
  }
  const pairs = Array.isArray(input.input) ? input.input : [input.input];
  return await Promise.all(pairs.map(async (pair) => await pairParts(pair, normalize)));
}

function messagesBody(input: ImageEmbedInput, content: string | ContentPart[]): Body {
  const messages =
    typeof content === "string" ? toMessages(input.instruction ?? QUERY_INSTRUCTION, [{ type: "text", text: content }]) : toMessages(DOC_INSTRUCTION, content);
  return { add_generation_prompt: true, messages };
}

function itemBody(embedding: EmbeddingCapability, imageItem: EmbeddingImageItem, content: string | ContentPart[]): Body {
  const item = typeof content === "string" || imageItem === "part-array" ? content : { content };
  if (embedding.takesInputType !== true) {
    return { input: [item] };
  }
  const words: NonNullable<EmbeddingCapability["inputTypes"]> = embedding.inputTypes ?? DEFAULT_INPUT_TYPES;
  return { input: [item], [INPUT_TYPE_KEY]: typeof content === "string" ? words.query : (words.image ?? words.document) };
}

interface PostArgs {
  readonly req: ImageEmbedRequest;
  /** The call's {@link taskPostFetch}: the user's body and the capture ride every send. */
  readonly fetch: typeof fetch;
  readonly label: string;
  /** The route's body for one input, without the model and the width. */
  readonly body: Body;
  /** The width to ask for, only for a model that honours `dimensions` (`mrl`). */
  readonly dimensions: number | undefined;
}

async function embedOne(args: PostArgs): Promise<EmbeddingsResponse> {
  const { req, label } = args;
  const { connection } = req;
  const post = (body: Record<string, unknown>): Promise<EmbeddingsResponse> =>
    fetchJson({
      fetch: args.fetch,
      url: openAiPath(connection.baseUrl ?? "", EMBEDDINGS_PATH),
      method: "POST",
      headers: authHeaders(connection.credential.secret, connection.transport?.headers),
      body,
      secrets: resolvedScrubSet(connection),
      label,
      wire: "openai-compat",
      signal: req.signal,
    }).then((result) => embeddingsResponseSchema.parse(result.json));
  const base = { model: connection.model, ...args.body };
  return await post(args.dimensions === undefined ? base : { ...base, dimensions: args.dimensions });
}

function observeImageBatch(req: ImageEmbedRequest, slot: EmbeddingBatchSlot | undefined, response: EmbeddingsResponse, at: number): void {
  const textOnly = req.input.kind === "text";
  slot?.record({
    inputCount: 1,
    inputModalities: textOnly ? ["text"] : ["image", "text"],
    servedModel: response.model ?? null,
    usage: { promptTokens: response.usage?.prompt_tokens ?? null, totalTokens: response.usage?.total_tokens ?? null },
    tokenDetails: null,
    cost: embeddingCostOf({
      promptTokens: response.usage?.prompt_tokens ?? null,
      requestUnits: 1,
      pricing: req.connection.features.pricing,
      measured: null,
      textOnly,
      at,
    }),
  });
}

export async function runOpenAiCompatImageEmbed(req: ImageEmbedRequest, deps: ImageEmbedDeps): Promise<ImageEmbedResult> {
  const { connection } = req;
  const label = `${connection.providerId} imageEmbed (${connection.model})`;
  if (connection.capability.kind !== "embedding" || !canEmbedImages(connection.capability.embedding)) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: the connection's model does not embed images` });
  }
  if (connection.baseUrl === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: the connection carries no base URL` });
  }
  const { embedding } = connection.capability;
  const { imageItem } = embedding;
  // The body is the server's stated route, else the items route of a model that states its item form; nothing else is
  // ever sent a guessed shape.
  const route = connection.features.imageEmbedApi ?? (imageItem === undefined ? undefined : "embedding-items");
  if (route === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: this server states no image embedding route` });
  }
  if (route === "embedding-items" && imageItem === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: this model states no image item form for the embeddings route` });
  }
  const { dims: dim, mrl } = embedding;
  const contents = await toContents(req.input, deps.normalize);
  const bodies = contents.map((content): Body | null => {
    if (content === null) {
      return null;
    }
    return route === "vllm-messages" || imageItem === undefined ? messagesBody(req.input, content) : itemBody(embedding, imageItem, content);
  });
  const call: ModelCall = {
    connection,
    deps: deps.transport,
    label,
    api: IMAGE_EMBED_API,
    plan: null,
    chatBody: NO_CHAT_BODY,
    foldSameRole: false,
    replyImages: false,
    warnings: [],
  };
  const post = taskPostFetch(call);
  const vectors: (Float32Array<ArrayBuffer> | null)[] = new Array<Float32Array<ArrayBuffer> | null>(bodies.length).fill(null);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < bodies.length) {
      const i = next;
      next += 1;
      const body = bodies[i];
      if (body === undefined) {
        break;
      }
      if (body === null) {
        continue;
      }
      // Reserved before the send: concurrent workers' answers land in provider order, but the ledger follows send order.
      const ledgerSlot = req.embeddingAccounting?.reserveBatch();
      let response: EmbeddingsResponse;
      try {
        response = await embedOne({ req, fetch: post, label, body, dimensions: mrl ? dim : undefined });
        observeImageBatch(req, ledgerSlot, response, deps.now());
      } finally {
        ledgerSlot?.release();
      }
      const item = response.data[0];
      if (item !== undefined) {
        vectors[i] = fitToDim(Array.from(decodeEmbeddingVector(item.embedding, label)), { dims: dim, mrl }, label);
      }
    }
  };
  const workerCount = Math.min(connection.features.concurrency?.imageEmbed ?? 1, bodies.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  logTaskWarnings(providerLogger(deps.log, connection.wire, connection.providerId), connection.model, call.warnings);
  return { vectors, model: connection.model };
}
