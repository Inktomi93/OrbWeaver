import type { EmbeddingCapability } from "@orb/contracts/inference";
import { l2Normalize } from "@orb/kit/vector-math";
import type { EmbedRequest } from "#contract";
import { ProviderError } from "#contract";
import type { VectorFit } from "#src/contract/wire.ts";

/** The body key an input-type-aware embed endpoint reads the side's word under. */
export const INPUT_TYPE_KEY = "input_type";
/** The side words of a model whose row states none. */
export const DEFAULT_INPUT_TYPES = { query: "query", document: "document" } satisfies NonNullable<EmbeddingCapability["inputTypes"]>;

/** The `chatml` scaffold's cookbook instructions (Qwen3-VL-Embedding, asymmetric retrieval). */
export const DOC_INSTRUCTION = "Represent the user's input.";
export const QUERY_INSTRUCTION = "Retrieve images or text relevant to the user's query.";

// The `chatml` scaffold: the conversation Qwen3-VL-Embedding was trained on.
function toChatMlPrompt(text: string, instruction: string): string {
  return `<|im_start|>system\n${instruction}<|im_end|>\n<|im_start|>user\n${text}<|im_end|>\n<|im_start|>assistant\n`;
}

/** The one item a reply to a one-input request holds: parsed out of the reply, so a reply with none or several refuses
 *  by the caller's own words and no empty slot reaches a caller. */
export function soleOf<Item>(items: readonly Item[], refusal: (got: number) => ProviderError): Item {
  const [first, ...rest] = items;
  if (first === undefined || rest.length > 0) {
    throw refusal(items.length);
  }
  return first;
}

/** Fit a returned vector to the space width: only an MRL model's longer vector is cut (its prefix is a valid
 *  shorter embedding); any other mismatch is refused, because padding invents coordinates and cutting a
 *  non-MRL vector discards meaning. */
export function fitToDim(vec: readonly number[], fit: VectorFit, prefix: string): Float32Array<ArrayBuffer> {
  if (vec.length !== fit.dims && !(fit.mrl && vec.length > fit.dims)) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `${prefix}: the model returned a ${vec.length}-wide vector, but the connection states ${fit.dims}${fit.mrl ? "" : " and the model cannot be shortened"}`,
      width: { stated: fit.dims, measured: vec.length },
    });
  }
  return l2Normalize(Float32Array.from(vec.length > fit.dims ? vec.slice(0, fit.dims) : vec));
}

type PromptScaffold = NonNullable<EmbeddingCapability["promptScaffold"]>;

// Each scaffold's spelling, keyed by the capability fact that names it, so a new scaffold fails `tsc` until it is spelled.
const SCAFFOLDS: Readonly<Record<PromptScaffold, (text: string, req: EmbedRequest) => string>> = {
  chatml: (text, req) => toChatMlPrompt(text, req.instruction ?? (req.inputType === "query" ? QUERY_INSTRUCTION : DOC_INSTRUCTION)),
  "gemini-retrieval": (text, req) =>
    req.inputType === "query" ? `task: ${req.instruction ?? "search result"} | query: ${text}` : `title: none | text: ${text}`,
};

/** The prompt one input embeds as: the scaffold + instruction the capability says the model was trained on. */
export function embeddingPrompt(text: string, req: EmbedRequest, capability: EmbeddingCapability): string {
  if (capability.promptScaffold !== undefined) {
    return SCAFFOLDS[capability.promptScaffold](text, req);
  }
  return capability.instructionAware && req.instruction !== undefined ? `${req.instruction} ${text}` : text;
}
