// The chat task's request + result shapes. The domain builds ONE `ChatRequest` around the `Resolved<"chat">`
// the runtime handed it and calls the executor; it never sees sessions, seed frames, child env or transport
// spelling. The request arms are told apart by the connection's protocol (`holdsSession`), never by a provider id.
//
// THE PROMPT MODEL IS THE SDK'S (D45): a history row is a `LanguageModelV4Message` and its parts are the SDK's own
// parts, built once by the server and handed to every wire as they are. Ours adds only what the SDK cannot carry:
// the per-row facts ({@link HistoryRowFacts}). Transport provenance (a Gemini thought signature, an Anthropic thinking
// signature, OpenRouter's reasoning details) rides the SDK's `providerOptions`, written by the constructors below and
// nowhere else, so the typed provenance a record stores and the open bag the converters read meet in one place.

import type {
  JSONObject,
  LanguageModelV4FilePart,
  LanguageModelV4FinishReason,
  LanguageModelV4FunctionTool,
  LanguageModelV4Message,
  LanguageModelV4ReasoningPart,
  LanguageModelV4TextPart,
  LanguageModelV4ToolCallPart,
  LanguageModelV4ToolChoice,
  LanguageModelV4ToolResultPart,
  SharedV4ProviderOptions,
} from "@ai-sdk/provider";
import type {
  ChatReasoningPart,
  ChatSource,
  ProviderExecutedItem,
  ReasoningPartMeta,
  RequestIds,
  TextSignature,
  TokenLogprob,
  ToolCallId,
  VariantProviderMetadata,
} from "@orb/contracts/chat";
import { PLAIN_REASONING_PROVENANCE } from "@orb/contracts/chat";
import type {
  AttachmentQuality,
  BUDDY_TASK,
  BuddyStepRef,
  ChatApi,
  ChatUsage,
  GenerationInputModality,
  ModelDeltaSink,
  NormalizedFinishReason,
  ProviderGenerationId,
  ReasoningItemOrigin,
  ReasoningReplayMode,
  RouteOrigin,
  SessionChatApi,
  StructuredVehicle,
  Task,
  TranscriptChatApi,
  Wire,
  WireApi,
  WireOfApi,
  WiresServing,
} from "@orb/contracts/inference";
import { carriesTranscript, ROLE_MERGE_SEPARATOR, reasoningItemOriginSchema, routeOriginSchema, WARNING_CODE } from "@orb/contracts/inference";
import type { IntentEffortLevel, ReasoningTagPair, ResponseCacheControl, UserIntent } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { WordCut } from "@orb/contracts/word-lists";
import type { ChatId } from "@orb/kit/ids";
import type { ObjectRootSchema } from "@orb/kit/json-schema";
import type { MessageRole } from "@orb/kit/message-role";
import type { ZodRawShape } from "zod";
import type { AgentToolServer } from "./agent.ts";
import type { ChatPosture } from "./chat-posture.ts";
import type { ProviderTerminalReason } from "./errors.ts";
import { assertNever } from "./errors.ts";
import type { ChatEvent, RateLimitSnapshot } from "./events.ts";
import type { GeneratedImage } from "./generation.ts";
import type { AddressOn, Resolved, ResolvedOn } from "./resolved.ts";
import { NO_PROVIDER_SECRETS, quotedText } from "./sanitize.ts";
import type { ScrubbedWarning } from "./scrubbed.ts";
import { ownText } from "./scrubbed.ts";
import { dataUrlOf, PART_PROVENANCE_KEY, PROVIDER_OPTIONS_KEY, parseDataUrl, REPLAY_ORIGIN_KEY } from "./wire-vocabulary.ts";

/** `tool` exists only between the engine request seam and a converter; `system` normally rides `systemPrompt` — the
 *  ONE exception is a capability-kept mid-conversation system row (`turns.midConversationSystem`), delivered over each
 *  wire's own system-authority channel. Never kit `MESSAGE_ROLES`, which has no `tool`. */
export type HistoryRole = LanguageModelV4Message["role"];

/** The assembly's per-row hint the hosted wires forward: a `clearAt` on a mid-conversation system row. The
 *  converter maps it; a hint the curated row says the model does not honour is dropped with a warning. NOTE the
 *  FIRST system row is hoisted by the anthropic converter, so `wireMeta` on it is inert by construction. */
export interface WireMeta {
  readonly clearAt?: "next_user_message" | undefined;
}

// What a history row states besides the SDK message: facts the assembly knows and no SDK converter models.
interface HistoryRowFacts {
  /** The row's wire `name` field, which chat assembly's names pass sets where the names behaviour is the wire field
   *  (`applyNamesBehavior`, `packages/server/src/domain/chat/assembly/names.ts`). The converters drop it; `body.ts` writes it back. */
  readonly name?: string | undefined;
  readonly wireMeta?: WireMeta | undefined;
  /** Part of a WITHIN-TURN tool exchange: a `tool` result the backend is about to append, or the assistant row
   *  carrying its calls. Such a row postdates the cache depth's computation, so the depth axis treats it as
   *  transparent; a STORED exchange (a prior step's call and result) is ordinary conversation and stays unflagged,
   *  because the depth was computed over it. Producers that materialize a row after the depth are computed set
   *  this; everyone else leaves it unset and the row counts. */
  readonly toolExchange?: boolean | undefined;
  /** The turn's own cue: the user row the assembly writes after the history for this turn alone (a group round's
   *  speaker cue, a continuation cue). The next turn never holds it, so the depth axis treats it as transparent and
   *  the row above it stays pinnable even where both are user rows; the role floor keeps it a row of its own for the
   *  same reason. */
  readonly turnCue?: true | undefined;
}

/** One assembled history turn: the SDK message the wires send, plus the row facts. */
export type ChatHistoryMessage = LanguageModelV4Message & HistoryRowFacts;

/** The history row of one role. */
export type HistoryRow<R extends HistoryRole> = Extract<ChatHistoryMessage, { readonly role: R }>;

/** A part an assistant row may carry; every user-row part is one too. */
export type AssistantContentPart = HistoryRow<"assistant">["content"][number];

/** A part a user row may carry. */
export type UserContentPart = HistoryRow<"user">["content"][number];

// The media kinds a history file part carries, as the chat domain classified the asset (D180). Each is the
// generation input modality that admits it.
const HISTORY_MEDIA_KINDS = ["image", "video", "audio", "file"] as const satisfies readonly GenerationInputModality[];
export type HistoryMediaKind = (typeof HISTORY_MEDIA_KINDS)[number];

