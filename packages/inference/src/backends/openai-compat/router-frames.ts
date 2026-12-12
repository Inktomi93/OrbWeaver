// The ROUTER FRAMES a router's chat body carries that the compatible SDK's response schema strips: the replayable
// `reasoning_details` list, generated `images` and `url_citation` `annotations` on a delta or a message, and the
// upstream `provider` a reply names. A route whose factory is the router transport (`model.ts`) wraps its model in this
// middleware. Each frame is read off the SDK's raw chunk (stream) or raw body (generate) and becomes the V4 part the
// fold already reads: a `reasoning-end` and `tool-call` carrying the details under the router's metadata key, a `file`
// per image, a `source` per citation with its span in the same bag.
//
// The next leg's replay goes the other way: the details a stored reasoning or tool-call part carries ride the assistant
// message as `reasoning_details`, through the compatible converter's message-level metadata (`openaiCompatible`).
//
// The router streams one reasoning entry across many deltas, its signature on the last (`docs/law/openrouter-api-surface.md`,
// the `or-details-stream` probe), so a `reasoning.text` or `reasoning.summary` delta extends the entry before it of the
// same type and any other type is its own entry. A replayed `reasoning.text` entry of a signing format (Anthropic, Gemini) with no
// signature is dropped, because the upstream refuses an unsigned one.
//
// A member these frames cannot read is witnessed, never dropped quietly: an annotation that is not a
// `url_citation` (the file-parser plugin's `file`), an image item that does not parse, a detail with no `type`.
// `unreadRouterMembers` names each one; the raw tap witnesses them on a stream (`raw-tap.ts`), and this
// middleware on a generated body.

import type { JSONObject, LanguageModelV4Content, LanguageModelV4Prompt, LanguageModelV4StreamPart, SharedV4ProviderMetadata } from "@ai-sdk/provider";
import type { RouteKey } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { jsonObjectSchema } from "@orb/kit/json";
import type { LanguageModelMiddleware } from "ai";
import { z } from "zod";
import type { WitnessKind } from "#backends/wire";
import { unmodelledWarnings, witnessBook } from "#backends/wire";
import type { ProviderScrubSet, ScrubbedWarning } from "#contract";
import type { RouterFramesBag } from "#src/contract/wire.ts";
import type { RouterCitationKey } from "#src/contract/wire-vocabulary.ts";
import { CHAT_PART_TYPE, PART_PROVENANCE_KEY, PNG_MEDIA_TYPE, PROVIDER_OPTIONS_KEY, parseDataUrl, ROUTER_CITATION_KEY } from "#src/contract/wire-vocabulary.ts";

const ROUTER_KEY = PROVIDER_OPTIONS_KEY.openrouter;
const DETAILS_KEY = PART_PROVENANCE_KEY.reasoningDetails;
// The assistant-message field the router reads a replayed turn's reasoning text from.
const REASONING_KEY = "reasoning";
// The compatible converter's fixed message-metadata key (`getOpenAIMetadata` in `@ai-sdk/openai-compatible`).
const COMPATIBLE_MESSAGE_KEY = "openaiCompatible";
const TEXT_DETAIL = "reasoning.text";
const SUMMARY_DETAIL = "reasoning.summary";
// The `reasoning_details[].format` values the router reports (`docs/law/openrouter-api-surface.md`: `anthropic-claude-v1`,
// `openai-responses-v1`, `unknown`), and whether a text detail of each is refused upstream unless signed. A format outside
// the table reads as signing, so a new signing format never replays an unsigned entry, and its detail is witnessed.
const REASONING_DETAIL_FORMATS = ["anthropic-claude-v1", "google-gemini-v1", "openai-responses-v1", "unknown"] as const;
type ReasoningDetailFormat = (typeof REASONING_DETAIL_FORMATS)[number];
const DETAIL_FORMAT_SIGNS = {
  "anthropic-claude-v1": true,
  "google-gemini-v1": true,
  "openai-responses-v1": false,
  unknown: false,
} as const satisfies Record<ReasoningDetailFormat, boolean>;

// A detail's stated format, `null` when it names one outside the table; one that names none is undefined.
function detailFormatOf(detail: Readonly<Record<string, unknown>>): ReasoningDetailFormat | null | undefined {
  const format = detail["format"];
  return format === undefined ? undefined : (REASONING_DETAIL_FORMATS.find((known) => known === format) ?? null);
}

