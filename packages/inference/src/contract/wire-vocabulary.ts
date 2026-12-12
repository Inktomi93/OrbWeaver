// The vocabulary the wires share: the namespace each SDK provider files options and metadata under, the provenance
// keys a part carries there, the openai-compatible body keys the planner and the body writer both spell, a witness
// row's verdict, the data-URL shape and the content-filter finish.

import type { LanguageModelV4FinishReason } from "@ai-sdk/provider";
import type { BeltOwnedBodyKey, PlannedBodyKey } from "@orb/contracts/inference";
import { CHAT_DELTA_KEY } from "@orb/contracts/inference";
import { z } from "zod";

/** The `providerOptions` and `providerMetadata` namespace each SDK provider files under. */
export const PROVIDER_OPTIONS_KEY = { anthropic: "anthropic", google: "google", openai: "openai", openrouter: "openrouter" } as const;
export type ProviderOptionsKey = (typeof PROVIDER_OPTIONS_KEY)[keyof typeof PROVIDER_OPTIONS_KEY];

/** The span keys a router citation's source part carries under the router's provider metadata: the router frames write
 *  them from the `url_citation` annotation and the stream fold reads them back. */
export const ROUTER_CITATION_KEY = { startIndex: "startIndex", endIndex: "endIndex", content: "content" } as const;
export type RouterCitationKey = (typeof ROUTER_CITATION_KEY)[keyof typeof ROUTER_CITATION_KEY];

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
} as const satisfies Readonly<Record<string, BeltOwnedBodyKey | PlannedBodyKey>>;

/** The openai-compatible body and delta keys the wire writes or reads beside the planner's: the reasoning text a delta or a
 *  continue row carries, the cache directive, and the prompt-cache fields the route resolves. */
export const CHAT_WIRE_KEY = {
  reasoningContent: CHAT_DELTA_KEY.reasoningContent,
  cacheControl: "cache_control",
  promptCacheRetention: "prompt_cache_retention",
  promptCacheKey: "prompt_cache_key",
  promptCacheOptions: "prompt_cache_options",
} as const;

/** The content-part types of an openai-compatible chat body. A part of the type `imageUrl` also names its payload under
 *  the same key (`image_url: { url }`). */
export const CHAT_PART_TYPE = { text: "text", imageUrl: "image_url" } as const;

/** A text or image part of a chat message's content array, as every writer and reader of this body spells it. */
export type ChatContentPart =
  | { readonly type: typeof CHAT_PART_TYPE.text; readonly text: string }
  | { readonly type: typeof CHAT_PART_TYPE.imageUrl; readonly [CHAT_PART_TYPE.imageUrl]: { readonly url: string } };

/** The image part of a chat message's content array, its payload under the type's own key. */
export function imageUrlPart(url: string): ChatContentPart {
  return { type: CHAT_PART_TYPE.imageUrl, [CHAT_PART_TYPE.imageUrl]: { url } };
}

/** A witness row's verdict: the field rides, or the wire drops or refuses it and says why after the prefix. */
export const DROPPED_PREFIX = "dropped: ";
export const REFUSED_PREFIX = "refused: ";
/** The verdict of a table whose reader folds the thing itself, with the reader named after the prefix. */
export const READ_PREFIX = "read: ";
export type ReadVerdict = `${typeof READ_PREFIX}${string}`;
export type DroppedVerdict = `${typeof DROPPED_PREFIX}${string}`;
export type RefusedVerdict = `${typeof REFUSED_PREFIX}${string}`;
export type Witness = "carried" | DroppedVerdict | RefusedVerdict;

/** The member the vendor's per-generation fingerprint is filed under in a provider metadata bag: ours, since the SDK only
 *  decides where the bag sits. The extractor writes it and the bag reader reads it. */
export const SYSTEM_FINGERPRINT_BAG_FIELD = "systemFingerprint";

/** The reply key an OpenAI-shaped server states its fingerprint under: read by the compatible chat route's metadata hook,
 *  its raw-chunk tap and the response-map rebuild. */
export const SYSTEM_FINGERPRINT_WIRE_KEY = "system_fingerprint";

/** A token count a vendor reports: a malformed or absent one reads as unreported (`null`), never as a failed reply. */
export const reportedCountSchema = z.number().int().nonnegative().nullish().catch(null);

/** The media type every image is normalised to, and the one a reply image with no stated type is taken as. */
export const PNG_MEDIA_TYPE = "image/png";

export const BASE64 = "base64";

const DATA_URL_RE = /^data:(?<mime>[^;,]+);base64,(?<data>.*)$/su;

/** A base64 data URL, the one writer of the shape {@link parseDataUrl} reads. */
export function dataUrlOf(mediaType: string, base64: string): string {
  return `data:${mediaType};base64,${base64}`;
}

/** The media type and base64 payload of a data URL, or `null` for any other string. Both parts are present or the URL is not one. */
export function parseDataUrl(url: string): { readonly mime: string; readonly data: string } | null {
  const groups = DATA_URL_RE.exec(url)?.groups;
  const mime = groups?.["mime"];
  const data = groups?.["data"];
  return mime === undefined || data === undefined ? null : { mime, data };
}

/** The V4 finish a vendor's content block normalises to. */
export const CONTENT_FILTER_FINISH = "content-filter" satisfies LanguageModelV4FinishReason["unified"];