/** The document types a `file` part carries: a PDF, or text of any subtype. */
export const PDF_MEDIA_TYPE = "application/pdf";

/** The recording types the OpenAI-shaped converters spell as `input_audio`. The attachment fit withholds every other
 *  recording before a body is built, so a body sees only these. */
const CARRIED_AUDIO_TYPES = ["audio/wav", "audio/mp3", "audio/mpeg"] as const;
export type CarriedAudioType = (typeof CARRIED_AUDIO_TYPES)[number];

/** The `input_audio` format of each carried recording type. */
export const AUDIO_FORMATS = { "audio/wav": "wav", "audio/mp3": "mp3", "audio/mpeg": "mp3" } as const satisfies Readonly<Record<CarriedAudioType, string>>;

export function isCarriedAudio(type: string): type is CarriedAudioType {
  return CARRIED_AUDIO_TYPES.some((carried) => carried === type);
}

/** A media type without its parameters, lowercased: the part a converter's table is keyed by. */
export function baseMediaTypeOf(mediaType: string): string {
  return mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}
const TEXT_TOP_LEVEL = "text";

/** One resolved media reference: the URL or data URI the chat domain produced, tagged by kind, with the media type its
 *  bytes carry. A document needs that type: `file` is a kind, not a media type, and every converter refuses it. A
 *  picture, video or recording may omit it, because the SDK reads a bare top-level type as `image/*`. */
export type OutboundMedia =
  | { readonly kind: Exclude<HistoryMediaKind, "file">; readonly url: string; readonly mediaType?: string | undefined }
  | { readonly kind: "file"; readonly url: string; readonly mediaType: string };

function googleSignature(thoughtSignature: string | undefined): { readonly providerOptions?: SharedV4ProviderOptions } {
  return thoughtSignature === undefined
    ? {}
    : { providerOptions: { [PROVIDER_OPTIONS_KEY.google]: { [PART_PROVENANCE_KEY.thoughtSignature]: thoughtSignature } } };
}

/** A text part; a Gemini thought signature, when the reply carried one on this text, rides back with it. */
export function textPart(text: string, thoughtSignature?: string | undefined): LanguageModelV4TextPart {
  return { type: "text", text, ...googleSignature(thoughtSignature) };
}

// A file part as `mediaPart` builds it: bytes or a URL, never a provider reference or inline text.
type OutboundFilePart = LanguageModelV4FilePart & { readonly data: Extract<LanguageModelV4FilePart["data"], { type: "data" | "url" }> };

/** A resolved URL or data URI as a file part. A data URL is split so the converter labels it with ITS mime (the SDK
 *  re-encodes `data` parts with the resolved media type); an http(s) URL rides as a `url` part labelled by its media
 *  type, or by its kind where none is stated. */
export function mediaPart(media: OutboundMedia, thoughtSignature?: string | undefined): OutboundFilePart {
  const inline = parseDataUrl(media.url);
  if (inline !== null) {
    return { type: "file", mediaType: inline.mime, data: { type: "data", data: inline.data }, ...googleSignature(thoughtSignature) };
  }
  return {
    type: "file",
    mediaType: media.mediaType ?? media.kind,
    data: { type: "url", url: new URL(media.url) },
    ...googleSignature(thoughtSignature),
  };
}

/** A file part's media kind, read off its media type. The chat domain's resolver labels motion as video (an animated
 *  gif is prepared as `video/mp4`), so the label is the classification; a PDF or any text type is a `file`. `null` for
 *  any other kind. */
export function mediaKindOf(part: LanguageModelV4FilePart): HistoryMediaKind | null {
  return mediaKindOfType(part.mediaType);
}

/** The media kind of an attachment by its media type, as {@link mediaKindOf} reads a part's. */
export function mediaKindOfType(mediaType: string): HistoryMediaKind | null {
  const base = baseMediaTypeOf(mediaType);
  const top = base.split("/", 1)[0];
  const picture = HISTORY_MEDIA_KINDS.find((kind): kind is Exclude<HistoryMediaKind, "file"> => kind !== "file" && kind === top);
  if (picture !== undefined) {
    return picture;
  }
  return base === PDF_MEDIA_TYPE || top === TEXT_TOP_LEVEL ? "file" : null;
}

/** Does any row of the history carry an image file part? */
export function historyCarriesImage(history: readonly ChatHistoryMessage[]): boolean {
  return history.some(
    (row) => (row.role === "user" || row.role === "assistant") && row.content.some((part) => part.type === "file" && mediaKindOf(part) === "image"),
  );
}

/** A file part's URL or data URI, the inverse of {@link mediaPart}. `null` for data a history never carries. */
export function mediaUrlOf(part: LanguageModelV4FilePart): string | null {
  switch (part.data.type) {
    case "url":
      return part.data.url.href;
    case "data":
      return typeof part.data.data === "string" ? dataUrlOf(part.mediaType, part.data.data) : null;
    case "reference":
    case "text":
      return null;
    default:
      return assertNever(part.data, ownText`mediaUrlOf`);
  }
}

// A reasoning part's stored provenance as the part-level `providerOptions` each converter reads: `anthropic` takes
// `signature`/`redactedData` (one of the two, else it drops the block with a warning); `openrouter` takes the
// `reasoning_details` list back under its snake_case wire name; `google` takes the thought signature; `openai` takes the
// Responses item id and its encrypted content. A converter reads only its own key and ignores the rest.
function provenanceOptions(meta: ReasoningPartMeta): SharedV4ProviderOptions | undefined {
  const anthropic: JSONObject = {
    ...(meta.anthropic?.signature === undefined ? {} : { [PART_PROVENANCE_KEY.signature]: meta.anthropic.signature }),
    ...(meta.anthropic?.redactedData === undefined ? {} : { [PART_PROVENANCE_KEY.redactedData]: meta.anthropic.redactedData }),
  };
  const options: SharedV4ProviderOptions = {
    ...(meta.google === undefined ? {} : { [PROVIDER_OPTIONS_KEY.google]: { [PART_PROVENANCE_KEY.thoughtSignature]: meta.google.thoughtSignature } }),
    ...(Object.keys(anthropic).length > 0 ? { [PROVIDER_OPTIONS_KEY.anthropic]: anthropic } : {}),
    ...(meta.openrouter === undefined
      ? {}
      : { [PROVIDER_OPTIONS_KEY.openrouter]: { [PART_PROVENANCE_KEY.reasoningDetails]: [...meta.openrouter.reasoningDetails] } }),
    ...(meta.openai === undefined
      ? {}
      : {
          [PROVIDER_OPTIONS_KEY.openai]: {
            [PART_PROVENANCE_KEY.itemId]: meta.openai.itemId,
            ...(meta.openai.encryptedContent === undefined ? {} : { [PART_PROVENANCE_KEY.reasoningEncryptedContent]: meta.openai.encryptedContent }),
          },
          ...originOption(meta.openai.origin),
        }),
  };
  return Object.keys(options).length > 0 ? options : undefined;
}