// Whether a text detail must carry its signature to replay: a signing format, an unlisted one, or none stated.
function needsSignature(detail: Readonly<Record<string, unknown>>): boolean {
  const format = detailFormatOf(detail);
  return format === undefined || format === null || DETAIL_FORMAT_SIGNS[format];
}
const URL_CITATION = "url_citation";
// The id of the reasoning block this middleware opens for details that arrived with no reasoning text.
const DETAILS_BLOCK_ID = "router-reasoning-details";

const detailSchema = z.looseObject({ type: z.string() });
type Detail = z.infer<typeof detailSchema>;

const imageSchema = z.looseObject({ type: z.literal(CHAT_PART_TYPE.imageUrl), [CHAT_PART_TYPE.imageUrl]: z.looseObject({ url: z.string() }) });
const citationSchema = z.looseObject({
  type: z.literal(URL_CITATION),
  [URL_CITATION]: z.looseObject({
    url: z.string(),
    title: z.string().optional(),
    content: z.string().optional(),
    ["start_index"]: z.number().optional(),
    ["end_index"]: z.number().optional(),
  }),
});

// The router's own fields on a delta or a message. A member that does not parse is read past here and named by
// `unreadRouterMembers`.
const framesSchema = z.looseObject({
  ["reasoning_details"]: z.array(z.unknown()).nullish().catch(null),
  images: z.array(z.unknown()).nullish().catch(null),
  annotations: z.array(z.unknown()).nullish().catch(null),
});
type Frames = z.infer<typeof framesSchema>;

const chunkSchema = z.looseObject({
  provider: z.string().nullish().catch(null),
  choices: z
    .array(z.looseObject({ delta: framesSchema.nullish().catch(null) }))
    .nullish()
    .catch(null),
});
const bodySchema = z.looseObject({
  provider: z.string().nullish().catch(null),
  choices: z
    .array(z.looseObject({ message: framesSchema.nullish().catch(null) }))
    .nullish()
    .catch(null),
});

// The list's members that parse as details; every other member is witnessed.
function detailsOf(values: readonly unknown[] | null | undefined): Detail[] {
  return (values ?? []).flatMap((value) => {
    const detail = detailSchema.safeParse(value);
    return detail.success ? [detail.data] : [];
  });
}

// A detail as the SDK's JSON: every one came off parsed JSON text.
function asJson(value: Detail): JSONObject {
  return jsonObjectSchema.parse(value);
}

// Extend the running list with one delta's details, the router client's way.
function accumulate(into: Detail[], deltas: readonly Detail[]): void {
  for (const detail of deltas) {
    const last = into.at(-1);
    if (detail.type === TEXT_DETAIL && last?.type === TEXT_DETAIL) {
      into[into.length - 1] = {
        ...last,
        text: `${stringOf(last["text"])}${stringOf(detail["text"])}`,
        signature: last["signature"] ?? detail["signature"],
        format: last["format"] ?? detail["format"],
      };
    } else if (detail.type === SUMMARY_DETAIL && last?.type === SUMMARY_DETAIL) {
      into[into.length - 1] = { ...last, summary: `${stringOf(last["summary"])}${stringOf(detail["summary"])}`, format: last["format"] ?? detail["format"] };
    } else {
      into.push({ ...detail });
    }
  }
}

function stringOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

// The reader of the bag these frames file under the router's key, which every producer below types as
// `RouterFramesBag`. A member added to the bag type fails `tsc` here until the reader states it.
const routerFramesBagSchema = z.looseObject({
  [DETAILS_KEY]: z.array(detailSchema).optional(),
  provider: z.string().optional(),
} satisfies Record<keyof RouterFramesBag, z.ZodType>);

function routerMetadata(bag: RouterFramesBag): SharedV4ProviderMetadata {
  return { [ROUTER_KEY]: { ...bag } };
}

function withRouterBag(metadata: SharedV4ProviderMetadata | undefined, bag: RouterFramesBag): SharedV4ProviderMetadata {
  return { ...metadata, [ROUTER_KEY]: { ...metadata?.[ROUTER_KEY], ...bag } };
}

