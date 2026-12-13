// The joint image+text embed task on the openai-compat wire: one plain `POST /v1/embeddings` per input, in the body of
// the route the server states (`features.imageEmbedApi`):
//   • `vllm-messages`: the chat-style `messages` body (vLLM's documented multimodal embedding request: images cannot
//     ride the raw `input` path; `add_generation_prompt: true` reproduces the official similarity matrix).
//   • `embedding-items`: the OpenAI `input` array with one item, in the item form the model's capability states
//     (`imageItem`); a model that states none is refused before any dial, never sent a guessed form. No instruction
//     rides this route: NanoGPT's Nemotron refuses retrieval prefixes. A model that takes `input_type` is sent its
//     word for the item's side (`inputTypes`), and its image word for an item that carries an image.
// Served only when the resolved embedding capability declares `input ∋ image` (`connectionTasks` + `requirementMet`
// decide at resolve, re-asserted here). Same space, same width as the text task (one unified multimodal space): the
// connection's stated `dims`. The user's own body and the row's include/exclude pair ride every POST (D311).

import type { EmbeddingCapability, EmbeddingImageItem, ImageEmbedApi, Task } from "@orb/contracts/inference";
import { canEmbedImages } from "@orb/contracts/inference";
import type { ImageEmbedResult, SoleImageEmbedResult } from "@orb/contracts/providers";
import type { ImageEmbedInput, ImageEmbedPair } from "@orb/contracts/role-clients";
import type { Clock } from "@orb/kit/time";
import { z } from "zod";
import {
  EMBED_CLAMPED_EVENT,
  fetchJson,
  forEachConcurrent,
  logTaskWarnings,
  openAiPath,
  providerErrorOf,
  providerLogger,
  requestDeadline,
  resolvedScrubSet,
  responseCacheOf,
  scrubbedText,
  speaksResponseReplay,
} from "#backends/http";
import { replyPriceOf, reportedCostOf } from "#backends/language-model";
import {
  clampEmbedInput,
  DEFAULT_INPUT_TYPES,
  DOC_INSTRUCTION,
  decodeEmbeddingVector,
  embeddingCostOf,
  embeddingCountRefusal,
  embeddingReplyShape,
  fitToDim,
  INPUT_TYPE_KEY,
  QUERY_INSTRUCTION,
  soleOf,
} from "#backends/wire";
import type { BackendEmbeddingAccounting, ImageEmbedRequest, ScrubbedText, SoleImageEmbedRequest } from "#contract";
import { embedRequestTimeoutMs, ownText, ProviderError } from "#contract";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import type { ChatContentPart } from "#src/contract/wire-vocabulary.ts";
import { CHAT_BODY_KEY, CHAT_PART_TYPE, imageUrlPart } from "#src/contract/wire-vocabulary.ts";
import { toImageUrl } from "#src/plan/media.ts";
import { NO_CHAT_BODY } from "#src/plan/turns.ts";
import type { ImageEmbedDeps, ModelCall } from "./contract.ts";
import { taskHeadersOf, taskPostFetch } from "./model.ts";

const EMBEDDINGS_PATH = "/embeddings";
// The `ModelCall.api` an image embed send names on its capture entry.
const IMAGE_EMBED_API = "imageEmbed" satisfies Task;

interface WireMessage {
  readonly role: "system" | "user";
  readonly content: ChatContentPart[];
}
const embeddingsResponseSchema = z.looseObject({
  data: z.array(z.looseObject({ index: z.number(), embedding: z.union([z.array(z.number()), z.string()]) })),
  ...embeddingReplyShape,
});
type EmbeddingsResponse = z.infer<typeof embeddingsResponseSchema>;

type Body = Readonly<Record<string, unknown>> | MessagesBody;

function toMessages(instruction: string, content: ChatContentPart[]): WireMessage[] {
  return [
    { role: "system", content: [{ type: CHAT_PART_TYPE.text, text: instruction }] },
    { role: "user", content },
  ];
}