/** A stored thinking block as the reasoning part a tool loop replays. */
export function reasoningPart(stored: ChatReasoningPart): LanguageModelV4ReasoningPart {
  const options = stored.meta === undefined ? undefined : provenanceOptions(stored.meta);
  return { type: "reasoning", text: stored.text, ...(options === undefined ? {} : { providerOptions: options }) };
}

/** The thinking one model call leaves to replay: the parts the drain kept with their provenance, or, on a model that
 *  takes plain text back, the text it streamed bare as one part tagged {@link PLAIN_REASONING_PROVENANCE}. A compatible
 *  route streams thinking with no provenance, so without this its thinking reaches no later call. */
export function replayableReasoningParts(parts: readonly ChatReasoningPart[], text: string, replay: ReasoningReplayMode): readonly ChatReasoningPart[] {
  return replay === "text" && parts.length === 0 && text !== "" ? [{ type: "reasoning", text, provenance: PLAIN_REASONING_PROVENANCE }] : parts;
}

/** The stored thinking a route may take back. Only a model that takes plain text back gets a
 *  {@link PLAIN_REASONING_PROVENANCE} part: a signed-replay route validates what it gets back, and a chat can move to
 *  one after the plain part was stored. */
export function reasoningPartsFor(parts: readonly ChatReasoningPart[], replay: ReasoningReplayMode): readonly ChatReasoningPart[] {
  return replay === "text" ? parts : parts.filter((part) => part.provenance !== PLAIN_REASONING_PROVENANCE);
}

/** The Responses reasoning item a prompt part replays, read off the options {@link reasoningPart} writes; `undefined` for
 *  every other part. */
export function responsesReasoningItemOf(part: { readonly type: string; readonly providerOptions?: SharedV4ProviderOptions | undefined }): string | undefined {
  if (part.type !== "reasoning") {
    return undefined;
  }
  const itemId = part.providerOptions?.[PROVIDER_OPTIONS_KEY.openai]?.[PART_PROVENANCE_KEY.itemId];
  return typeof itemId === "string" ? itemId : undefined;
}

// A stored origin as the part option the item-replay strip reads; an item stored with none carries none.
function originOption(origin: RouteOrigin | ReasoningItemOrigin | undefined): SharedV4ProviderOptions {
  return origin === undefined ? {} : { [REPLAY_ORIGIN_KEY]: { ...origin } };
}

/** The origin a replayed provider-owned part carries ({@link REPLAY_ORIGIN_KEY}), or `undefined` when it was stored
 *  with none. */
export function replayOriginOf(part: { readonly providerOptions?: SharedV4ProviderOptions | undefined }): RouteOrigin | undefined {
  const parsed = routeOriginSchema.safeParse(part.providerOptions?.[REPLAY_ORIGIN_KEY]);
  return parsed.success ? parsed.data : undefined;
}

/** The origin a replayed encrypted reasoning part carries, connection included, or `undefined` when it was stored with
 *  none or with a route origin alone. */
export function replayReasoningOriginOf(part: { readonly providerOptions?: SharedV4ProviderOptions | undefined }): ReasoningItemOrigin | undefined {
  const parsed = reasoningItemOriginSchema.safeParse(part.providerOptions?.[REPLAY_ORIGIN_KEY]);
  return parsed.success ? parsed.data : undefined;
}

/** The items a turn's history carries that only the vendor that produced them can take back, each by the origin it was
 *  stored with (`undefined` when none was), for the turns planner (`plan/turns.ts` `planItemReplay`). */
export interface ReplayCensus {
  /** One entry per distinct Responses reasoning item that came back encrypted. */
  readonly encryptedReasoning: readonly (ReasoningItemOrigin | undefined)[];
  /** One entry per call or result of a tool the provider ran itself, as {@link isProviderExecutedPart} reads them. */
  readonly providerExecuted: readonly (RouteOrigin | undefined)[];
}

/** A stored call or result of a tool the provider ran itself as the part the SDK converts back into the protocol's own
 *  block. The vendor's metadata rides back as the part's options, byte for byte. */
export function providerItemPart(item: ProviderExecutedItem): LanguageModelV4ToolCallPart | LanguageModelV4ToolResultPart {
  const providerOptions: SharedV4ProviderOptions = { ...item.providerMetadata, ...originOption(item.origin) };
  const options = Object.keys(providerOptions).length === 0 ? {} : { providerOptions };
  if (item.type === "tool-call") {
    return { type: "tool-call", toolCallId: item.toolCallId, toolName: item.toolName, input: toolInput(item.input), providerExecuted: true, ...options };
  }
  return {
    type: "tool-result",
    toolCallId: item.toolCallId,
    toolName: item.toolName,
    output: item.isError ? { type: "error-json", value: item.result } : { type: "json", value: item.result },
    ...options,
  };
}

/** Whether an assistant part is a provider-executed call or its result: an assistant row holds a result only for a
 *  tool the provider ran, since ours ride their own `tool` row. */
export function isProviderExecutedPart(part: AssistantContentPart): boolean {
  return (part.type === "tool-call" && part.providerExecuted === true) || part.type === "tool-result";
}

/** The provider-owned items a delivered history carries, for the turns planner. */
export function replayCensusOf(history: readonly ChatHistoryMessage[]): ReplayCensus {
  const assistant = history.flatMap((row) => (row.role === "assistant" ? row.content : []));
  // The item's blocks share one id and one origin, so the first block of each item speaks for it.
  const items = new Map<string, ReasoningItemOrigin | undefined>();
  for (const part of assistant) {
    const itemId = responsesReasoningItemOf(part);
    if (itemId !== undefined && !items.has(itemId)) {
      items.set(itemId, replayReasoningOriginOf(part));
    }
  }
  return { encryptedReasoning: [...items.values()], providerExecuted: assistant.filter(isProviderExecutedPart).map(replayOriginOf) };
}

// The transport provenance a call needs back on the next round — Gemini's thought signature, OpenRouter's reasoning
// details — never a public tool record.
interface ToolCallProvenance {
  readonly thoughtSignature?: string | undefined;
  readonly openrouter?: ReasoningPartMeta["openrouter"];
}