function detailsBag(details: readonly Detail[]): RouterFramesBag {
  return { [DETAILS_KEY]: details.map(asJson) };
}

// One image frame as the file part the fold reads: bytes from a data URL, else the URL itself.
function imagePart(value: unknown): Extract<LanguageModelV4Content, { readonly type: "file" }> | null {
  const image = imageSchema.safeParse(value);
  if (!image.success) {
    return null;
  }
  const url = image.data[CHAT_PART_TYPE.imageUrl].url;
  const inline = parseDataUrl(url);
  if (inline !== null) {
    return { type: "file", mediaType: inline.mime, data: { type: "data", data: inline.data } };
  }
  const parsed = URL.parse(url);
  return parsed === null ? null : { type: "file", mediaType: PNG_MEDIA_TYPE, data: { type: "url", url: parsed } };
}

// One citation frame as the source part the fold reads, its span and passage in the router's bag.
function sourcePart(value: unknown, id: string): Extract<LanguageModelV4Content, { readonly type: "source" }> | null {
  const citation = citationSchema.safeParse(value);
  if (!citation.success) {
    return null;
  }
  const cited = citation.data[URL_CITATION];
  // A field the frame did not carry is null, which the source reader reads as absent.
  const bag = {
    [ROUTER_CITATION_KEY.startIndex]: cited["start_index"] ?? null,
    [ROUTER_CITATION_KEY.endIndex]: cited["end_index"] ?? null,
    [ROUTER_CITATION_KEY.content]: cited.content ?? null,
  } satisfies Record<RouterCitationKey, string | number | null>;
  return {
    type: "source",
    sourceType: "url",
    id,
    url: cited.url,
    ...(cited.title === undefined ? {} : { title: cited.title }),
    providerMetadata: { [ROUTER_KEY]: bag },
  };
}

// The parts one delta's or message's images and citations become, numbering citations from `firstSource`.
function contentOf(frames: Frames | null | undefined, firstSource: number): Extract<LanguageModelV4Content, { readonly type: "file" | "source" }>[] {
  const images = (frames?.images ?? []).flatMap((value) => imagePart(value) ?? []);
  const sources = (frames?.annotations ?? []).flatMap((value, index) => sourcePart(value, `router-source-${firstSource + index}`) ?? []);
  return [...images, ...sources];
}

const ROUTER_FRAME_KEYS = ["reasoning_details", "images", "annotations"] as const;
type RouterFrameKey = (typeof ROUTER_FRAME_KEYS)[number];

// The witness kind of a member each frame list carries.
const ROUTER_FRAME_MEMBER_KINDS = {
  ["reasoning_details"]: "reasoning detail",
  images: "image item",
  annotations: "annotation type",
} as const satisfies Record<RouterFrameKey, WitnessKind>;

// Whether the frames read a member, per key. Total over the keys, so a new key needs its reader.
const ROUTER_FRAME_READS: Readonly<Record<RouterFrameKey, (member: unknown) => boolean>> = {
  ["reasoning_details"]: (member) => {
    const parsed = detailSchema.safeParse(member);
    return parsed.success && detailFormatOf(parsed.data) !== null;
  },
  images: (member) => imagePart(member) !== null,
  annotations: (member) => sourcePart(member, "") !== null,
};

function memberName(member: unknown): string {
  const type = isPlainObject(member) ? member["type"] : undefined;
  return typeof type === "string" ? type : "untyped";
}

/** What a delta's or a message's `key` carried that these frames do not read, by witness kind and member type: each
 *  unread member of a frame list, or the key itself when it is no frame list or not a list. An absent value is nothing. */
export function unreadRouterMembers(key: string, value: unknown): readonly { readonly kind: WitnessKind; readonly name: string }[] {
  if (value === null || value === undefined) {
    return [];
  }
  const frameKey = ROUTER_FRAME_KEYS.find((each) => each === key);
  if (frameKey === undefined || !Array.isArray(value)) {
    return [{ kind: "delta key", name: key }];
  }
  const reads = ROUTER_FRAME_READS[frameKey];
  return value.flatMap((member: unknown) => (reads(member) ? [] : [{ kind: ROUTER_FRAME_MEMBER_KINDS[frameKey], name: memberName(member) }]));
}