async function pairParts(pair: ImageEmbedPair, normalize: NormalizeImageBytes): Promise<ChatContentPart[]> {
  const parts: ChatContentPart[] = [imageUrlPart(await toImageUrl(pair.image, normalize))];
  if (pair.text.trim().length > 0) {
    parts.push({ type: CHAT_PART_TYPE.text, text: pair.text });
  }
  return parts;
}

// Each input's content: a text side stays a string, an image side is its parts (`null` = a filtered/empty slot). A text
// is cut to the window, as the text embed cuts it.
async function toContents(
  input: ImageEmbedInput,
  normalize: NormalizeImageBytes,
  clamp: (text: string, index: number) => string,
): Promise<(string | ChatContentPart[] | null)[]> {
  switch (input.kind) {
    case "text": {
      const texts = Array.isArray(input.input) ? input.input : [input.input];
      return texts.map((text, index) => (text.trim().length > 0 ? clamp(text, index) : null));
    }
    case "image": {
      const images = Array.isArray(input.input) ? input.input : [input.input];
      return await Promise.all(images.map(async (image) => [imageUrlPart(await toImageUrl(image, normalize))]));
    }
    case "multimodal": {
      const pairs = Array.isArray(input.input) ? input.input : [input.input];
      return await Promise.all(pairs.map(async (pair, index) => await pairParts({ ...pair, text: clamp(pair.text, index) }, normalize)));
    }
    default:
      return input satisfies never;
  }
}

// The chat-shaped embed body, keyed by the chat body keys so a misspelled key fails `tsc`.
interface MessagesBody {
  readonly [CHAT_BODY_KEY.addGenerationPrompt]: true;
  readonly [CHAT_BODY_KEY.messages]: readonly WireMessage[];
}

function messagesBody(input: ImageEmbedInput, content: string | ChatContentPart[]): MessagesBody {
  const messages =
    typeof content === "string"
      ? toMessages(input.instruction ?? QUERY_INSTRUCTION, [{ type: CHAT_PART_TYPE.text, text: content }])
      : toMessages(DOC_INSTRUCTION, content);
  return { [CHAT_BODY_KEY.addGenerationPrompt]: true, [CHAT_BODY_KEY.messages]: messages };
}

function itemBody(embedding: EmbeddingCapability, imageItem: EmbeddingImageItem, content: string | ChatContentPart[]): Body {
  const item = typeof content === "string" || imageItem === "part-array" ? content : { content };
  if (embedding.takesInputType !== true) {
    return { input: [item] };
  }
  const words: NonNullable<EmbeddingCapability["inputTypes"]> = embedding.inputTypes ?? DEFAULT_INPUT_TYPES;
  return { input: [item], [INPUT_TYPE_KEY]: typeof content === "string" ? words.query : (words.image ?? words.document) };
}

interface PostArgs {
  readonly req: ImageEmbedRequest<"openai-compat">;
  // The call's `taskPostFetch`: the user's body and the capture ride every send.
  readonly fetch: typeof fetch;
  readonly now: Clock;
  readonly headers: Record<string, string>;
  readonly signal: AbortSignal;
  readonly label: ScrubbedText;
  // The route's body for one input, without the model and the width.
  readonly body: Body;
  // The width to ask for, only for a model that honours `dimensions` (`mrl`).
  readonly dimensions: number | undefined;
}

interface EmbeddedOne {
  readonly response: EmbeddingsResponse;
  readonly headers: Headers | undefined;
}