// A tool call's raw `arguments` JSON string as the SDK `input` the converter re-stringifies. `JSON.parse` defines a
// `__proto__` key as an OWN property where a literal would set the prototype.
function toolInput(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    // Malformed model-emitted arguments ride as the raw string, so the model's bytes reach the wire instead of the
    // call being dropped.
    return raw;
  }
}

/** A stored call as the part both domains' copies carry: the ONE constructor, so the ids a result joins to and the
 *  provenance a wire needs back cannot drift between chat and the buddy loop. */
export function toolCallPart(
  call: { readonly toolCallId: ToolCallId; readonly name: string; readonly arguments: string },
  provenance?: ToolCallProvenance | undefined,
): LanguageModelV4ToolCallPart {
  const options = provenanceOptions({
    ...(provenance?.thoughtSignature === undefined ? {} : { google: { thoughtSignature: provenance.thoughtSignature } }),
    ...(provenance?.openrouter === undefined ? {} : { openrouter: provenance.openrouter }),
  });
  return {
    type: "tool-call",
    toolCallId: call.toolCallId,
    toolName: call.name,
    input: toolInput(call.arguments),
    ...(options === undefined ? {} : { providerOptions: options }),
  };
}

/** A stored result as the row both domains' copies carry. `materialized` marks a row produced AFTER the cache depth was
 *  computed (chat's within-turn exchange), so the depth treats it as transparent; a stored exchange (the buddy's
 *  record) leaves it unset and the row counts. A null result — a call with no stored answer — reads as the empty text.
 *  An error rides as the SDK's `error-text` output. `toolName` is the answered call's own
 *  name: the openrouter converter sends it as the message's `name`, and Google refuses an empty one. */
export function toolResultRow(
  result: { readonly toolCallId: ToolCallId; readonly name: string; readonly result: string | null; readonly isError: boolean },
  { materialized = false }: { readonly materialized?: boolean } = {},
): HistoryRow<"tool"> {
  return {
    role: "tool",
    ...(materialized ? { toolExchange: true } : {}),
    content: [
      {
        type: "tool-result",
        toolCallId: result.toolCallId,
        toolName: result.name,
        output: { type: result.isError ? "error-text" : "text", value: result.result ?? "" },
      },
    ],
  };
}

/** The text a tool result carries, or `""` for an output kind a history never builds. */
export function toolResultText(part: LanguageModelV4ToolResultPart): string {
  return part.output.type === "text" || part.output.type === "error-text" ? part.output.value : "";
}

/** The concatenated text of a history row: a system row's string, or the text parts of any other row. */
export function historyRowText(row: ChatHistoryMessage): string {
  if (row.role === "system") {
    return row.content;
  }
  let text = "";
  for (const part of row.content) {
    if (part.type === "text") {
      text += part.text;
    }
  }
  return text;
}

/** One assembled model-emitted call off the stream — the record side, not the prompt model: `arguments` is the raw
 *  JSON string, parsed once inside execute, and the provenance is typed as the record stores it. */
export interface ToolCallInput {
  readonly toolCallId: ToolCallId;
  readonly name: string;
  readonly arguments: string;
  readonly thoughtSignature?: string;
  readonly openrouter?: ReasoningPartMeta["openrouter"];
  /** Original UTF-16 reply position and relative tool/file part order, captured by the stream producer. */
  readonly atChars?: number;
  readonly partOrdinal?: number;
}

/** The SDK function tool, its `inputSchema` narrowed to the plain JSON object the registry cached at registration:
 *  the planner walks that object to scrub it for the wire's subset, which the SDK's `JSONSchema7` interface does not
 *  admit as a record. Every value is still a `LanguageModelV4FunctionTool`. The root is one object of named fields on
 *  every wire (`packages/contracts/src/inference/wire-subset.ts` header), so a union root fails `tsc` here. */
export type ChatTool = LanguageModelV4FunctionTool & { readonly inputSchema: ObjectRootSchema };

/** One tool a caller EXECUTES, offered backend-neutrally: the {@link ChatTool} every array wire sends, plus the zod
 *  raw shape its `inputSchema` was projected from. The in-process MCP projection needs the shape — the Agent SDK's
 *  `tool()` takes no JSON Schema — and it must be the SAME schema, never a re-lift of `inputSchema`, or the two wires
 *  would validate different argument sets for one tool. A tool's `strict` is CALLER-SET and only ever an override of
 *  what the endpoint can do (`features.strictJson`); it is the tool-input strictness, distinct from the
 *  response-format strictness the same feature key gates. */
export type ChatToolDefinition = ChatTool & { readonly inputShape: ZodRawShape };

/** What one executed call hands back to a backend that runs the tool loop itself: the serialized result the
 *  model reads, and whether it is an error. */
export interface ChatToolExecution {
  readonly text: string;
  readonly isError: boolean;
}

/** The tools the caller executes this turn. `execute` runs ONE model-emitted call and is invoked only by a
 *  backend that owns the tool loop (the Agent SDK); an array wire returns its calls on
 *  {@link ChatResult.toolCalls} with `finishReason: "tool"` and the CALLER's loop runs them. So the caller keeps
 *  every decision about what happens after a call, whichever side drives the loop. */
export interface ChatToolOffer {
  readonly definitions: readonly ChatToolDefinition[];
  readonly execute: (call: Pick<ToolCallInput, "toolCallId" | "name" | "arguments">) => Promise<ChatToolExecution>;
  /** The round ceiling a backend that owns the loop enforces. A caller-owned loop enforces its own. */
  readonly turnLimit: number;
  /** Asked by a backend that owns the loop after each round of calls: `null` runs another round, and a reason ends
   *  the turn there with the reply and usage it has. The reason reaches no output: the Agent SDK's runtime shows it to
   *  nobody, so a caller that shows why it stopped keeps the reason itself. A caller-owned loop never asks; it decides
   *  between rounds itself. */
  readonly afterRound?: (() => Promise<string | null>) | undefined;
}

/** The tools offered on one chat turn, in their two classes. Both absent ⇒ a tool-less turn, byte-identical to a
 *  request with no tool field at all. */
export interface ChatTurnTools {
  readonly offer?: ChatToolOffer | undefined;
  /** TERMINAL tools (D112): declared on the completion, never executed; the co-emitted calls come back on
   *  {@link ChatResult.toolCalls}. */
  readonly terminal?: readonly ChatTool[] | undefined;
}

/** The Messages API's own closed set of image media types. */
export const ANTH_IMAGE_MEDIA_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
export type AnthImageMediaType = (typeof ANTH_IMAGE_MEDIA_TYPES)[number];
/** A Messages API image content block, spelled structurally: the package depends on no Anthropic SDK. */
export type AnthImageBlock =
  | { readonly type: "image"; readonly source: { readonly type: "base64"; readonly ["media_type"]: AnthImageMediaType; readonly data: string } }
  | { readonly type: "image"; readonly source: { readonly type: "url"; readonly url: string } };

