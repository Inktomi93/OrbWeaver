// backends/wire/vendor-metadata-witness — what each vendor reports beside a reply, and who reads it.
// Every field a vendor's SDK hands back in its provider metadata has a verdict: the reader that takes it, or why
// nothing does. Each table's key set is derived from the SDK's own exported type where the SDK exports one, so an SDK
// upgrade that adds a field fails `tsc` here until the field has a verdict; where the SDK exports no type, the key set
// is a tuple pinned to the dist schema it names, and the wire that reads the bag witnesses any field the table does not
// name (`witnessUnnamedFields`), so an SDK upgrade is said on the turn instead.

import type { AnthropicMessageMetadata } from "@ai-sdk/anthropic";
import type { GoogleProviderMetadata } from "@ai-sdk/google";
import type { OpenaiResponsesProviderMetadata, OpenaiResponsesReasoningProviderMetadata } from "@ai-sdk/openai";
import type { RouterFramesBag } from "#src/contract/wire.ts";
import { SYSTEM_FINGERPRINT_BAG_FIELD } from "#src/contract/wire-vocabulary.ts";
import type { WitnessBook, WitnessKind } from "./unmodelled-witness.ts";
import { foldWitnesses } from "./unmodelled-witness.ts";

const METADATA_FIELD: WitnessKind = "provider metadata field";

/** The readers a verdict may name, each the module that takes the field. A reader file imports its own id from here
 *  and asks {@link fieldsReadBy} for its fields, so a renamed id fails `tsc` at every verdict that still spells the old one. */
export const METADATA_READER = {
  googleRefusal: "google/refusal",
  googleUsage: "google/usage",
  anthropicRefusal: "anthropic-messages/refusal",
  providerMetadata: "wire/provider-metadata",
  streamFold: "language-model/stream",
  openaiRawTap: "openai-compat/raw-tap",
} as const;
type MetadataReader = (typeof METADATA_READER)[keyof typeof METADATA_READER];

/** A field names its reader, or says that it has none and why. "Unread" with no reason is the promise this table
 *  exists to delete. */
type MetadataVerdict = `read: ${MetadataReader}${string}` | `not read: ${string}`;
const READ_PREFIX = "read: ";

/** The per-part reasoning provenance `@ai-sdk/anthropic@4.0.115` files under `providerMetadata.anthropic` (dist
 *  `index.js`, the reasoning metadata schema); the SDK exports no type for it. */
const ANTHROPIC_REASONING_FIELDS = ["signature", "redactedData"] as const;

/** The bag `@ai-sdk/openai-compatible@3.0.100` files for a chat completion (dist `index.js`, the stream flush), plus the
 *  fingerprint our own extractor files (`openai-compat/system-fingerprint.ts`), plus the chunk's `service_tier`, which
 *  the SDK's chunk schema strips before any bag is built. The SDK exports no type for it. */
const OPENAI_COMPATIBLE_CHAT_FIELDS = ["acceptedPredictionTokens", "rejectedPredictionTokens", SYSTEM_FINGERPRINT_BAG_FIELD, "serviceTier"] as const;

/** The bag `@ai-sdk/openai@4.0.130`'s chat model files under `providerMetadata.openai` (its chat model, the stream flush).
 *  The SDK exports no type for it. The vendor's fingerprint is not in it: the chunk schema models none, so the raw-chunk
 *  tap reads it for the `openai` dialect (`openai-compat/raw-tap.ts`). */
const OPENAI_CHAT_FIELDS = ["acceptedPredictionTokens", "rejectedPredictionTokens", "logprobs"] as const;