const generatedMessageSchema = z.looseObject({
  choices: z
    .array(z.looseObject({ message: z.record(z.string(), z.unknown()).nullish() }))
    .nullish()
    .catch(null),
});

// The unmodelled-field warnings a generated body's first message earns for the frame members it carried unread.
function generatedWitnesses(body: unknown, route: RouteKey, secrets: ProviderScrubSet): ScrubbedWarning[] {
  const parsed = generatedMessageSchema.safeParse(body);
  const message = parsed.success ? parsed.data.choices?.[0]?.message : undefined;
  const book = witnessBook();
  for (const key of ROUTER_FRAME_KEYS) {
    for (const thing of unreadRouterMembers(key, message?.[key])) {
      book.add(thing.kind, thing.name);
    }
  }
  return unmodelledWarnings(book.report(), route, secrets);
}

function upstreamBag(provider: string | null | undefined): RouterFramesBag {
  return provider === null || provider === undefined ? {} : { provider };
}

// What one stream has read so far.
interface StreamState {
  readonly details: Detail[];
  carried: boolean;
  sources: number;
  provider: string | null | undefined;
}

// The parts one raw chunk adds after itself.
function rawFrames(state: StreamState, rawValue: unknown): LanguageModelV4StreamPart[] {
  const chunk = chunkSchema.safeParse(rawValue);
  if (!chunk.success) {
    return [];
  }
  state.provider = chunk.data.provider ?? state.provider;
  return (chunk.data.choices ?? []).flatMap((choice) => {
    accumulate(state.details, detailsOf(choice.delta?.reasoning_details));
    const parts = contentOf(choice.delta, state.sources);
    state.sources += parts.filter((each) => each.type === "source").length;
    return parts;
  });
}

// The finish part, behind a block of its own for details that arrived with no reasoning text (an encrypted block),
// so they still replay.
function finishFrames(state: StreamState, part: Extract<LanguageModelV4StreamPart, { readonly type: "finish" }>): LanguageModelV4StreamPart[] {
  const opened: LanguageModelV4StreamPart[] =
    state.details.length > 0 && !state.carried
      ? [
          { type: "reasoning-start", id: DETAILS_BLOCK_ID },
          { type: "reasoning-end", id: DETAILS_BLOCK_ID, providerMetadata: routerMetadata(detailsBag(state.details)) },
        ]
      : [];
  return [...opened, { ...part, providerMetadata: withRouterBag(part.providerMetadata, upstreamBag(state.provider)) }];
}

// What one part becomes. Only a raw chunk, a reasoning end, a tool call and the finish change; every other part
// passes as it came.
function framesOf(state: StreamState, part: LanguageModelV4StreamPart): LanguageModelV4StreamPart[] {
  switch (part.type) {
    case "raw":
      return [part, ...rawFrames(state, part.rawValue)];
    case "finish":
      return finishFrames(state, part);
    case "reasoning-end":
    case "tool-call": {
      if (state.details.length === 0) {
        return [part];
      }
      state.carried = state.carried || part.type === "reasoning-end";
      return [{ ...part, providerMetadata: withRouterBag(part.providerMetadata, detailsBag(state.details)) }];
    }
    case "stream-start":
    case "response-metadata":
    case "text-start":
    case "text-delta":
    case "text-end":
    case "reasoning-start":
    case "reasoning-delta":
    case "reasoning-file":
    case "tool-input-start":
    case "tool-input-delta":
    case "tool-input-end":
    case "tool-result":
    case "tool-approval-request":
    case "file":
    case "source":
    case "custom":
    case "ping":
    case "error":
      return [part];
    default:
      return part satisfies never;
  }
}

// The stream with the router's frames turned into parts.
function routerStream(stream: ReadableStream<LanguageModelV4StreamPart>): ReadableStream<LanguageModelV4StreamPart> {
  const state: StreamState = { details: [], carried: false, sources: 0, provider: undefined };
  return stream.pipeThrough(
    new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
      transform: (part, controller): void => {
        for (const each of framesOf(state, part)) {
          controller.enqueue(each);
        }
      },
    }),
  );
}