/** The content a seed frame may carry: the SDK's text and tool-exchange parts, which ride as STRUCTURE, and a user
 *  row's picture as the Anthropic image block the runtime records for a prompt image, so a reseeded history holds
 *  what a resumed one does. Any other media has no seed channel. */
export type AgentSeedBlock = LanguageModelV4TextPart | LanguageModelV4ToolCallPart | LanguageModelV4ToolResultPart | AnthImageBlock;

export interface AgentSeedTurn {
  /** A `system` turn is a system row the role floor kept in a legal slot (after a user turn); it seeds as a transcript
   *  attachment the runtime replays as its own mid-conversation `system` message. */
  readonly role: MessageRole;
  readonly content: readonly AgentSeedBlock[];
  /** The turn the request's cache depth pins. It is a fact of this request, never of the transcript: the comparators
   *  and the lineage id read role and content only, and the frame takes the marker when the runtime loads it. */
  readonly cachePin?: true | undefined;
}

/** How a multi-row prompt tail joins into the one `prompt` string an agent-sdk turn sends. */
export const AGENT_PROMPT_TAIL_JOINER = ROLE_MERGE_SEPARATOR;

/** THE CONTINUATION STUB — the one `prompt` an agent-sdk turn sends when the transcript has no trailing USER
 *  row. Host-authored, session-only, never persisted; it carries NO role label so content cannot imitate a
 *  turn boundary, and it names no scene: buddy and side-generation turns send it too. */
export const AGENT_CONTINUATION_PROMPT_STUB = "[continue]";

// The resolved attribution of one completed call, without credential or transport secrets.
type GenerationObservationSource = Pick<Resolved<"chat">, "ownerId" | "connectionId" | "providerId" | "model" | "route">;

/** A result whose finish is a normalized member: every wire that folds a stream drain names one, and only the agent-sdk
 *  turn can lack it (no stop or terminal word reported). */
export type FinishedChatResult = ChatResult & { readonly finishReason: NormalizedFinishReason };

/** Awaited after provider completion, before result decoding or refusal. */
export type GenerationObservationCallback = (result: ChatResult, source: GenerationObservationSource) => Promise<void>;

/** The route a turn is sent on, with the facts the fold read through it (its price among them). */
export type ChosenRoute = Pick<Resolved, "route" | "features">;

/** A durable producer failed after paid completion; consumer fallback must not purchase another result. */
export class GenerationObservationPersistenceError extends Error {
  constructor(message: string, options: Required<Pick<ErrorOptions, "cause">>) {
    super(message, options);
    this.name = "GenerationObservationPersistenceError";
  }
}

/** The tasks a chat turn runs for: the chat role and the buddy role (D364). */
export type ChatTurnTask = "chat" | typeof BUDDY_TASK;

/** The wires a chat turn can be sent on. */
export type ChatWire = WiresServing<ChatTurnTask>;

/** The chat wires whose protocol keeps the session in its runtime ({@link CHAT_API_TRANSCRIPT}): the request carries a
 *  prompt, not a history. */
export type SessionWire = { [W in ChatWire]: WireApi<W> extends SessionChatApi ? W : never }[ChatWire];

/** The chat wires whose request carries the whole transcript. */
type TranscriptWire = Exclude<ChatWire, SessionWire>;

/** A chat turn's connection on a route of wire `W`: a chat turn, or a buddy loop step on the buddy role. The executor
 *  funds the turn as the connection's own task, so a buddy step on a row without background consent runs nothing. */
type ChatConnectionOn<W extends ChatWire> = ResolvedOn<W, ChatTurnTask>;

export interface ChatRequestBase {
  readonly responseCache?: ResponseCacheControl | undefined;
  /** Set only by the route selector, on a pinned turn whose route gives something up (a fallback or a dropped stated
   *  value): the route `auto` would carry the turn on with nothing given up. The turn still sends on its pin and names
   *  this route in a warning. */
  readonly routeOffer?: ChatApi | undefined;
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  /** Told the route the turn is sent on, once the selector chooses it and before the call dials: a call cut short has
   *  no result to name its route, so the caller pricing it reads the route here. */
  readonly onRouteChosen?: ((chosen: ChosenRoute) => void) | undefined;
  readonly attachmentQuality?: AttachmentQuality | undefined;
  /** The buddy build step this turn runs for; absent on a chat turn, which has a `chatId` instead. Every backend stamps
   *  it on the wire capture, so a build's request carries the same ref its own trace record does. */
  readonly buddyStep?: BuddyStepRef | undefined;
  readonly params: UserIntent;
  /** How the turn's reasoning resolves ({@link ChatPosture}); absent is a delivered chat turn. */
  readonly posture?: ChatPosture | undefined;
  /** Split system prompt: a stable static prefix + a volatile dynamic tail (cache placement). */
  readonly systemPrompt: { readonly static: string; readonly dynamic: string };
  readonly signal: AbortSignal;
  readonly onEvent?: ((event: ChatEvent) => void) | undefined;
}

/** Delta delivery is a plain sink: the caller's callback receives each `ModelDelta` the backend generates, and a
 *  caller with no sink passes none. The chat room's correlation key rides beside it, never inside the chunk — the ONE
 *  bus emit site that knows the room stamps it (`ChatDeltaEvent`) — so a turn with no room in it (a buddy build step)
 *  streams the same text a chat turn does. `chatId` stays on the request for wire capture and agent-sdk session
 *  lineage. */
export interface ChatDeltaSubscription {
  readonly chatId?: ChatId | undefined;
  readonly onDelta?: ModelDeltaSink | undefined;
}

type ChatRequestCommon = ChatRequestBase & ChatDeltaSubscription;

