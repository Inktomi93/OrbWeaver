// The vocabulary the wires share: the namespace each SDK provider files options and metadata under, the provenance
// keys a part carries there, the openai-compatible body keys the planner and the body writer both spell, a witness
// row's verdict, the data-URL shape and the content-filter finish.

import type { LanguageModelV4FinishReason } from "@ai-sdk/provider";
import type { BeltOwnedBodyKey, PlannedBodyKey } from "@orb/contracts/inference";

/** The `providerOptions` and `providerMetadata` namespace each SDK provider files under. */
export const PROVIDER_OPTIONS_KEY = { anthropic: "anthropic", google: "google", openai: "openai", openrouter: "openrouter" } as const;

/** The provenance keys a part carries inside its provider's namespace, in each converter's own spelling. */
export const PART_PROVENANCE_KEY = {
  thoughtSignature: "thoughtSignature",
  reasoningDetails: "reasoning_details",
  itemId: "itemId",
  reasoningEncryptedContent: "reasoningEncryptedContent",
  signature: "signature",
  redactedData: "redactedData",
} as const;

/** The Responses `include` member that asks for each reasoning item's encrypted content. */
export const ENCRYPTED_REASONING_INCLUDE = "reasoning.encrypted_content";
/** The `error.code` OpenAI answers a 400 with when it cannot read a replayed encrypted reasoning item: a corrupt blob,
 *  or one another organization's key produced. */
export const INVALID_ENCRYPTED_CONTENT_CODE = "invalid_encrypted_content";

/** The `providerOptions` key a replayed provider-owned part carries its stored origin under, for the item-replay strip
 *  (`backends/language-model/prompt.ts`). No SDK names it, and a converter reads only its own provider's key, so it never reaches a
 *  request body. */
export const REPLAY_ORIGIN_KEY = "orbReplayOrigin";

/** The openai-compatible chat body keys the turns planner decides and the body writer spells; each is a key the owner
 *  table names (`paramKeyOwner`), so a declared parameter can never claim one. */
export const CHAT_BODY_KEY = {
  messages: "messages",
  continueFinalMessage: "continue_final_message",
  addGenerationPrompt: "add_generation_prompt",
  chatTemplateKwargs: "chat_template_kwargs",
  reasoningEffort: "reasoning_effort",
  /** The field that asks for one tool call at a time. */
  parallelToolCalls: "parallel_tool_calls",
} as const satisfies Readonly<Record<string, BeltOwnedBodyKey | PlannedBodyKey>>;

/** A witness row's verdict: the field rides, or the wire drops or refuses it and says why after the prefix. */
export const DROPPED_PREFIX = "dropped: ";
export const REFUSED_PREFIX = "refused: ";
export type DroppedVerdict = `${typeof DROPPED_PREFIX}${string}`;
export type RefusedVerdict = `${typeof REFUSED_PREFIX}${string}`;
export type Witness = "carried" | DroppedVerdict | RefusedVerdict;

/** The member the vendor's per-generation fingerprint is filed under in a provider metadata bag: ours, since the SDK only
 *  decides where the bag sits. The extractor writes it and the bag reader reads it. */
export const SYSTEM_FINGERPRINT_BAG_FIELD = "systemFingerprint";

/** A base64 data URL: its media type and its payload. */
export const DATA_URL_RE = /^data:(?<mime>[^;,]+);base64,(?<data>.*)$/su;
export const BASE64 = "base64";

/** The V4 finish a vendor's content block normalises to. */
export const CONTENT_FILTER_FINISH = "content-filter" satisfies LanguageModelV4FinishReason["unified"];