async function embedOne(args: PostArgs): Promise<EmbeddedOne> {
  const { req, label } = args;
  const { connection } = req;
  const post = (body: Record<string, unknown>): Promise<EmbeddedOne> =>
    fetchJson({
      fetch: args.fetch,
      now: args.now,
      url: openAiPath(connection.baseUrl, EMBEDDINGS_PATH),
      method: "POST",
      headers: args.headers,
      body,
      secrets: resolvedScrubSet(connection),
      label,
      wire: connection.wire,
      signal: args.signal,
    }).then((result) => ({ response: embeddingsResponseSchema.parse(result.json), headers: result.headers }));
  const base = { model: connection.model, ...args.body };
  return await post(args.dimensions === undefined ? base : { ...base, dimensions: args.dimensions });
}

function observeImageBatch(
  req: ImageEmbedRequest<"openai-compat">,
  slot: ReturnType<BackendEmbeddingAccounting["reserveBatch"]> | undefined,
  sent: EmbeddedOne,
  at: number,
): void {
  const { response } = sent;
  const served = response.model ?? null;
  const textOnly = req.input.kind === "text";
  const responseCache = speaksResponseReplay(req.connection)
    ? responseCacheOf(Object.fromEntries(sent.headers ?? []), resolvedScrubSet(req.connection))
    : undefined;
  slot?.record({
    inputCount: 1,
    inputModalities: textOnly ? ["text"] : ["image", "text"],
    servedModel: served === null ? null : scrubbedText(served, resolvedScrubSet(req.connection)),
    usage: { promptTokens: response.usage?.prompt_tokens ?? null, totalTokens: response.usage?.total_tokens ?? null },
    tokenDetails: null,
    cost: embeddingCostOf({
      promptTokens: response.usage?.prompt_tokens ?? null,
      requestUnits: 1,
      pricing: req.connection.features.pricing,
      measured: replyPriceOf(reportedCostOf(response.usage), responseCache),
      textOnly,
      at,
    }),
  });
}

// Builds one input's body on its route.
type BodyOf = (input: ImageEmbedInput, content: string | ChatContentPart[]) => Body;

