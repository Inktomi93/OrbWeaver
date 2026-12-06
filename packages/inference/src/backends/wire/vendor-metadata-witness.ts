// backends/wire/vendor-metadata-witness — what each vendor reports beside a reply, and who reads it.
// Every field a vendor's SDK hands back in its provider metadata has a verdict: the reader that takes it, or why
// nothing does. Each table's key set is derived from the SDK's own exported type where the SDK exports one, so an SDK
// upgrade that adds a field fails `tsc` here until the field has a verdict; where the SDK exports no type, the key set
// is a tuple pinned to the dist schema it names.

import type { AnthropicMessageMetadata } from "@ai-sdk/anthropic";
import type { GoogleProviderMetadata } from "@ai-sdk/google";
import type { OpenaiResponsesProviderMetadata, OpenaiResponsesReasoningProviderMetadata } from "@ai-sdk/openai";
import type { RouterFramesBag } from "#src/contract/wire.ts";

/** A field names its reader, or says that it has none and why. "Unread" with no reason is the promise this table
 *  exists to delete. */
type MetadataVerdict = `read: ${string}` | `not read: ${string}`;
const READ_PREFIX = "read: ";

/** The per-part reasoning provenance `@ai-sdk/anthropic@4.0.85` files under `providerMetadata.anthropic` (dist
 *  `index.js`, the reasoning metadata schema); the SDK exports no type for it. */
const ANTHROPIC_REASONING_FIELDS = ["signature", "redactedData"] as const;

/** The bag `@ai-sdk/openai-compatible@3.0.75` files for a chat completion (dist `index.js`, the stream flush), plus the
 *  fingerprint our own extractor files (`openai-compat/system-fingerprint.ts`), plus the chunk's `service_tier`, which
 *  the SDK's chunk schema strips before any bag is built. The SDK exports no type for it. */
const OPENAI_COMPATIBLE_CHAT_FIELDS = ["acceptedPredictionTokens", "rejectedPredictionTokens", "systemFingerprint", "serviceTier"] as const;

/** The bag `@ai-sdk/openai@4.0.99`'s chat model files under `providerMetadata.openai` (its chat model, the stream flush).
 *  The SDK exports no type for it. The vendor's fingerprint is not in it: the chunk schema models none, so the raw-chunk
 *  tap reads it for the `openai` dialect (`openai-compat/raw-tap.ts`). */
const OPENAI_CHAT_FIELDS = ["acceptedPredictionTokens", "rejectedPredictionTokens", "logprobs"] as const;

