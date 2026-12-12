import type { EmbeddingCapability } from "@orb/contracts/inference";
import { clampToTokenBudget, safeTokenWindow } from "@orb/kit/tokens";
import { l2Normalize } from "@orb/kit/vector-math";
import type { EmbedRequest, ScrubbedText } from "#contract";
import { ownText, ProviderError } from "#contract";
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

/** The refusal of a reply that holds a different number of vectors than the inputs it answers. */
export function embeddingCountRefusal(label: ScrubbedText, expected: number, got: number): ProviderError {
  return new ProviderError({
    kind: "invalid",
    retryable: false,
    message: ownText`${label}: embedding count does not match the inputs — expected ${expected}, got ${got}`,
  });
}

// What the estimate's proportional error and the model's own scaffold tokens leave out of the window.
const EMBED_SCAFFOLD_RESERVE_TOKENS = 64;

/** What a clamp cut, for the log line: the characters before and after, and the token budget it cut to. */
export interface EmbedClamp {
  readonly chars: number;
  readonly clampedToChars: number;
  readonly budget: number;
}

/** One input's text cut to the model's window, discounted by {@link safeTokenWindow} with room for the scaffold; `onClamp`
 *  hears a cut, since a silently shortened embed changes what a vector means. */
export function clampEmbedInput(text: string, capability: EmbeddingCapability, onClamp: (clamp: EmbedClamp) => void): string {
  const budget = safeTokenWindow(capability.maxInputTokens) - EMBED_SCAFFOLD_RESERVE_TOKENS;
  const clamped = clampToTokenBudget(text, budget);
  if (clamped.length !== text.length) {
    onClamp({ chars: text.length, clampedToChars: clamped.length, budget });
  }
  return clamped;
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
export function fitToDim(vec: readonly number[] | Float32Array, fit: VectorFit, prefix: ScrubbedText): Float32Array<ArrayBuffer> {
  if (vec.length !== fit.dims && !(fit.mrl && vec.length > fit.dims)) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`${prefix}: the model returned a ${vec.length}-wide vector, but the connection states ${fit.dims}${fit.mrl ? "" : " and the model cannot be shortened"}`,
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
