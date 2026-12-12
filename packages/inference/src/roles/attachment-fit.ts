// roles/attachment-fit — what each chat route's SDK converter does with each attachment type a history file part can
// carry. The chat domain admits by it (`attachmentVerdictOf`), and the executor fits the chosen route's history to it
// (`fitAttachmentsToRoute`), so an attachment is carried, rides as text, or is withheld and reported
// (`backends/wire/chat-request-witness.ts`), never thrown. It lives outside `backends/` because the converter is
// picked by the openai-compat transport table, which no sibling backend may import.

import type { LanguageModelV4FilePart, LanguageModelV4TextPart } from "@ai-sdk/provider";
import type { CarriedOnlyAttachmentType } from "@orb/contracts/assets";
import { CARRIED_ONLY_ATTACHMENT_TYPES } from "@orb/contracts/assets";
import type { ChatApi, NativeChatApi } from "@orb/contracts/inference";
import { WIRE } from "@orb/contracts/inference";
import { transportFactsOf } from "#backends/openai-compat";
import type { AssistantContentPart, ChatHistoryMessage, ChatRequest, HistoryMediaKind, Resolved, UserContentPart } from "#contract";
import { ANTH_IMAGE_MEDIA_TYPES, carriesHistory, mediaKindOf, mediaKindOfType } from "#contract";
import { baseMediaTypeOf, isCarriedAudio, PDF_MEDIA_TYPE } from "#src/contract/chat.ts";

// What each converter does with each attachment media type a history file part can carry. The converter is the SDK
// arm that turns the part into the provider's own: it is chosen by the route's wire and api and, on `openai-compat`, by
// the row's dialect and native chat route (`openai-compat/model.ts` TRANSPORTS and `languageModelFor`), so the table is
// keyed by converter, not by route. A type the converter takes as a part rides; a text file the converter has no text
// arm for rides as the turn's own text; any other type is withheld before the converter sees it (`fitAttachmentsToRoute`)
// and reported under its kind's drop code, never thrown. The chat domain admits an attachment only where the capability
// states its kind AND the leading route's converter takes its type (`attachmentVerdictOf`), except a text file, which
// any generation model reads and so rides as text where `file` is not stated; the executor applies the same
// verdicts again for the route the selector chose, which can differ on a row with several routes.

// What a converter does with one attachment type: rides as a part, rides as the turn's text, or is withheld.
const ATTACHMENT_VERDICTS = ["carried", "as-text", "withheld"] as const;
export type AttachmentVerdict = (typeof ATTACHMENT_VERDICTS)[number];

const MEDIA_CONVERTERS = ["openai-compatible", "openai-chat", "openai-responses", "ollama-native", "anthropic", "google", "agent-runtime"] as const;
type MediaConverter = (typeof MEDIA_CONVERTERS)[number];

const PLAIN_TEXT = "text/plain";
const TEXT_TOP_LEVEL = "text/";

// A part a converter does not carry as it is: a file is turned into a text part, which every converter takes, and any
// other kind is withheld.
const UNCARRIED_VERDICT = {
  image: "withheld",
  video: "withheld",
  audio: "withheld",
  file: "as-text",
} as const satisfies Readonly<Record<HistoryMediaKind, AttachmentVerdict>>;

// The agent runtime takes a picture as an image block and renders every other kind as its marker.
const AGENT_RUNTIME_VERDICT = {
  image: "carried",
  video: "withheld",
  audio: "withheld",
  file: "withheld",
} as const satisfies Readonly<Record<HistoryMediaKind, AttachmentVerdict>>;

