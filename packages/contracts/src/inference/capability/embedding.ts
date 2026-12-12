// The EMBEDDING capability — the admission facts for a vector model. `dtype` folds into the space tag
// `model[@dtype]` (two providers serving the same weights at the same dtype ARE one space, so there is
// deliberately no provider id here). `dims` IS the owner's space width; it rides the generation identity, not
// the tag. Which leaves define the vector space is declared here, per leaf, in `EMBED_LEAF_DEFINES_SPACE`; the server's
// `packages/server/src/primitives/embedding-generation/index.ts` hashes what it selects. A vector is never padded. An MRL model is asked for exactly `dims` and only its longer vector is
// cut to that width; any other width mismatch is refused, which is how a declared shorter width is honoured.

// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import type { ModelId } from "@orb/kit/ids";
import { z } from "zod";
import type { EndpointFeatures } from "../features.ts";
import { modalitySchema } from "../modalities.ts";
import { BUILT_IN_EMBED_DIMS } from "../tasks.ts";

const NATIVE_TEXT_WINDOW_TOKENS = 512;
const localTextEncodingSchema = z
  .object({
    version: z.literal(1),
    maxTokens: z.literal(NATIVE_TEXT_WINDOW_TOKENS),
    pooling: z.literal("mean-normalized"),
  })
  .strip();
export type LocalTextEncoding = z.infer<typeof localTextEncodingSchema>;

/** Native text attention is bounded independently of the model's accepted input window. */
export const LOCAL_TEXT_ENCODING = { version: 1, maxTokens: NATIVE_TEXT_WINDOW_TOKENS, pooling: "mean-normalized" } as const satisfies LocalTextEncoding;

/** The window a card's embed text is cut to before any embedder sees it: `buildCardEmbedText` budgets against it. */
export const CARD_EMBED_WINDOW_TOKENS = 8192;

/**
 * An embedder whose input window is under this keeps less than half of a long card's embed text, so the card is
 * indexed from its opening only. Half the card window, so a hosted embedder one token under the card window
 * is not flagged.
 */
export const SMALL_EMBED_WINDOW_TOKENS = CARD_EMBED_WINDOW_TOKENS / 2;

/** The forms an image item takes in an embeddings `input` array ({@link EmbeddingCapability.imageItem}). */
export const EMBEDDING_IMAGE_ITEMS = ["content-object", "part-array"] as const;
export type EmbeddingImageItem = (typeof EMBEDDING_IMAGE_ITEMS)[number];

const EMBED_INPUT_TYPES = ["query", "document"] as const;
/** The side of a retrieval an embedding request is for; {@link EmbeddingCapability.inputTypes} names the word a model takes for each. */
export type EmbedInputType = (typeof EMBED_INPUT_TYPES)[number];

// One word per side of a retrieval, keyed by the union so a third side fails `tsc` here.
const inputTypeWordsShape = { query: z.string().min(1), document: z.string().min(1) } satisfies Record<EmbedInputType, z.ZodString>;

// The conversation scaffolds an embedder was trained on (`promptScaffold` below).
const EMBEDDING_PROMPT_SCAFFOLDS = ["chatml", "gemini-retrieval"] as const;

export const embeddingCapabilitySchema = z
  .object({
    dims: z.int().positive(),
    /** Matryoshka: the model honours `dimensions` truncation. */
    mrl: z.boolean(),
    maxInputTokens: z.int().positive(),
    /** The most inputs one embeddings request may carry for this model; absent, the wire's own bound applies. */
    maxBatchInputs: z.int().positive().optional(),
    /** `text`, and `image` for a joint-space encoder (jina-clip-v2, a VL embedder on vLLM). */
    input: z.array(modalitySchema),
    output: z.tuple([z.literal("vector")]),
    /** Honours a per-task instruction prefix (the asymmetric query/document scaffold). */
    instructionAware: z.boolean(),
    /** The served precision (`q8`, `fp16`) — part of the space tag when present. */
    dtype: z.string().min(1).optional(),
    /** The local encoder's lossless window/centroid recipe; changing it moves the vector generation. */
    localTextEncoding: localTextEncodingSchema.optional(),
    /** The text scaffold the encoder was trained on when served over a plain `/v1/embeddings` `input`:
     *  `chatml` = the Qwen3-VL-Embedding cookbook conversation (`<|im_start|>system … assistant\n`). A
     *  capability fact the curated row states, never a wire feature — a served OpenAI embedder has none. */
    promptScaffold: z.enum(EMBEDDING_PROMPT_SCAFFOLDS).optional(),
    /** The model supports retrieval task types through a native embedding API. */
    retrievalTaskType: z.boolean().optional(),
    /** The model takes the request's `input_type` (`query` or `document`) on an OpenAI-shaped `/embeddings` body; a
     *  model that requires it refuses a request without one. */
    takesInputType: z.boolean().optional(),
    /** The word this model's `input_type` takes for each side of a retrieval, where it is not `query` and `document`
     *  (Cohere Embed 5 says `search_query` and `search_document`), and for an item that carries an image, where that is
     *  not the document word (Cohere Embed 5 says `image`). Read only when `takesInputType` is set. */
    inputTypes: z.strictObject({ ...inputTypeWordsShape, image: z.string().min(1).optional() }).optional(),
    /** The form one image item takes in an embeddings `input` array, on a server whose image route is
     *  `embedding-items`: `content-object` = `{ content: [parts] }`, `part-array` = a bare array of parts. */
    imageItem: z.enum(EMBEDDING_IMAGE_ITEMS).optional(),
  })
  .strip();