export const VENDOR_METADATA_WITNESS = {
  google: {
    promptFeedback: "read: google/refusal (the prompt's block reason and safety ratings)",
    safetyRatings: "read: google/refusal (the candidate's per-category verdicts)",
    finishReason: "read: google/refusal, off the same reason the SDK puts on the finish part's `raw`",
    finishMessage: "read: google/refusal (the vendor's own sentence)",
    groundingMetadata: "read: v4/stream, through the `source` parts the SDK's `extractSources` builds from its grounding chunks",
    groundingMetadataPerRequest:
      "not read: the per-request split of an auto-continued turn's grounding; the sources themselves reach `ChatResult.sources` as `source` parts",
    urlContextMetadata: "not read: the vendor reports it only for the URL-context tool, and this wire sends function tools only (`google/options.ts`)",
    usageMetadata: "read: google/usage, off the SDK's raw usage (`googleTokenUsageOf`, `googleTokenDetailsOf`)",
    serviceTier:
      "not read: the closed `VariantProviderMetadata` union (packages/contracts/src/chat/messages.ts) has no Google arm, so `wire/provider-metadata.ts` has nothing to build and the field cannot reach `ChatResult.providerMetadata` without a contracts change",
    continuationToken:
      "not read: the SDK attaches it only on a MAX_TOKENS or CONTINUATION finish; a CONTINUATION is auto-resumed inside `continueGoogleStream` and a MAX_TOKENS finish is a length cut, and this package never resumes from a token",
    initialPromptTokenCount:
      "not read: the first request's prompt count of an auto-continued turn; the record keeps the summed usage the vendor bills, and the history fit budgets from the request, not from this",
  },
  anthropic: {
    usage: "read: wire/provider-metadata (the 5-minute and 1-hour cache-write split)",
    stopSequence: "not read: the finish reason already says a stop sequence ended the turn, and the record keeps no sequence text",
    inputTransformations: "read: wire/provider-metadata (`prefixBindingDropsOf`, the thinking blocks dropped for a prefix mismatch)",
    safeguardResults:
      "not read: the vendor reports it only when the user's own body sends `safeguards`, and the closed `VariantProviderMetadata` union has no field for it",
    stopDetails: "read: anthropic-messages/refusal (the refusal's category and explanation)",
    iterations: "read: anthropic-messages/refusal (a server-side fallback's model)",
    container:
      "not read: the vendor reports it only when the user's own body asks for the code-execution container, and the closed `VariantProviderMetadata` union has no field for it",
    contextManagement:
      "not read: the vendor reports it only when the user's own body sends a context-management edit, and the closed `VariantProviderMetadata` union has no field for it; our own compaction is the one context edit the app sends",
    serviceTier: "not read: no computed field states a tier, and the closed `VariantProviderMetadata` union has no field for it",
  },
  anthropicReasoning: {
    signature: "read: v4/stream, onto the reasoning part's `meta.anthropic.signature`, which the next leg replays",
    redactedData: "read: v4/stream, onto the reasoning part's `meta.anthropic.redactedData`, which marks the turn redacted and replays",
  },
  openaiResponses: {
    responseId: "read: v4/stream, off the SDK's `response-metadata` part that carries the same id (`ChatResult.generationId`)",
    logprobs: "not read: the vendor reports it only when a request includes `message.output_text.logprobs`, and no request does (`openai-compat/responses.ts`)",
    serviceTier: "not read: no request states a service tier (work item 4689), and the closed `VariantProviderMetadata` union has no arm for this route",
    reasoningContext: "not read: the vendor echoes it only for a request that sets `reasoningContext`, and no request does (`openai-compat/responses.ts`)",
    promptCacheDiagnostics: "not read: the closed `VariantProviderMetadata` union has no arm for this route, so the cache-miss reason cannot reach the record",
    inputTransformations: "not read: the closed `VariantProviderMetadata` union has no arm for this route, so the transformed inputs cannot reach the record",
  },
  openaiResponsesReasoning: {
    itemId: "not read: the route sends `store: false`, so a reasoning item id names nothing the vendor kept for a later turn",
    reasoningEncryptedContent:
      "not read: the vendor reports it only when a request includes `reasoning.encrypted_content`, and no request does (`openai-compat/responses.ts`)",
  },
  openaiChat: {
    acceptedPredictionTokens: "not read: the vendor reports it only for a request that states a `prediction`, and no request does",
    rejectedPredictionTokens: "not read: the vendor reports it only for a request that states a `prediction`, and no request does",
    logprobs: "not read: the vendor reports it only for a request that asks for logprobs, and no request does",
  },
  openaiCompatibleChat: {
    acceptedPredictionTokens: "not read: the vendor reports it only for a request that states a `prediction`, and no request does (work item 4689)",
    rejectedPredictionTokens: "not read: the vendor reports it only for a request that states a `prediction`, and no request does (work item 4689)",
    systemFingerprint: "read: wire/provider-metadata (`systemFingerprintOf`, `ChatResult.systemFingerprint`)",
    serviceTier:
      "not read: `@ai-sdk/openai-compatible@3.0.75`'s chunk schema strips `service_tier`, no request states a tier (work item 4689), and the closed `VariantProviderMetadata` union has no arm for the field",
  },
  openrouter: {
    provider: "read: wire/provider-metadata (the upstream vendor that served the turn)",
    ["reasoning_details"]: "read: v4/stream, onto the reasoning part's OpenRouter provenance, which the router frames replay on the next leg",
  },
} as const satisfies {
  readonly google: Record<keyof GoogleProviderMetadata, MetadataVerdict>;
  readonly anthropic: Record<keyof AnthropicMessageMetadata, MetadataVerdict>;
  readonly anthropicReasoning: Record<(typeof ANTHROPIC_REASONING_FIELDS)[number], MetadataVerdict>;
  readonly openaiResponses: Record<keyof OpenaiResponsesProviderMetadata["openai"], MetadataVerdict>;
  readonly openaiResponsesReasoning: Record<keyof OpenaiResponsesReasoningProviderMetadata["openai"], MetadataVerdict>;
  readonly openaiChat: Record<(typeof OPENAI_CHAT_FIELDS)[number], MetadataVerdict>;
  readonly openaiCompatibleChat: Record<(typeof OPENAI_COMPATIBLE_CHAT_FIELDS)[number], MetadataVerdict>;
  readonly openrouter: Record<keyof RouterFramesBag, MetadataVerdict>;
};

/** The fields of one vendor table the named reader takes, in table order. */
export function fieldsReadBy(table: Readonly<Record<string, MetadataVerdict>>, reader: string): readonly string[] {
  return Object.entries(table).flatMap(([field, verdict]) => (verdict.startsWith(`${READ_PREFIX}${reader}`) ? [field] : []));
}