// The per-type verdict of each converter, from its own source (each cite names the package and its arm). A text file
// rides `as-text` where the converter would refuse it: the executor turns it into a text part, which every one takes.
const CONVERTER_TAKES = {
  // `@ai-sdk/openai-compatible` dist `convertToOpenAICompatibleContentPart`: an image or a video by URL or data,
  // a WAV or MP3 recording (`getAudioFormat`), a PDF, and any text type as a text part; every other type throws.
  "openai-compatible": (type, kind) => ((kind === "audio" ? isCarriedAudio(type) : true) ? "carried" : "withheld"),
  // `@ai-sdk/openai` dist `convertToOpenAIChatMessages`, the user file arm: an image, a WAV or MP3 recording and
  // a PDF; a video, any other recording and any text type throw `UnsupportedFunctionalityError`.
  "openai-chat": (type, kind) => {
    if (kind === "image" || type === PDF_MEDIA_TYPE || isCarriedAudio(type)) {
      return "carried";
    }
    return UNCARRIED_VERDICT[kind];
  },
  // `@ai-sdk/openai` dist `convertToOpenAIResponsesInput`, the user file arm: an `input_image`, or an
  // `input_file` that must be a PDF (`passThroughUnsupportedFiles` is never set here); any other type throws.
  "openai-responses": (type, kind) => {
    if (kind === "image" || type === PDF_MEDIA_TYPE) {
      return "carried";
    }
    return UNCARRIED_VERDICT[kind];
  },
  // The compatible converter first, then `ollama-native.ts` `contentOf`, which keeps only the text parts and the
  // `image_url` parts: a text file is a text part by then, and every other part would vanish without a word.
  "ollama-native": (type, kind) => (kind === "image" || (kind === "file" && type !== PDF_MEDIA_TYPE) ? "carried" : "withheld"),
  // `@ai-sdk/anthropic` dist, the user file arm: an image block of any `image/*` type, or a document of a PDF or
  // `text/plain`; any other type throws `media type:`. The Messages API answers 400 to a picture outside
  // `ANTH_IMAGE_MEDIA_TYPES` (`docs/law/anthropic-api-surface-replies.md`, Multimodal input, documents and citations), so only those ride.
  anthropic: (type, kind) => {
    if (kind === "image" ? ANTH_IMAGE_MEDIA_TYPES.some((accepted) => accepted === type) : type === PDF_MEDIA_TYPE || type === PLAIN_TEXT) {
      return "carried";
    }
    return UNCARRIED_VERDICT[kind];
  },
  // `@ai-sdk/google` dist `convertToGoogleMessages`, the user file arm: every data part rides as `inlineData`
  // under its own media type.
  google: () => "carried",
  // The runtime takes a user turn's pictures as image blocks, beside the prompt (`promptImages`) or in the session seed;
  // the projection renders any other file part as its marker and names its kind on `withheldAttachments`
  // (`agent-sdk/turn-input.ts`), so only a picture reaches the model.
  "agent-runtime": (_type, kind) => AGENT_RUNTIME_VERDICT[kind],
} as const satisfies Readonly<Record<MediaConverter, (type: string, kind: HistoryMediaKind) => AttachmentVerdict>>;

// The converter that reads a native chat route's parts after the compatible one; `null` leaves the transport's own.
const NATIVE_CHAT_CONVERTER = {
  ollama: "ollama-native",
  none: null,
} as const satisfies Readonly<Record<NativeChatApi, MediaConverter | null>>;

type OpenAiCompatRoute = Pick<Resolved, "wire" | "dialect" | "features">;

// The converter each api reads an openai-compat route's parts through; `null` for an api this wire does not speak.
// The chat api's transport package, picked by the row, is the one whose converter reads its parts.
const OPENAI_COMPAT_API_CONVERTER = {
  "chat-completions": (route) =>
    NATIVE_CHAT_CONVERTER[route.features.nativeChat] ?? (transportFactsOf(route).chatOptions === "openai" ? "openai-chat" : "openai-compatible"),
  responses: () => "openai-responses",
  "agent-sdk": null,
  "anthropic-messages": null,
  "google-generative-ai": null,
} as const satisfies Readonly<Record<ChatApi, ((route: OpenAiCompatRoute) => MediaConverter) | null>>;

// The converter a route's history parts go through.
function converterOf(route: OpenAiCompatRoute, api: ChatApi): MediaConverter | null {
  switch (route.wire) {
    case WIRE.openaiCompat:
      return OPENAI_COMPAT_API_CONVERTER[api]?.(route) ?? null;
    case WIRE.anthropicMessages:
      return "anthropic";
    case WIRE.googleGenerativeAi:
      return "google";
    case WIRE.agentSdk:
      return "agent-runtime";
    case WIRE.localLight:
      return null;
    default:
      return route.wire satisfies never;
  }
}

// The key each converter reads a file reference's id under (`resolveProviderReference` on the converter's provider
// name): the compatible package names it by the factory's `name`, the connection's provider id; the OpenAI, Anthropic
// and Google factories keep their default names. The native Ollama body keeps no file part, and the runtime's prompt
// holds text and pictures, so neither carries a reference.
const REFERENCE_KEY = {
  "openai-compatible": (route) => route.providerId,
  "openai-chat": () => "openai",
  "openai-responses": () => "openai",
  "ollama-native": () => null,
  anthropic: () => "anthropic",
  google: () => "google",
  "agent-runtime": () => null,
} as const satisfies Readonly<Record<MediaConverter, (route: Pick<Resolved, "providerId">) => string | null>>;

/** The key a file reference's id rides under on this route's converter; `null` where the converter reads none. */
export function fileReferenceKeyOf(route: Pick<Resolved, "wire" | "dialect" | "features" | "providerId">, api: ChatApi): string | null {
  const converter = converterOf(route, api);
  return converter === null ? null : REFERENCE_KEY[converter](route);
}