export type EmbeddingCapability = z.infer<typeof embeddingCapabilitySchema>;

/** The embedding tasks that own a vector space (`EmbeddingTask` in `packages/contracts/src/embeddings/accounting.ts`, which
 *  this module cannot import without a cycle): a server caller passes its `EmbeddingTask`, so a member added there fails
 *  `tsc` at the call until it is added here. */
type EmbedSpaceTask = "embed" | "imageEmbed";

/** The server route an image embed is sent on (`imageEmbedApi` in {@link EndpointFeatures}). */
type ImageEmbedRoute = NonNullable<EndpointFeatures["imageEmbedApi"]>;

/** The tasks whose vector space a leaf defines: every task, or only the named ones; no task for a leaf that moves no vector.
 *  `imageRoute` narrows it to requests sent on that image route, because another route never sends the leaf. */
interface LeafSpaceRole {
  /** The leaf's name as a person reads it, where a change of it is told. */
  readonly label: string;
  readonly via: "every-task" | readonly EmbedSpaceTask[];
  readonly imageRoute?: ImageEmbedRoute;
  readonly reason: string;
}

/** What a generation's identity is read for: its task and, for an image task, the route its requests ride (the stored
 *  `imageEmbedApi` feature as it stands). */
export interface EmbedSpaceScope {
  readonly via?: EmbedSpaceTask;
  readonly imageEmbedApi?: ImageEmbedRoute | undefined;
}

/** What each embedding leaf does to a request or its reply. A leaf that can change what geometry a reply lands in rides the
 *  generation identity of the tasks it names; the rest say how much a call may carry, so a cold catalogue flips them
 *  without moving a vector. A new leaf fails `tsc` until it states its role and reason. */
const EMBED_LEAF_DEFINES_SPACE = {
  dims: { label: "vector width", via: "every-task", reason: "every vector is written at this width, and a request asks for it" },
  mrl: { label: "width cutting", via: "every-task", reason: "it decides whether a longer vector is cut to the width or the width is refused" },
  maxInputTokens: { label: "input limit", via: [], reason: "it limits how much text one call may carry, and no input it admits changes its vector" },
  maxBatchInputs: { label: "batch size", via: [], reason: "it limits how many inputs one request carries, and a split batch changes no vector" },
  input: { label: "input kinds", via: "every-task", reason: "a joint encoder lands text and images in one space, so the kinds it reads shape every vector" },
  output: { label: "reply kind", via: "every-task", reason: "another kind of reply from the encoder is another kind of vector" },
  instructionAware: { label: "task instructions", via: "every-task", reason: "the encoder reads the per-task instruction prefix an input carries" },
  dtype: { label: "precision", via: "every-task", reason: "an encoder served at another precision answers the same input with another vector" },
  localTextEncoding: {
    label: "local text encoding",
    via: "every-task",
    reason: "the local encoder's window and pooling recipe shape the vector of every text",
  },
  promptScaffold: { label: "input wrapping", via: "every-task", reason: "the encoder reads the conversation text wrapped around an input" },
  retrievalTaskType: { label: "retrieval task type", via: "every-task", reason: "the retrieval task type a native call asks for steers the vector" },
  takesInputType: { label: "input type field", via: "every-task", reason: "an input type named in the request steers the vector" },
  inputTypes: { label: "input type words", via: "every-task", reason: "the input type words a request sends for each side of a retrieval steer the vector" },
  imageItem: {
    label: "image item form",
    via: ["imageEmbed"],
    imageRoute: "embedding-items",
    reason:
      "the encoder reads the form of an image item in the embeddings input array, which a text embed never sends and a chat-message image route sends as a chat body",
  },
} as const satisfies { readonly [Leaf in keyof EmbeddingCapability]-?: LeafSpaceRole };

