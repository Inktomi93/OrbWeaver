// The model KIND axis: what a model is, which decides which capability schema describes it and which tasks a
// connection on it can serve. The set is closed: `generation` (chat, summarize, structured, generateImage; image
// generation is a generation model whose `output` modalities include `image`, never a kind of its own), `embedding`
// (embed, imageEmbed), `rerank`. One connection is one model is one kind.

import { z } from "zod";

const MODEL_KINDS = ["generation", "embedding", "rerank"] as const;
export type ModelKind = (typeof MODEL_KINDS)[number];
export const modelKindSchema = z.enum(MODEL_KINDS) satisfies z.ZodType<ModelKind>;

/** The kind a row whose model no evidence describes is read as. */
export const DEFAULT_MODEL_KIND: ModelKind = "generation";