// A text file is read as text by any generation model, so one a model states no `file` input for still rides, as the
// turn's own text, wherever the converter has a text arm or a part for it.
function textForAnyModel(type: string, converted: AttachmentVerdict): AttachmentVerdict {
  return type.startsWith(TEXT_TOP_LEVEL) && converted !== "withheld" ? "as-text" : "withheld";
}

/** What a turn on this connection's leading route does with an attachment of this media type: withheld when the
 *  route's converter takes no such part, or when the capability does not state its kind and it is not a text file. */
export function attachmentVerdictOf(connection: Pick<Resolved, "wire" | "api" | "dialect" | "features" | "capability">, mediaType: string): AttachmentVerdict {
  const kind = mediaKindOfType(mediaType);
  const converter = connection.api === null ? null : converterOf(connection, connection.api);
  if (kind === null || converter === null || connection.capability.kind !== "generation") {
    return "withheld";
  }
  const type = baseMediaTypeOf(mediaType);
  const converted = CONVERTER_TAKES[converter](type, kind);
  return connection.capability.generation.input.includes(kind) ? converted : textForAnyModel(type, converted);
}

/** The attachment types a composer offers beside pictures and video that a turn on this connection sends. */
export function attachableTypesOf(connection: Pick<Resolved, "wire" | "api" | "dialect" | "features" | "capability">): CarriedOnlyAttachmentType[] {
  return CARRIED_ONLY_ATTACHMENT_TYPES.filter((type) => attachmentVerdictOf(connection, type) !== "withheld");
}

const TEXT_DECODER = new TextDecoder();

// A file part's bytes as text: the data URL payload the chat domain resolves, or inline bytes.
function partText(part: LanguageModelV4FilePart): string | null {
  if (part.data.type !== "data") {
    return null;
  }
  const { data } = part.data;
  return typeof data === "string" ? TEXT_DECODER.decode(Buffer.from(data, "base64")) : TEXT_DECODER.decode(data);
}

/** The request with every history attachment its chosen route's converter would refuse handled the way that converter
 *  allows: a text file the converter has no text arm for rides as a text part, and any other is withheld, its kind
 *  recorded on `withheldAttachments` so the runner reports it. A route the selector moved the turn to can take less than
 *  the leading route the chat domain admitted for, and a refused part must never fail the turn. */
export function fitAttachmentsToRoute(req: ChatRequest): ChatRequest {
  if (!carriesHistory(req)) {
    return req;
  }
  const converter = converterOf(req.connection, req.connection.api);
  if (converter === null) {
    return req;
  }
  const { capability } = req.connection;
  const statesFile = capability.kind === "generation" && capability.generation.input.includes("file");
  // A part with no media kind is not an attachment, and rides as it is. A text file the model states no `file` input
  // for rides as text, as the chat domain admitted it.
  const verdictOf = (part: LanguageModelV4FilePart): AttachmentVerdict => {
    const kind = mediaKindOf(part);
    if (kind === null) {
      return "carried";
    }
    const type = baseMediaTypeOf(part.mediaType);
    const converted = CONVERTER_TAKES[converter](type, kind);
    return kind === "file" && !statesFile ? textForAnyModel(type, converted) : converted;
  };
  const refused = req.history.some(
    (row) => (row.role === "user" || row.role === "assistant") && row.content.some((part) => part.type === "file" && verdictOf(part) !== "carried"),
  );
  if (!refused) {
    return req;
  }
  const withheld = new Set<HistoryMediaKind>();
  // A part the converter takes stays; a text file it has no arm for becomes its text; any other attachment leaves.
  const fitPart = (part: LanguageModelV4FilePart): (LanguageModelV4FilePart | LanguageModelV4TextPart)[] => {
    const verdict = verdictOf(part);
    const kind = mediaKindOf(part);
    if (verdict === "carried" || kind === null) {
      return [part];
    }
    const text = verdict === "as-text" ? partText(part) : null;
    if (text !== null) {
      return [{ type: "text", text }];
    }
    withheld.add(kind);
    return [];
  };
  const history = req.history.map((row): ChatHistoryMessage => {
    switch (row.role) {
      case "user":
        return { ...row, content: row.content.flatMap((part): UserContentPart[] => (part.type === "file" ? fitPart(part) : [part])) };
      case "assistant":
        return { ...row, content: row.content.flatMap((part): AssistantContentPart[] => (part.type === "file" ? fitPart(part) : [part])) };
      case "system":
      case "tool":
        return row;
      default:
        return row satisfies never;
    }
  });
  return { ...req, history, ...(withheld.size === 0 ? {} : { withheldAttachments: [...withheld] }) };
}