// The array-shaped wires share one arm body: an assembled history + the OpenAI-spec tool channel.
interface HistoryArm {
  readonly history: readonly ChatHistoryMessage[];
  readonly tools?: readonly ChatTool[] | undefined;
  readonly toolChoice?: LanguageModelV4ToolChoice | undefined;
  readonly responseFormat?: ResponseFormat | undefined;
  /** The structured vehicles the caller will not let `responseFormat` ride, the same set its `carriesStructured` gate
   *  judged, so the turn sends exactly the vehicle the gate allowed. Absent withholds none. */
  readonly withheld?: readonly StructuredVehicle[] | undefined;
  /** The attachment kinds the executor took out of the history because the chosen route's converter has no part for
   *  them (`fitAttachmentsToRoute`); the runner reports each under its drop code. Absent withheld none. */
  readonly withheldAttachments?: readonly HistoryMediaKind[] | undefined;
  /** Set when a PDF of the history was left out because the server reads documents only by upload and the row has no saved
   *  key to upload under; the runner reports it under its own code, beside the kinds above. Absent withheld none. */
  readonly documentsNeedKey?: true | undefined;
  /** The assembly's rolling-history cache depth (`computeHistoryBreakpoint`, in ROLE SWITCHES from the end);
   *  the backend's placer turns it into the `d`/`d+2` breakpoint pair when the capability says
   *  `explicitPromptCache`. Absent ⇒ only the static system block caches. */
  readonly cacheBreakpointDepth?: number | undefined;
  /** The preset's inline-reasoning tag pair (`reasoningParse`), present only when the user has AUTO-PARSE
   *  ON. The openai-compat transport turns an XML-shaped pair into `extractReasoningMiddleware` so the split
   *  happens at STREAM time; every other shape, and every other wire, leaves the engine's post-hoc split to do it.
   *  Absent ⇒ no inline split is wanted at all. */
  readonly reasoningTags?: ReasoningTagPair | undefined;
  /** `tools` carries TERMINAL declarations (D112), so the turn must co-emit prose and state calls. */
  readonly terminalToolsAttached?: boolean | undefined;
  /** The authored chain of thought (`prefillReasoning`) the model continues FROM: rule 5a (`body.ts`) stamps it
   *  on the `prefix-flag` continue row beside the flag, and the model treats it as its own reasoning. Dropped
   *  with `prefill_reasoning_dropped` on a turn that stamps no continue row; routes without a continuation
   *  never carry it. Measured on the `prefix-flag` row: `docs/law/deepseek-api-surface.md`. */
  readonly prefillReasoning?: string | undefined;
  /** The names a server's word list must leave alone (`features.slopList` rides them as the proxy's allow list).
   *  Absent ⇒ none stated, so no slop list rides. */
  readonly slopAllowNames?: readonly string[] | undefined;
}

// The session wire's arm: a single prompt string (history is implicit in the resumed session) + the seed.
interface SessionArm {
  readonly prompt: string;
  /** Images on the prompt's user turn, as URLs or data URLs; they ride beside the prompt text. Absent ⇒ none. */
  readonly promptImages?: readonly string[] | undefined;
  /** The attachment kinds the projection left as their marker because neither the prompt nor the seed has a block for
   *  them; the runner reports each under its drop code, as {@link HistoryArm}'s field of the same name. Absent withheld none. */
  readonly withheldAttachments?: readonly HistoryMediaKind[] | undefined;
  /** The system rows below the history (a depth-0 system injection the capability kept), lifted off the
   *  transcript. The runner delivers them beside the prompt through the `UserPromptSubmit` hook, their own
   *  position. Absent ⇒ none. */
  readonly tailSystem?: string | undefined;
  /** Model-visible transcript before this turn, for canon-derived session seeding (D8). */
  readonly seed?: readonly AgentSeedTurn[] | undefined;
  /** The in-process MCP tool server — the STATEFUL wire's tool channel; absent ⇒ the tool-less base. */
  readonly toolServer?: AgentToolServer | undefined;
  readonly toolTurnLimit?: number | undefined;
  /** The offer's {@link ChatToolOffer.afterRound}, asked after each round the runtime runs. */
  readonly toolRoundGate?: ChatToolOffer["afterRound"];
  readonly responseFormat?: ResponseFormat | undefined;
  /** TERMINAL tools (D112): declared on THIS completion, denied at `PreToolUse`, the co-emitted calls
   *  handed back on {@link ChatResult.toolCalls}. */
  readonly terminalTools?: readonly ChatTool[] | undefined;
  /** Rides here ONLY so the runner can name its own drop: the SDK owns the prompt and its wire expresses
   *  no continuation row, so a stated seed can never land. Dropped with `prefill_reasoning_dropped`. */
  readonly prefillReasoning?: string | undefined;
  /** The history cache depth, which the projection has already resolved onto {@link AgentSeedTurn.cachePin} or
   *  {@link SessionArm.promptPinnedLength}; it rides so the witness states it carried. */
  readonly cacheBreakpointDepth?: number | undefined;
  /** How many leading characters of `prompt` the cache depth pins: the pinned row ends inside the prompt's own user
   *  run, ahead of rows the next turn will not hold (the turn's cue). Absent ⇒ the pin, if any, is on a seed turn. */
  readonly promptPinnedLength?: number | undefined;
  /** Rides ONLY so the runner names its drop: the runtime carries no slop list for the names to be exempted from. */
  readonly slopAllowNames?: readonly string[] | undefined;
  /** What the role-floor step changed in the history this request seeds from; the runner reports it beside its other
   *  warnings. Absent ⇒ the history passed untouched. */
  readonly roleFloor?: readonly ScrubbedWarning[] | undefined;
}

// The arm each chat wire's backend reads, keyed by wire, so a wire's arm follows its protocol's transcript home.
type ChatArms = { readonly [W in ChatWire]: W extends SessionWire ? SessionArm : HistoryArm };

/** A chat turn on a route of wire `W`: the connection the turn is addressed by, and the arm that wire reads. The
 *  protocol is the connection's `api`; the request states no second copy of it. */
export type ChatRequestOn<W extends ChatWire> = ChatRequestCommon & { readonly connection: ChatConnectionOn<W> } & ChatArms[W];

/** The request arm whose runtime holds the session and takes a prompt. */
type SessionChatRequest = ChatRequestOn<SessionWire>;

/** The request arm whose route carries the whole transcript: a history array and a tools array. */
export type TranscriptChatRequest = ChatRequestOn<TranscriptWire>;

/** The input every chat backend consumes: one arm per wire set, told apart by the connection's wire. */
export type ChatRequest = SessionChatRequest | TranscriptChatRequest;

/** A transcript turn addressed by protocol `A`: its wire's request, on a connection of that protocol. A wire that speaks
 *  two protocols runs each with its own runner and planner, and each takes only its own. */
export type ChatRequestOnApi<A extends TranscriptChatApi> = ChatRequestOn<Extract<WireOfApi<A>, ChatWire>> & { readonly connection: { readonly api: A } };

// A connection or one of its offered routes: anything a wire's address is folded into.
type Addressed = AddressOn<Wire, Task>;

// Both arm tests read the protocol's `carriesTranscript` row; a route with no chat protocol holds neither.

