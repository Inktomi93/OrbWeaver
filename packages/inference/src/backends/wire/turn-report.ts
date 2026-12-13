// What a wire's stream drain reports from one turn, and the cost a wire measured, shared by every SDK-backed wire.

import type { LanguageModelV4FinishReason, LanguageModelV4Usage, SharedV4ProviderMetadata, SharedV4Warning } from "@ai-sdk/provider";
import type { ChatReasoningPart, ChatSource, ProviderExecutedItem, TextSignature } from "@orb/contracts/chat";
import type { PricedCostDetails, ProviderGenerationId } from "@orb/contracts/inference";
import type { ProviderScrubSet, ScrubbedText } from "#contract";
import type { ToolCallInput } from "#src/contract/chat.ts";
import type { GeneratedImage } from "#src/contract/generation.ts";

/** A wire-reported cost WITH its breakdown — what `costProvenance: "measured"` records. */
export interface MeasuredCost {
  readonly costUsd: number;
  readonly costDetails: PricedCostDetails;
}

/** One tool call the output cap cut mid-arguments: its wire id, and its tool when the stream named one. */
export interface CutToolCall {
  readonly id: string;
  readonly name: string | undefined;
}

export interface StreamDrain {
  readonly reply: string;
  readonly textSignatures: readonly TextSignature[];
  /** Every source the wire cited, in arrival order, one entry per citation statement and never deduplicated. An empty
   *  list means this wire cited nothing, so no reader distinguishes it from an absent field. */
  readonly sources: readonly ChatSource[];
  readonly reasoning: string;
  /** One entry per reasoning block the provider opened, in stream order, carrying that block's text and the wire-opaque
   *  provenance the next leg must replay. Empty when the wire surfaced no reasoning. */
  readonly reasoningParts: readonly ChatReasoningPart[];
  readonly toolCalls: readonly ToolCallInput[];
  /** The calls the output cap cut before their terminal part, in the order the stream opened them: a `length` finish
   *  only, where they are dropped from {@link toolCalls} and the turn says so. `name` is absent for an id the stream
   *  sent argument bytes for without opening it. */
  readonly cutToolCalls: readonly CutToolCall[];
  /** The tools the provider ran inside this turn, calls and results in stream order; empty when it ran none. */
  readonly providerItems: readonly ProviderExecutedItem[];
  readonly images: readonly GeneratedImage[];
  readonly finish: LanguageModelV4FinishReason;
  readonly usage: LanguageModelV4Usage | undefined;
  readonly providerMetadata: SharedV4ProviderMetadata | undefined;
  readonly responseId: ProviderGenerationId | undefined;
  readonly servedModel?: ScrubbedText | undefined;
  readonly warnings: readonly SharedV4Warning[];
}

export interface DrainCallbacks {
  readonly onPart?: (() => void) | undefined;
  readonly onRaw?: ((value: unknown) => void) | undefined;
  /** Whether a text delta is words the wire already read off a raw frame for another channel (a vendor refusal the SDK
   *  also streams as text). A claimed delta reaches neither the reply nor {@link DrainCallbacks.onText}. */
  readonly claimsText?: ((text: string) => boolean) | undefined;
  readonly onText?: ((text: string) => void) | undefined;
  readonly onReasoning?: ((text: string) => void) | undefined;
  /** Each reasoning part's provider metadata, for a wire that witnesses the fields its SDK files there. */
  readonly onReasoningMetadata?: ((metadata: SharedV4ProviderMetadata | undefined) => void) | undefined;
  readonly onImage?: ((image: GeneratedImage) => void) | undefined;
  /** The service's own words from a stream error part's payload, scrubbed and sanitized by the wire that knows its
   *  shape; absent or `undefined` ⇒ the failure names the error part only. */
  readonly errorWords?: ((payload: unknown) => ScrubbedText | undefined) | undefined;
  readonly label: ScrubbedText;
  /** What a server-chosen name the drain quotes (a block id, a tool call's name) is scrubbed of. */
  readonly secrets: ProviderScrubSet;
}