/** Why an embedding leaf is part of the vector space, or `undefined` for a leaf that is not. */
export function embedLeafReason(leaf: string): string | undefined {
  return Object.entries(EMBED_LEAF_DEFINES_SPACE).find(([name]) => name === leaf)?.[1].reason;
}

/** What a person calls an embedding leaf, or `undefined` for a leaf that is not part of the vector space. */
export function embedLeafLabel(leaf: string): string | undefined {
  return Object.entries(EMBED_LEAF_DEFINES_SPACE).find(([name]) => name === leaf)?.[1].label;
}

const LEAF_SPACE_ROLES: ReadonlyMap<string, LeafSpaceRole> = new Map(Object.entries(EMBED_LEAF_DEFINES_SPACE));

function leafDefinesSpace(role: LeafSpaceRole | undefined, scope: EmbedSpaceScope): boolean {
  if (role === undefined) {
    return false;
  }
  if (role.via === "every-task") {
    return true;
  }
  const { via, imageEmbedApi } = scope;
  return via !== undefined && role.via.includes(via) && (role.imageRoute === undefined || imageEmbedApi === role.imageRoute);
}

/** The embedding leaves that define the vector space of `scope`'s generations, with their values; every other leaf is dropped.
 *  Without `via`, only the leaves that define every task's space. */
export function embedSpaceFactsOf(embedding: EmbeddingCapability, scope: EmbedSpaceScope = {}): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(embedding).filter(([leaf]) => leafDefinesSpace(LEAF_SPACE_ROLES.get(leaf), scope)));
}

/** The connection-row fields a vector space's identity is derived from. A patch touching none of them cannot move
 *  an owner to a new embedding generation, so neither the server preview nor the pane's confirm needs to ask. */
export const EMBED_SPACE_FIELDS = ["providerId", "baseUrl", "model", "api", "declared", "transport"] as const;

/** The dtypes the built-in encoder publishes an ONNX file for: the deployment knob's vocabulary, narrower than the
 *  runtime library's own union, because a dtype with no artifact bricks embeddings at first use. `auto` is absent on
 *  purpose: it resolves per device, so the space tag could name a dtype that is not the one on disk. */
export const LOCAL_LIGHT_EMBED_DTYPES = ["fp32", "fp16", "q8", "q4", "q4f16"] as const;
export type LocalLightEmbedDtype = (typeof LOCAL_LIGHT_EMBED_DTYPES)[number];

/** The dtype a deployment serves when it states none: quantized, to bound the encoder's memory. */
export const LOCAL_LIGHT_EMBED_DTYPE_DEFAULT = "q8" as const satisfies LocalLightEmbedDtype;

/** The vector-space identity of an embedding, `<model>` or `<model>@<dtype>`: the one derivation of the space tag every
 *  vector row is keyed on, every retrieval scan filters on, and a generation's identity is minted from.
 *
 *  @remarks Both sides must spell it identically. The backend stamps the tag on its `EmbedResult.model` and the read side
 *  derives it from the owner's resolved connection; two private copies of `${model}@${dtype}` drift without an error on
 *  any path: the write stamps one tag and the read derives another, so search answers empty forever and an old-space
 *  purge reclaims the live rows. The dtype rides inside the tag because a re-quantised encoder produces different
 *  vectors, so a flip must re-index through the model-change machinery. `@` cannot occur in a HuggingFace repo id, so
 *  the tag never collides with a real model id. */
export function embedSpaceOf(model: ModelId, dtype: string | undefined): string {
  return dtype === undefined ? model : `${model}@${dtype}`;
}

export const EMBEDDING_FLOOR: EmbeddingCapability = {
  dims: BUILT_IN_EMBED_DIMS,
  mrl: false,
  maxInputTokens: NATIVE_TEXT_WINDOW_TOKENS,
  input: ["text"],
  output: ["vector"],
  instructionAware: false,
};