/** Whether the address's protocol keeps the session in its runtime, so its request carries a prompt. */
export function holdsSession<A extends Addressed>(address: A): address is Extract<A, { readonly wire: SessionWire }> {
  return address.api !== null && !carriesTranscript(address.api);
}

/** Whether the address's protocol takes the whole transcript, so its request carries a history and a tools array. */
export function holdsTranscript<A extends Addressed>(
  address: A,
): address is Exclude<A, { readonly wire: SessionWire }> & {
  readonly api: TranscriptChatApi;
} {
  return address.api !== null && carriesTranscript(address.api);
}

/** Whether the request carries its transcript as a history array ({@link holdsTranscript} of its connection); the
 *  other arm's runtime holds the session and takes a prompt. */
export function carriesHistory(req: ChatRequest): req is TranscriptChatRequest {
  return holdsTranscript(req.connection);
}

/**
 * The BACKEND-NEUTRAL chat turn: one shape whatever the connection's wire, projected onto the {@link ChatRequest}
 * arm that wire reads by `toChatRequest` (`roles/chat-request.ts`). The history is always an array and the tools
 * are always {@link ChatTurnTools}; how either reaches a backend — seed frames and a prompt, an MCP server, a
 * `tools[]` array — is this package's decision, so a caller never branches on a backend. The array-wire knobs
 * (`cacheBreakpointDepth`, `reasoningTags`) ride here and a backend with no slot for them drops them.
 */
export type ChatTurnInput = ChatRequestCommon & {
  readonly connection: Resolved<ChatTurnTask>;
  readonly history: readonly ChatHistoryMessage[];
  readonly tools?: ChatTurnTools | undefined;
  readonly responseFormat?: ResponseFormat | undefined;
  readonly cacheBreakpointDepth?: number | undefined;
  readonly reasoningTags?: ReasoningTagPair | undefined;
  /** The authored chain of thought (see the {@link HistoryArm} field of the same name). The
   *  array-wire arms stamp it on the continue row; every other backend drops it with its own notice. */
  readonly prefillReasoning?: string | undefined;
  /** The names a slop list leaves alone (see the {@link HistoryArm} field of the same name). */
  readonly slopAllowNames?: readonly string[] | undefined;
};

/**
 * A one-shot SCHEMA-CONSTRAINED generation on a CHAT connection, whatever its wire: the caller hands over the two
 * prompts and the response format, and `runStructuredChat` (`roles/chat-rounds.ts`) runs it as one side-generation
 * chat turn. The format passes through untouched — the backend plans how it rides.
 */
export interface StructuredChatInput {
  readonly connection: Resolved<"chat">;
  /** The vehicles the caller withholds, the same set it asked `carriesStructured` with. */
  readonly withheld?: readonly StructuredVehicle[] | undefined;
  /** The wire-capture correlation key; only the backends whose request carries a chat id stamp it. */
  readonly chatId: ChatId;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly responseFormat: ResponseFormat;
  /** The caller's generation params. The call runs under the side-generation posture: an effort left unset runs
   *  reasoning off, and a level or budget the caller states stands. `{}` states nothing. */
  readonly params: UserIntent;
  readonly signal: AbortSignal;
}

/**
 * A state-only TOOL ROUND on a CHAT connection: one request whose model MUST answer with tool calls
 * (`toolChoice: required`), no prose expected. `toForcedToolRoundRequest` (`roles/chat-rounds.ts`) projects it; a
 * backend with no wire `tools[]` cannot carry it, which `carriesForcedToolRound` answers before the caller builds one.
 */
export interface ForcedToolRoundInput {
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  readonly connection: Resolved<"chat">;
  readonly chatId: ChatId;
  readonly systemPrompt: string;
  readonly history: readonly ChatHistoryMessage[];
  readonly tools: readonly ChatTool[];
  /** The caller's generation params. The round runs under the chat posture: an effort left unset rides the model's
   *  default, so a caller that must not think states `effort: "none"`. `{}` states nothing. */
  readonly params: UserIntent;
  readonly signal: AbortSignal;
}

/** The Agent SDK backend's request: its wire's arm, so the backend stops compiling if its protocol's
 *  {@link CHAT_API_TRANSCRIPT} row stops saying `session`. */
export type AgentSdkChatRequest = ChatRequestOn<"agent-sdk">;
/** The openai-compat wire's request, on either of its protocols (`chat.ts` and `responses.ts` are their runners). */
export type OpenAiCompatChatRequest = ChatRequestOn<"openai-compat">;
export type GoogleChatRequest = ChatRequestOn<"google-generative-ai">;
export type AnthropicChatRequest = ChatRequestOn<"anthropic-messages">;

// Each V4 unified finish reason as the reason a turn records. Total over the SDK's union, so a reason the SDK adds
// fails `tsc` here; the vendor's raw word rides `stopReason` beside it.
const V4_FINISH_REASON = {
  stop: "stop",
  length: "length",
  "content-filter": "filter",
  "tool-calls": "tool",
  error: "other",
  // A streamed turn never folds this: the drain refuses an interrupted stream as truncated (`language-model/stream.ts`).
  interrupted: "other",
  other: "other",
} as const satisfies Readonly<Record<LanguageModelV4FinishReason["unified"], NormalizedFinishReason>>;

/** The Messages API's stop words, each as the reason a turn records: the one table the agent-sdk finish fold spreads
 *  and a router's pass-through reads. */
export const ANTHROPIC_STOP_WORDS = {
  ["end_turn"]: "stop",
  ["stop_sequence"]: "stop",
  ["max_tokens"]: "length",
  ["model_context_window_exceeded"]: "length",
  ["tool_use"]: "tool",
  refusal: "filter",
  ["pause_turn"]: "other",
} as const satisfies Readonly<Record<string, NormalizedFinishReason>>;

function isAnthropicStopWord(raw: string): raw is keyof typeof ANTHROPIC_STOP_WORDS {
  return Object.hasOwn(ANTHROPIC_STOP_WORDS, raw);
}

// A router may pass Anthropic's stop words through on an OpenAI-compatible chat route (LiteRouter does for Claude ids),
// where the SDK reads them as `other`. No wire uses these words for anything else.
export function finishReasonOfV4({ unified, raw }: LanguageModelV4FinishReason): NormalizedFinishReason {
  return unified === "other" && raw !== undefined && isAnthropicStopWord(raw) ? ANTHROPIC_STOP_WORDS[raw] : V4_FINISH_REASON[unified];
}

/** The authored chain of thought (`prefillReasoning`) has no channel on a wire without a continue row: the
 *  seed can only ride a row the model is told to extend. One home for the drop, read by every runner whose
 *  protocol models no continuation — a stated seed never vanishes silently. */