// The generated content with the router's frames read off the raw body.
function routerContent(
  content: readonly LanguageModelV4Content[],
  body: unknown,
): { readonly content: LanguageModelV4Content[]; readonly provider: string | null | undefined } {
  const parsed = bodySchema.safeParse(body);
  const message = parsed.success ? parsed.data.choices?.[0]?.message : undefined;
  const details: Detail[] = [];
  accumulate(details, detailsOf(message?.reasoning_details));
  const bag = detailsBag(details);
  const carried = content.map(
    (part): LanguageModelV4Content =>
      details.length > 0 && (part.type === "reasoning" || part.type === "tool-call")
        ? { ...part, providerMetadata: withRouterBag(part.providerMetadata, bag) }
        : part,
  );
  const opened =
    details.length > 0 && !content.some((part) => part.type === "reasoning")
      ? [{ type: "reasoning" as const, text: "", providerMetadata: routerMetadata(bag) }]
      : [];
  return { content: [...opened, ...carried, ...contentOf(message, 0)], provider: parsed.success ? parsed.data.provider : undefined };
}

// The details a stored assistant message replays: its first reasoning part's, else its first tool call's.
function replayedDetails(content: Extract<LanguageModelV4Prompt[number], { readonly role: "assistant" }>["content"]): readonly Detail[] | undefined {
  for (const kind of ["reasoning", "tool-call"] as const) {
    for (const part of content) {
      const parsed = part.type === kind ? routerFramesBagSchema.safeParse(part.providerOptions?.[ROUTER_KEY]) : undefined;
      const stored = parsed?.success === true ? parsed.data[DETAILS_KEY] : undefined;
      if (stored !== undefined && stored.length > 0) {
        return stored;
      }
    }
  }
  return undefined;
}

// An unsigned text detail of a signing format is refused upstream, so it never replays.
function replayable(detail: Detail): boolean {
  return detail.type !== TEXT_DETAIL || !needsSignature(detail) || detail["signature"] !== undefined;
}

// The prompt with each assistant message spelled as the router reads a replayed turn: its reasoning text as
// `reasoning` and the details its parts stored as `reasoning_details`, both message-level metadata. The compatible
// converter would spell the text `reasoning_content`, which the router does not read, so the reasoning parts leave the
// content.
function withReplayedDetails(prompt: LanguageModelV4Prompt): LanguageModelV4Prompt {
  return prompt.map((message) => {
    if (message.role !== "assistant") {
      return message;
    }
    const details = (replayedDetails(message.content) ?? []).filter(replayable);
    const text = message.content.flatMap((part) => (part.type === "reasoning" ? [part.text] : [])).join("");
    if (details.length === 0 && !message.content.some((part) => part.type === "reasoning")) {
      return message;
    }
    const own: JSONObject = message.providerOptions?.[COMPATIBLE_MESSAGE_KEY] ?? {};
    const replay: JSONObject = {
      ...own,
      ...(text === "" ? {} : { [REASONING_KEY]: text }),
      ...(details.length === 0 ? {} : { [DETAILS_KEY]: details.map(asJson) }),
    };
    return {
      ...message,
      content: message.content.filter((part) => part.type !== "reasoning"),
      providerOptions: { ...message.providerOptions, [COMPATIBLE_MESSAGE_KEY]: replay },
    };
  });
}

/** The middleware a router route's chat model is wrapped in. A generated body's unread frame members are warned into
 *  the call's `warnings` sink; a stream's are the raw tap's to witness. */
export function routerFramesMiddleware(sink: {
  readonly route: RouteKey;
  readonly secrets: ProviderScrubSet;
  readonly warnings: ScrubbedWarning[];
}): LanguageModelMiddleware {
  const middleware: LanguageModelMiddleware = {
    specificationVersion: "v4",
    transformParams: ({ params }) => Promise.resolve({ ...params, prompt: withReplayedDetails(params.prompt) }),
    wrapStream: async ({ doStream }) => {
      const result = await doStream();
      return { ...result, stream: routerStream(result.stream) };
    },
    wrapGenerate: async ({ doGenerate }) => {
      const result = await doGenerate();
      const read = routerContent(result.content, result.response?.body);
      sink.warnings.push(...generatedWitnesses(result.response?.body, sink.route, sink.secrets));
      return { ...result, content: read.content, providerMetadata: withRouterBag(result.providerMetadata, upstreamBag(read.provider)) };
    },
  };
  return middleware;
}