export const VENDOR_METADATA_WITNESS = {
  google: {
    promptFeedback: "read: google/refusal (the prompt's block reason and safety ratings)",
    safetyRatings: "read: google/refusal (the candidate's per-category verdicts)",
    finishReason: "read: google/refusal, off the same reason the SDK puts on the finish part's `raw`",
    finishMessage: "read: google/refusal (the vendor's own sentence)",
    groundingMetadata: "read: language-model/stream, through the `source` parts the SDK's `extractSources` builds from its grounding chunks",
    groundingMetadataPerRequest:
      "not read: the per-request split of an auto-continued turn's grounding; the sources themselves reach `ChatResult.sources` as `source` parts",
    urlContextMetadata: "not read: the vendor reports it only for the URL-context tool, and this wire sends function tools only (`google/options.ts`)",
    usageMetadata: "read: google/usage, off the SDK's raw usage (`googleTokenUsageOf`, `googleTokenDetailsOf`)",
    serviceTier: "not read: no field states a tier; the Google arm keeps the bag whole in its `raw` (`wire/provider-metadata.ts`), with no reader by key",
    continuationToken:
      "not read: the SDK attaches it only on a MAX_TOKENS or CONTINUATION finish; a CONTINUATION is auto-resumed inside `continueGoogleStream` and a MAX_TOKENS finish is a length cut, and this package never resumes from a token",
    initialPromptTokenCount:
      "not read: the first request's prompt count of an auto-continued turn; the record keeps the summed usage the vendor bills, and the history fit budgets from the request, not from this",
  },
  anthropic: {
    usage: "read: wire/provider-metadata (the 5-minute and 1-hour cache-write split)",
    stopSequence: "not read: the finish reason already says a stop sequence ended the turn, and the record keeps no sequence text",
    inputTransformations: "read: wire/provider-metadata (`prefixBindingDropsOf`, the thinking blocks dropped for a prefix mismatch)",
    safeguardResults: "not read: the vendor reports it only when the user's own body sends `safeguards`; the Messages arm keeps it in its `raw` bag",
    stopDetails: "read: anthropic-messages/refusal (the refusal's category and explanation)",
    iterations: "read: anthropic-messages/refusal (a server-side fallback's model)",
    container:
      "not read: the vendor reports it only when the user's own body asks for the code-execution container; the Messages arm keeps it in its `raw` bag",
    contextManagement:
      "not read: the vendor reports it only when the user's own body sends a context-management edit, and the Messages arm keeps it in its `raw` bag; our own compaction is the one context edit the app sends",
    serviceTier: "not read: no computed field states a tier; the Messages arm keeps it in its `raw` bag",
  },
  anthropicReasoning: {
    signature: "read: language-model/stream, onto the reasoning part's `meta.anthropic.signature`, which the next leg replays",
    redactedData: "read: language-model/stream, onto the reasoning part's `meta.anthropic.redactedData`, which marks the turn redacted and replays",
  },
  openaiResponses: {
    responseId: "read: language-model/stream, off the SDK's `response-metadata` part that carries the same id (`ChatResult.generationId`)",
    logprobs: "not read: the logprob tap reads the same scores off the raw delta frames on every wire (`wire/logprobs.ts`), so the SDK's copy has no reader",
    serviceTier:
      "read: openai-compat/raw-tap, off the response frame the SDK reads it from, so a tier other than the standard one warns that its cost is recorded at the standard rate (`openai-compat/service-tier.ts`)",
    reasoningContext: "not read: the vendor echoes it only for a request that sets `reasoningContext`, and no request does (`openai-compat/responses.ts`)",
    promptCacheDiagnostics: "not read: no field models the cache-miss reason; the openai-compat arm keeps it in its `raw` bag",
    inputTransformations: "not read: no field models the transformed inputs; the openai-compat arm keeps them in its `raw` bag",
  },
  openaiResponsesReasoning: {
    itemId:
      "read: language-model/stream, onto the reasoning part's `meta.openai.itemId` for an item that came back encrypted, which folds the item's blocks back into one replayed item",
    reasoningEncryptedContent:
      "read: language-model/stream, onto the reasoning part's `meta.openai.encryptedContent`, which the next turn replays on a route whose `reasoningItemReplay` is `encrypted-content`",
  },
  openaiChat: {
    acceptedPredictionTokens: "not read: the vendor reports it only for a request that states a `prediction`, and no request does",
    rejectedPredictionTokens: "not read: the vendor reports it only for a request that states a `prediction`, and no request does",
    logprobs: "not read: the logprob tap reads the same scores off the raw chunks on every dialect (`wire/logprobs.ts`), so the SDK's copy has no reader",
  },
  openaiCompatibleChat: {
    acceptedPredictionTokens: "not read: the vendor reports it only for a request that states a `prediction`, and no request does",
    rejectedPredictionTokens: "not read: the vendor reports it only for a request that states a `prediction`, and no request does",
    [SYSTEM_FINGERPRINT_BAG_FIELD]: "read: wire/provider-metadata (`systemFingerprintOf`, `ChatResult.systemFingerprint`)",
    serviceTier:
      "read: openai-compat/raw-tap, off the raw chunk the SDK's chunk schema strips it from, so a tier other than the standard one warns that its cost is recorded at the standard rate (`openai-compat/service-tier.ts`)",
  },
  openrouter: {
    provider: "read: wire/provider-metadata (the upstream vendor that served the turn)",
    ["reasoning_details"]: "read: language-model/stream, onto the reasoning part's OpenRouter provenance, which the router frames replay on the next leg",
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

/** One vendor table: a verdict per field its bag can carry. */
export type MetadataTable = Readonly<Record<string, MetadataVerdict>>;

/** The fields of one vendor table the named reader takes, in table order. */
export function fieldsReadBy(table: MetadataTable, reader: MetadataReader): readonly string[] {
  return Object.entries(table).flatMap(([field, verdict]) => (verdict.startsWith(`${READ_PREFIX}${reader}`) ? [field] : []));
}

type FoldArgs = Parameters<typeof foldWitnesses>[0];

/** Each unnamed bag field as its warning, logged once per route and name. A bag field never carries the answer, so it
 *  never refuses the turn, whatever else the turn held. */
export function foldUnnamedFields(report: FoldArgs["report"], args: Omit<FoldArgs, "report" | "answered">): void {
  foldWitnesses({ ...args, report, answered: true });
}

/** Witness each field of a vendor's bag that its table gives no verdict: an SDK upgrade or a server that files a new
 *  field is said on the turn, never dropped in silence. The bag is outside input, so a field is matched as an own key. */
export function witnessUnnamedFields(book: WitnessBook, table: MetadataTable, bag: unknown): void {
  if (typeof bag !== "object" || bag === null || Array.isArray(bag)) {
    return;
  }
  for (const field of Object.keys(bag)) {
    if (!Object.hasOwn(table, field)) {
      book.add(METADATA_FIELD, field);
    }
  }
}