// Each route's body builder, refusing before any dial what the route cannot be sent: the `embedding-items` route needs
// the model's image item form, and a model that states none is never sent a guessed one.
const IMAGE_EMBED_BODIES = {
  "embedding-items": (embedding, label) => {
    const { imageItem } = embedding;
    if (imageItem === undefined) {
      throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${label}: this model states no image item form for the embeddings route` });
    }
    return (_input, content): Body => itemBody(embedding, imageItem, content);
  },
  "vllm-messages": () => messagesBody,
} as const satisfies Readonly<Record<ImageEmbedApi, (embedding: EmbeddingCapability, label: ScrubbedText) => BodyOf>>;

interface ImageEmbedSetup {
  readonly label: ScrubbedText;
  readonly embedding: EmbeddingCapability;
  readonly bodyOf: BodyOf;
  readonly call: ModelCall;
  readonly post: typeof fetch;
  readonly headers: Record<string, string>;
  readonly scheduleTimeout: ImageEmbedDeps["scheduleTimeout"];
}

// What both paths share: the capability and route checks, then the call whose send carries the user's body and the capture.
function setupImageEmbed(req: ImageEmbedRequest<"openai-compat">, deps: ImageEmbedDeps): ImageEmbedSetup {
  const { connection } = req;
  const label = ownText`${connection.providerId} imageEmbed (${connection.model})`;
  if (connection.capability.kind !== "embedding" || !canEmbedImages(connection.capability.embedding)) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${label}: the connection's model does not embed images` });
  }
  // The body is the server's route (`features.imageEmbedApi`); a server that states none is never sent a guessed shape.
  const route = connection.features.imageEmbedApi;
  if (route === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${label}: this server states no image embedding route` });
  }
  const { embedding } = connection.capability;
  const bodyOf = IMAGE_EMBED_BODIES[route](embedding, label);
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
  return { label, embedding, bodyOf, call, post: taskPostFetch(call), headers: taskHeadersOf(call), scheduleTimeout: deps.scheduleTimeout };
}

// One POST for one input, read down to its one vector: the ledger slot is held across the send, and a reply that holds
// no item, or several, refuses by name.
async function sendBody(args: {
  readonly req: ImageEmbedRequest<"openai-compat">;
  readonly setup: ImageEmbedSetup;
  readonly body: Body;
  readonly now: Clock;
}): Promise<Float32Array<ArrayBuffer>> {
  const { req, setup, body } = args;
  const { dims: dim, mrl } = setup.embedding;
  // Reserved before the send: concurrent workers' answers land in provider order, but the ledger follows send order.
  const ledgerSlot = req.embeddingAccounting?.reserveBatch();
  const deadline = requestDeadline(req.signal, embedRequestTimeoutMs(req.connection.features), setup.scheduleTimeout);
  let response: EmbeddingsResponse;
  try {
    const sent = await embedOne({
      req,
      fetch: setup.post,
      now: args.now,
      headers: setup.headers,
      signal: deadline.signal,
      label: setup.label,
      body,
      dimensions: mrl ? dim : undefined,
    });
    response = sent.response;
    observeImageBatch(req, ledgerSlot, sent, args.now());
  } finally {
    ledgerSlot?.release();
    deadline.dispose();
  }
  return fitToDim(
    Array.from(decodeEmbeddingVector(soleOf(response.data, (got) => embeddingCountRefusal(setup.label, 1, got)).embedding, setup.label)),
    { dims: dim, mrl },
    setup.label,
  );
}

// A text side cut to the window, logged as the text embed logs its cut.
function clampOf(setup: ImageEmbedSetup, req: ImageEmbedRequest<"openai-compat">, deps: ImageEmbedDeps): (text: string, index: number) => string {
  const { connection } = req;
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  return (text, index) =>
    clampEmbedInput(text, setup.embedding, (clamp) => log.emit("warn", ownText`${EMBED_CLAMPED_EVENT}`, { model: connection.model, index, ...clamp }));
}

export async function runOpenAiCompatImageEmbed(req: ImageEmbedRequest<"openai-compat">, deps: ImageEmbedDeps): Promise<ImageEmbedResult> {
  const { connection } = req;
  const label = ownText`${connection.providerId} imageEmbed (${connection.model})`;
  try {
    const setup = setupImageEmbed(req, deps);
    const contents = await toContents(req.input, deps.normalize, clampOf(setup, req, deps));
    const bodies = contents.map((content): Body | null => (content === null ? null : setup.bodyOf(req.input, content)));
    const vectors: (Float32Array<ArrayBuffer> | null)[] = new Array<Float32Array<ArrayBuffer> | null>(bodies.length).fill(null);
    await forEachConcurrent(bodies.length, connection.features.concurrency.imageEmbed, async (i) => {
      const body = bodies[i];
      if (body !== null && body !== undefined) {
        vectors[i] = await sendBody({ req, setup, body, now: deps.now });
      }
    });
    logTaskWarnings(providerLogger(deps.log, connection.wire, connection.providerId), connection.model, setup.call.warnings);
    return { vectors, model: connection.model };
  } catch (err) {
    throw providerErrorOf(err, label, connection, deps.now);
  }
}

/** One text that is not blank, embedded alone into the image space: its one POST answers its one vector or refuses. */
export async function runOpenAiCompatImageEmbedSole(req: SoleImageEmbedRequest<"openai-compat">, deps: ImageEmbedDeps): Promise<SoleImageEmbedResult> {
  const { connection } = req;
  const label = ownText`${connection.providerId} imageEmbed (${connection.model})`;
  try {
    const setup = setupImageEmbed(req, deps);
    const vector = await sendBody({ req, setup, body: setup.bodyOf(req.input, clampOf(setup, req, deps)(req.input.input, 0)), now: deps.now });
    logTaskWarnings(providerLogger(deps.log, connection.wire, connection.providerId), connection.model, setup.call.warnings);
    return { vectors: [vector], model: connection.model };
  } catch (err) {
    throw providerErrorOf(err, label, connection, deps.now);
  }
}