export function prefillSeedDrop(channel: string, route: string): ScrubbedWarning {
  return {
    code: WARNING_CODE.prefillReasoningDropped,
    message: quotedText(`prefill reasoning dropped: ${channel} on ${route} has no continue row to seed`, NO_PROVIDER_SECRETS),
  };
}

/** The drop when the plan stamps no continue row for the seed: the array must end on the assistant, the prefill must be
 *  allowed, and the messages must be ours. */
export const NO_STAMP_SEED_DROP: ScrubbedWarning = {
  code: WARNING_CODE.prefillReasoningDropped,
  message: ownText`prefill reasoning dropped: this turn stamps no continue row (the array must end on the assistant, the prefill must be allowed, and the messages must be ours)`,
};

/** The drop when the plan stamps a continue row and the converted messages hold no assistant row to land it on. */
export const STAMP_UNLANDED_SEED_DROP: ScrubbedWarning = {
  code: WARNING_CODE.prefillReasoningDropped,
  message: ownText`prefill reasoning dropped: the converted messages do not end on the assistant row the plan stamps`,
};

/** The result every chat backend returns. No session id — the session is backend-internal. */
export interface ChatResult {
  readonly reply: string;
  readonly textSignatures?: readonly TextSignature[] | undefined;
  /** The web sources the model cited this turn, in arrival order and WITHOUT deduplication — one URL cited for
   *  two spans is two facts, and a consumer that wants a distinct URL set collapses it itself.
   *
   *  ONE OFFSET FRAME, TWO ARRIVAL FORMS: a source part (OpenRouter's `url_citation` annotations) and a text
   *  block's `citations` (Anthropic's `text-end`) both land here, and every entry's `atChars`/`endChars` are
   *  offsets into {@link reply} — the fold adds the block's own arrival point, so a reader never has to know
   *  which wire produced an entry. Absent when the turn cited nothing. */
  readonly sources?: readonly ChatSource[] | undefined;
  readonly toolCalls?: readonly ToolCallInput[] | undefined;
  readonly reasoning: string;
  /** The model's thinking as REPLAYABLE parts, in stream order, each carrying the wire's own opaque
   *  provenance (Anthropic signature / redacted payload, OpenRouter `reasoning_details`). Distinct from
   *  `reasoning`, which is the rendered prose: these are what a tool loop must hand back. Absent on the
   *  wires that surface no per-part provenance. */
  readonly reasoningParts?: readonly ChatReasoningPart[] | undefined;
  /** The tools the provider ran inside this turn, kept verbatim for a later turn's replay. Absent when it ran none. */
  readonly providerItems?: readonly ProviderExecutedItem[] | undefined;
  /** True when the model reasoned but the trace was withheld — a REAL redacted block, never inferred from
   *  "no text but some reasoning tokens" (that shape is also an adaptive model with display off). */
  readonly reasoningRedacted: boolean;
  /** The raw upstream stop word — declared-opaque provenance for `finishReason`. */
  readonly stopReason: string | null;
  readonly terminalReason: ProviderTerminalReason | null;
  readonly finishReason: NormalizedFinishReason | null;
  readonly ttftMs: number | null;
  readonly durationApiMs: number | null;
  /** Non-null when transient API errors occurred but retries recovered the turn. */
  readonly apiErrorStatus: number | null;
  readonly numTurns: number;
  /** The provider's response id for this generation — OpenRouter's `gen-…` (the cost-settlement key), Anthropic's
   *  `msg_…` (the support handle); null where a wire reports none (agent-sdk). Opaque provenance. */
  readonly generationId?: ProviderGenerationId | null | undefined;
  /** The vendor's per-generation `system_fingerprint` — the backend's own model-mix identity for this
   *  generation, read off the raw body where the SDK's schema does not model it. `null` where the wire reports
   *  none or the route models no such field; absent on a backend that never reads one (agent-sdk). Opaque
   *  provenance: recorded, never compared. */
  readonly systemFingerprint?: string | null | undefined;
  /** The reasoning effort the wire ACTUALLY CARRIED, in the preset's vocabulary ({@link IntentEffortLevel}): `"none"` when the transport spelled thinking OFF, the wire word when it spelled a level,
   *  `null` when it spelled no effort field at all (a row with `features.effort: "none"`, a budget-mode turn, an
   *  SDK vocabulary drop, a mandatory-reasoning replay) — the model then reasoned at ITS default, which we do not
   *  know. The REQUESTED intent stays in `params`; this field is what the record stores.
   *  Read back from the options the transport built, never recomputed from the knobs. */
  readonly appliedEffort: IntentEffortLevel | null;
  readonly usage: ChatUsage;
  /** Wire-opaque facts the normalized core cannot carry (the 5m/1h cache-creation split, warm-spare, the
   *  OpenRouter upstream vendor + its pre-fee charge) — ALREADY NARROWED to the closed per-wire union
   *  `message_variants.metadata.providerMetadata` stores.
   *
   *  The narrowing happens here and not at the consumer: the SDK's bag is `Record<string, unknown>` keyed by the
   *  vendor's own name, and only the BACKEND knows which keys that vendor spells, so typing this field as the bag would
   *  push per-provider shape knowledge up into the server's compose seam. The untyped bag never leaves `backends/**`:
   *  `packages/inference/src/backends/wire/provider-metadata.ts` is its ONE reader, and what crosses this contract is a
   *  value a reader narrows by `wire` or does not compile. */
  readonly providerMetadata?: VariantProviderMetadata | undefined;
  /** The reply's tokens with their logprobs and alternatives, in order, on a turn whose knobs asked for them
   *  (`ResolvedChatKnobs.logprobs`) and whose route sent them. Absent when the turn did not ask or the route
   *  sent none. */
  readonly logprobs?: readonly TokenLogprob[] | undefined;
  /** Each listed phrase the native phrase ban cut from the reply, in cut order, as its entry spells it. Absent when the
   *  ban cut nothing or did not run. */
  readonly wordCuts?: readonly WordCut[] | undefined;
  /** Inline reply pictures — a chat model whose `output.modalities ∋ image` answered with them. */
  readonly images?: readonly GeneratedImage[] | undefined;
  readonly events: readonly ChatEvent[];
  readonly rateLimit: RateLimitSnapshot | null;
  /** The request ids the answering response's headers named, from the closed `REQUEST_ID_HEADERS` list; `null` when
   *  it named none or the wire has no HTTP response (agent-sdk, local-light). */
  readonly requestIds: RequestIds | null;
}
