// The V4 stream reducer: the one fold from `LanguageModelV4StreamPart` into what a turn needs: the reply, the reasoning,
// the assembled tool calls, the tools the provider ran itself (kept apart, never ours to run), any generated images, the
// sources the model cited, the raw and unified finish reason, the nested usage and the provider metadata off the `finish`
// part. Every hosted wire drives it through a V4 `doStream`. `onText` and `onReasoning` fire per delta, and the caller
// marks the retry committed on the first one; `onPart` fires on every part (the idle-timer reset).
// A stream that ends without a `finish` part, or with one the provider synthesized on flush rather than read off the wire
// (`isSynthesizedFinish`), is a truncated turn and fails closed, never an empty success. An `error` part is re-thrown for
// the caller's classifier, except the openai-compatible chat SDK's own "Response stream ended without a finish reason."
// sentinel: that sentence is its missing-finish verdict, raised as an error part on flush, and is typed `truncated` here.
// A tool-input triple is dropped by contract (the terminal `tool-call` part is mandatory), and a stream that opens one and
// never sends that call fails closed by the same rule. A text or reasoning block the stream opens is the same shape: the
// paired `*-end` part closes it, and a stream that leaves one open fails closed rather than committing the prose around a
// block the provider never finished. A `length` finish exempts both: the cap is why the block or call has no end, so the
// drain keeps what arrived and hands the cut calls to the caller.

import type {
  JSONObject,
  LanguageModelV4File,
  LanguageModelV4FinishReason,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
  SharedV4ProviderMetadata,
  SharedV4Warning,
} from "@ai-sdk/provider";
import { InvalidResponseDataError } from "@ai-sdk/provider";
import type { ChatReasoningPart, ChatSource, ProviderExecutedItem, ReasoningPartMeta, ResponsesItemId } from "@orb/contracts/chat";
import { providerExecutedItemSchema, responsesItemIdSchema, toolCallIdSchema } from "@orb/contracts/chat";
import type { ProviderGenerationId } from "@orb/contracts/inference";
import { providerGenerationIdSchema } from "@orb/contracts/inference";
import { HTTP_STATUS_CLASS, HTTP_STATUS_MAX } from "@orb/kit/http-status";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema, parseJsonText } from "@orb/kit/json";
import { z } from "zod";
import { classifyHttpStatus, scrubbedError, scrubbedText } from "#backends/http";
import type { CutToolCall, DrainCallbacks, StreamDrain, WitnessBook, WitnessKind } from "#backends/wire";
import type { GeneratedImage, ProviderErrorClass, ProviderScrubSet, ScrubbedText, ToolCallInput } from "#contract";
import { mediaKindOfType, ownText, ProviderError } from "#contract";
import { assertNever } from "#src/contract/errors.ts";
import { BASE64, CONTENT_FILTER_FINISH, PART_PROVENANCE_KEY, PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";

// An OpenAI-compatible error frame's payload (NanoGPT's Error Handling page: `{status, message, code}`).
const errorPartStatusSchema = z.looseObject({ status: z.number().int().min(HTTP_STATUS_CLASS.clientError).max(HTTP_STATUS_MAX) });

// The openai-compatible SDK's chat `flush` raises this as an error part (an `InvalidResponseDataError`) when the body
// closed before any chunk carried a `finish_reason`. The SDK emits it before its synthesized finish part, so the fold sees
// the error first; without this arm the raw SDK Error escapes to the HTTP classifier, which has no status to read and
// floors it to `unknown` (non-retryable) on a cut it can name. The sentence is the SDK's, and the scripted plain-dialect
// case in `tests/inference/conformance/streaming-completion.suite.int.test.ts` pins it, so an SDK rewording fails there
// instead of silently re-flooring every cut. No other wire emits this name and sentence: provider words arrive as plain
// JSON payloads, and Anthropic's own `InvalidResponseDataError` is a message-sequence violation.
const STREAM_ENDED_WITHOUT_FINISH = "Response stream ended without a finish reason.";
/** The cut's sentence when the fold itself finds no finish part, `label` and a closing note around it. */
export const STREAM_CUT_WITHOUT_FINISH_PART = "the stream ended without a finish part";
const INTERRUPTED_FINISH = "interrupted" satisfies LanguageModelV4FinishReason["unified"];
const LENGTH_FINISH = "length" satisfies LanguageModelV4FinishReason["unified"];

function isStreamEndedError(error: Error): boolean {
  return InvalidResponseDataError.isInstance(error) && error.message === STREAM_ENDED_WITHOUT_FINISH;
}

// The router's span keys under `providerMetadata.openrouter`, filed from the response's `url_citation` annotation by
// `packages/inference/src/backends/openai-compat/router-frames.ts`. A zero-width span and an empty string both read as
// "the wire supplied none".
const START_INDEX_KEY = "startIndex";
const END_INDEX_KEY = "endIndex";
const SOURCE_CONTENT_KEY = "content";

// One reasoning block under construction: its text so far and whichever wire provenance has arrived. The provenance and
// the text arrive on different parts and in wire-specific order: Anthropic puts the `signature` on a trailing zero-length
// `reasoning-delta` and the `redactedData` on `reasoning-start`; OpenRouter puts the whole accumulated `reasoning_details`
// list on `reasoning-end`. Keying by the SDK's part `id` keeps each block's provenance with its own text.
interface ReasoningAcc {
  text: string;
  signature: string | undefined;
  thoughtSignature: string | undefined;
  redactedData: string | undefined;
  reasoningDetails: readonly JsonValue[] | undefined;
  /** The Responses item the block belongs to, and that item's encrypted content once the vendor sent it. */
  itemId: ResponsesItemId | undefined;
  encryptedContent: string | undefined;
}

// One text block under construction: its text so far, its thought signature, and where it opened in `acc.reply`. The
// arrival point is the origin a block-relative citation index is measured from, and only the fold sees text blocks and
// citations interleaved in stream order.
interface TextBlockAcc {
  text: string;
  thoughtSignature: string | undefined;
  atChars: number;
}

// Which member of the SDK's stream union the fold hands to which stage. Total over `LanguageModelV4StreamPart["type"]`:
// a part type a newer provider SDK adds fails `satisfies` here until it is mapped by the fold (`content`), folded for its
// warnings and finish (`control`), held for a mandatory terminal (`recorded`), forwarded to the caller's raw tap (`raw`),
// or ruled harmless by name (`ignored`, with the reason it carries nothing this reducer replays). The dispatch below is
// this table, so no part disappears through a cascade that forgot an `else`.
const PART_ROLE = {
  "stream-start": "control",
  "response-metadata": "control",
  finish: "control",
  error: "control",
  raw: "raw",
  "text-start": "content",
  "text-delta": "content",
  "text-end": "content",
  "reasoning-start": "content",
  "reasoning-delta": "content",
  "reasoning-end": "content",
  "tool-input-start": "recorded",
  "tool-input-delta": "recorded",
  "tool-input-end": "recorded",
  "tool-call": "content",
  file: "content",
  source: "content",
  // A reasoning attachment (`reasoning-file`) is the wire's thought picture. The reply's image slot is the
  // assistant's own output (`GeneratedImage`), and no part of the replay contract carries a picture that belongs
  // to thinking, so this one is dropped BY NAME rather than through a missing `else`.
  "reasoning-file": "ignored",
  // Only a provider-executed call has a result in the stream; it is kept with its call for a later turn's replay.
  "tool-result": "content",
  // Approval is a host surface (the agent-sdk wire); this reducer drives the hosted chat wires, which never ask.
  "tool-approval-request": "ignored",
  // Custom content is an opaque provider payload with no slot in `ChatResult`.
  custom: "ignored",
  // A keep-alive carries no content; the idle window already resets on every part.
  ping: "ignored",
} as const satisfies Record<LanguageModelV4StreamPart["type"], "content" | "control" | "recorded" | "raw" | "ignored">;

type PartRole = (typeof PART_ROLE)[keyof typeof PART_ROLE];

// The members of the SDK's stream union the table gives `Role`. Each role's handler takes these, so a part type mapped to
// a role without an arm in that handler stops compiling there.
type PartOfRole<Role extends PartRole> = Extract<
  LanguageModelV4StreamPart,
  { type: { [Type in keyof typeof PART_ROLE]: (typeof PART_ROLE)[Type] extends Role ? Type : never }[keyof typeof PART_ROLE] }
>;

// Narrows a part to the members of `role`, by the same table the narrowed type is derived from.
function hasRole<Role extends PartRole>(part: LanguageModelV4StreamPart, role: Role): part is PartOfRole<Role> {
  return PART_ROLE[part.type] === role;
}

interface Accumulator {
  nextPartOrdinal: number;
  reply: string;
  reasoning: string;
  readonly reasoningParts: Map<string, ReasoningAcc>;
  readonly textParts: Map<string, TextBlockAcc>;
  readonly toolCalls: ToolCallInput[];
  /** The calls the provider ran itself and their results, in stream order: never ours to run. */
  readonly providerItems: ProviderExecutedItem[];
  readonly toolMetadata: Map<number, SharedV4ProviderMetadata>;
  /** Tool-call ids the stream opened (id → tool name); a delta for an id the stream never opened records `undefined`,
   *  because a delta is itself a promise of a call. Keyed by id, never by name: two calls to one tool are two ids, and a
   *  name-keyed check would excuse a truncated second call. The drain refuses any entry with no terminal `tool-call`. */
  readonly toolInputsStarted: Map<string, string | undefined>;
  /** Text and reasoning blocks the stream opened and has not closed with their `*-end` part. Keyed by the SDK's block
   *  id, one set per channel because the id namespaces are the wire's, not ours. The drain refuses any entry left here,
   *  the same rule the tool-input guard applies to a call. */
  readonly openTextBlocks: Set<string>;
  readonly openReasoningBlocks: Set<string>;
  readonly images: GeneratedImage[];
  /** Every source the wire cited, in arrival order and never deduplicated. */
  readonly sources: ChatSource[];
  readonly warnings: SharedV4Warning[];
  finish: LanguageModelV4FinishReason | undefined;
  usage: LanguageModelV4Usage | undefined;
  providerMetadata: SharedV4ProviderMetadata | undefined;
  responseId: ProviderGenerationId | undefined;
  servedModel: string | undefined;
}

/** A generated `file` part → the cross-family `GeneratedImage` (bytes as base64, a URL as a reference). */
export function generatedImageOf(file: Pick<LanguageModelV4File, "mediaType" | "data">): GeneratedImage | null {
  if (mediaKindOfType(file.mediaType) !== "image") {
    return null;
  }
  if (file.data.type === "url") {
    return { url: file.data.url.toString(), base64: undefined, mediaType: file.mediaType };
  }
  const bytes = file.data.data;
  return { url: undefined, base64: typeof bytes === "string" ? bytes : Buffer.from(bytes).toString(BASE64), mediaType: file.mediaType };
}

function stringAt(bag: JSONObject | undefined, key: string): string | undefined {
  const value = bag?.[key];
  return typeof value === "string" ? value : undefined;
}

// A wire-supplied string where the empty string means "not supplied", as an empty `title` or `content` on a
// `url_citation` does.
function suppliedAt(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

function numberAt(bag: JSONObject | undefined, key: string): number | undefined {
  const value = bag?.[key];
  return typeof value === "number" ? value : undefined;
}

// The provider's own JSON list, kept verbatim. It is parsed across the seam rather than cast: the SDK's `JSONValue`
// admits `undefined`-valued object properties and ours does not, so `jsonValueSchema` makes the two shapes one.
function jsonArrayAt(bag: JSONObject | undefined, key: string): readonly JsonValue[] | undefined {
  const parsed = jsonValueSchema.safeParse(bag?.[key]);
  return parsed.success && Array.isArray(parsed.data) ? parsed.data : undefined;
}

// Fold one reasoning part's `providerMetadata` into its block. Each field is last-write-wins on purpose: the wires
// deliver provenance incrementally (a signature arrives after its text; OpenRouter re-sends the whole accumulated details
// list), so the newest value is always the complete one.
function applyReasoningMeta(block: ReasoningAcc, metadata: SharedV4ProviderMetadata | undefined): void {
  block.thoughtSignature = stringAt(metadata?.[PROVIDER_OPTIONS_KEY.google], PART_PROVENANCE_KEY.thoughtSignature) ?? block.thoughtSignature;
  const anthropic = metadata?.[PROVIDER_OPTIONS_KEY.anthropic];
  block.signature = stringAt(anthropic, PART_PROVENANCE_KEY.signature) ?? block.signature;
  block.redactedData = stringAt(anthropic, PART_PROVENANCE_KEY.redactedData) ?? block.redactedData;
  block.reasoningDetails = jsonArrayAt(metadata?.[PROVIDER_OPTIONS_KEY.openrouter], PART_PROVENANCE_KEY.reasoningDetails) ?? block.reasoningDetails;
  const openai = metadata?.[PROVIDER_OPTIONS_KEY.openai];
  block.itemId = responsesItemIdSchema.safeParse(stringAt(openai, PART_PROVENANCE_KEY.itemId)).data ?? block.itemId;
  block.encryptedContent = stringAt(openai, PART_PROVENANCE_KEY.reasoningEncryptedContent) ?? block.encryptedContent;
}

function reasoningBlock(acc: Accumulator, id: string): ReasoningAcc {
  const found = acc.reasoningParts.get(id);
  if (found !== undefined) {
    return found;
  }
  const fresh: ReasoningAcc = {
    text: "",
    thoughtSignature: undefined,
    signature: undefined,
    redactedData: undefined,
    reasoningDetails: undefined,
    itemId: undefined,
    encryptedContent: undefined,
  };
  acc.reasoningParts.set(id, fresh);
  return fresh;
}

// The three reasoning parts, all of which may carry provenance (`reasoning-start` for Anthropic's redacted payload,
// `reasoning-delta` for its signature, `reasoning-end` for OpenRouter's `reasoning_details`).
function applyReasoningPart(
  acc: Accumulator,
  part: Extract<LanguageModelV4StreamPart, { readonly type: "reasoning-start" | "reasoning-delta" | "reasoning-end" }>,
  callbacks: DrainCallbacks,
): void {
  const block = reasoningBlock(acc, part.id);
  applyReasoningMeta(block, part.providerMetadata);
  callbacks.onReasoningMetadata?.(part.providerMetadata);
  if (part.type === "reasoning-delta") {
    block.text += part.delta;
    acc.reasoning += part.delta;
    if (part.delta !== "") {
      callbacks.onReasoning?.(part.delta);
    }
  }
}

function applyTextSignature(acc: Accumulator, part: LanguageModelV4StreamPart): void {
  if (part.type === "text-start" || part.type === "text-delta" || part.type === "text-end") {
    // The block's arrival point joins its text and signature: a citation measured from this block needs the
    // reply offset the block OPENED at, and `acc.reply` already holds the prose in front of it.
    const block = acc.textParts.getOrInsertComputed(part.id, () => ({ text: "", thoughtSignature: undefined, atChars: acc.reply.length }));
    if (part.type === "text-delta") {
      block.text += part.delta;
    }
    block.thoughtSignature = stringAt(part.providerMetadata?.[PROVIDER_OPTIONS_KEY.google], PART_PROVENANCE_KEY.thoughtSignature) ?? block.thoughtSignature;
    applyTextCitations(acc, part, block);
  }
}

// Where the text block the wire is currently writing opened, in `acc.reply` offsets. A `source` part carries no block id
// and the wire that emits one writes a single text block per message, so the last block the fold opened is the block the
// part belongs to. `0` before any text arrives, which is also where a citation of the message's own text starts.
function textBlockStart(acc: Accumulator): number {
  let at = 0;
  for (const block of acc.textParts.values()) {
    at = block.atChars;
  }
  return at;
}

// One cited source on the reply's own offset frame. A wire-supplied span is measured from the text block the citation
// belongs to (`origin`); a wire that supplies none is placed where the fold learned of it (`arrival`), the only offset
// such a wire states. The empty-string substitutions read as absent, and a zero-width span counts as no span: an
// `end > start` test tells the provider's `0`-for-missing default from a real span.
function citedSource(args: {
  readonly url: string;
  readonly title: string | undefined;
  readonly citedText: string | undefined;
  readonly origin: number;
  readonly arrival: number;
  readonly start: number | undefined;
  readonly end: number | undefined;
}): ChatSource {
  const placed = args.start !== undefined && args.end !== undefined && args.end > args.start;
  const title = suppliedAt(args.title);
  const citedText = suppliedAt(args.citedText);
  return {
    url: args.url,
    ...(title === undefined ? {} : { title }),
    atChars: placed ? args.origin + args.start : args.arrival,
    ...(placed ? { endChars: args.origin + args.end } : {}),
    ...(citedText === undefined ? {} : { citedText }),
  };
}

// A text block's `text-end` citations → the same list. The SDK defines `LanguageModelV4Citation.startIndex` as an offset
// "in the containing generated text", so the block's arrival point shifts it into the reply frame; the Anthropic SDK
// states `citedText` and the source and no index at all, which places the citation at the block it supports. A
// document-typed source drops here for the same reason it drops off a `source` part (`applySourcePart`).
function applyTextCitations(acc: Accumulator, part: LanguageModelV4StreamPart, block: TextBlockAcc): void {
  if (part.type !== "text-end" || part.citations === undefined) {
    return;
  }
  for (const citation of part.citations) {
    if (citation.source.sourceType !== "url") {
      continue;
    }
    acc.sources.push(
      citedSource({
        url: citation.source.url,
        title: citation.source.title,
        citedText: citation.citedText,
        origin: block.atChars,
        arrival: block.atChars,
        start: citation.startIndex,
        end: citation.endIndex,
      }),
    );
  }
}

// A `source` part → one entry. The OpenRouter wire states its span in `providerMetadata.openrouter` and stamps the same
// URL once per `url_citation` annotation, so the part is the citation arrival.
//
// Two kinds of source part are skipped:
//  · an Anthropic URL citation can arrive twice, inside its block's `text-end.citations` and as a bare `source` part. Only
//    the block-associated copy can be placed in the reply, so the bare copy is not a second fact.
//  · a `document` source has no producer here (no document content block is sent and the OpenRouter provider emits `url`
//    sources only), so the refused member drops without faulting the turn.
//
// Offered every part, like `applyTextSignature`: every other type returns at the first test, so the content cascade
// carries no branch of its own for a citation.
function applySourcePart(acc: Accumulator, part: LanguageModelV4StreamPart): void {
  if (part.type !== "source" || part.sourceType !== "url" || part.providerMetadata?.[PROVIDER_OPTIONS_KEY.anthropic] !== undefined) {
    return;
  }
  const bag = part.providerMetadata?.[PROVIDER_OPTIONS_KEY.openrouter];
  acc.sources.push(
    citedSource({
      url: part.url,
      title: part.title,
      citedText: stringAt(bag, SOURCE_CONTENT_KEY),
      origin: textBlockStart(acc),
      arrival: acc.reply.length,
      start: numberAt(bag, START_INDEX_KEY),
      end: numberAt(bag, END_INDEX_KEY),
    }),
  );
}

function openRouterToolMeta(metadata: SharedV4ProviderMetadata | undefined): Pick<ToolCallInput, "openrouter"> {
  const reasoningDetails = jsonArrayAt(metadata?.[PROVIDER_OPTIONS_KEY.openrouter], PART_PROVENANCE_KEY.reasoningDetails);
  return reasoningDetails === undefined || reasoningDetails.length === 0 ? {} : { openrouter: { reasoningDetails } };
}

// Records a tool-input triple's opening id in `acc.toolInputsStarted`; the call itself is the terminal
// `tool-call` part, and the drain refuses a triple that never reaches it.
function recordToolInput(acc: Accumulator, part: PartOfRole<"recorded">): void {
  if (part.type === "tool-input-end") {
    return;
  }
  // The triple carries argument bytes only, and the terminal `tool-call` part is the contract's mandatory completion
  // whatever the delta encoding (the SDK's `inputEncoding` doc on the `tool-input-start` part). The fold drops these parts
  // and keeps the call, and the drain refuses a stream that leaves the call behind, because a deltas-only wire would
  // otherwise commit zero tool calls as a successful prose turn.
  acc.toolInputsStarted.set(part.id, part.type === "tool-input-start" ? part.toolName : acc.toolInputsStarted.get(part.id));
}

// Records which text and reasoning blocks are open, so the drain can refuse a stream whose channel it recognised but
// whose terminal part never arrived. Every installed provider SDK pairs `*-start` with `*-end` and closes whatever is
// still open in its flush, so a start with no end is a provider contract violation and the turn fails closed instead of
// committing the prose around it. A delta is itself a promise of a block, the way a tool-input delta is a promise of a
// call, so it opens the channel too.
function trackChannel(acc: Accumulator, part: PartOfRole<"content">): void {
  switch (part.type) {
    case "text-start":
    case "text-delta":
      acc.openTextBlocks.add(part.id);
      return;
    case "text-end":
      acc.openTextBlocks.delete(part.id);
      return;
    case "reasoning-start":
    case "reasoning-delta":
      acc.openReasoningBlocks.add(part.id);
      return;
    case "reasoning-end":
      acc.openReasoningBlocks.delete(part.id);
      return;
    // Whole parts: no block opens before them or stays open after them.
    case "tool-call":
    case "file":
    case "source":
    case "tool-result":
      return;
    default:
      assertNever(part, ownText`trackChannel`);
  }
}

// A value as the column will hold it: an `undefined` member is not JSON and leaves on storage, so it leaves here too.
// The SDKs write them: the Messages SDK's `caller.toolId` on a direct call, the Responses SDK's `action.query` on a web
// search that ran several queries.
function stored(value: unknown): JsonValue | undefined {
  return value === undefined ? undefined : parseJsonText(JSON.stringify(value));
}

type PartOfType<Type extends LanguageModelV4StreamPart["type"]> = Extract<LanguageModelV4StreamPart, { type: Type }>;

// Keeps a provider-executed call verbatim, for a later turn's replay.
function recordProviderCall(acc: Accumulator, part: PartOfType<"tool-call">): void {
  acc.providerItems.push(
    providerExecutedItemSchema.parse({
      type: "tool-call",
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      input: part.input,
      providerMetadata: stored(part.providerMetadata),
    }),
  );
}

// Keeps a provider-executed call's final result verbatim; a preliminary result is a progress frame the final one
// replaces.
function recordProviderResult(acc: Accumulator, part: PartOfType<"tool-result">): void {
  if (part.preliminary === true) {
    return;
  }
  acc.providerItems.push(
    providerExecutedItemSchema.parse({
      type: "tool-result",
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      result: stored(part.result),
      isError: part.isError === true,
      providerMetadata: stored(part.providerMetadata),
    }),
  );
}

// A text delta the wire claims for another channel is not content: it opens no block and reaches no reply.
function applyUnclaimedContent(acc: Accumulator, part: PartOfRole<"content">, callbacks: DrainCallbacks): void {
  if (part.type === "text-delta" && callbacks.claimsText?.(part.delta) === true) {
    return;
  }
  trackChannel(acc, part);
  applyContentPart(acc, part, callbacks);
}

function applyToolCall(acc: Accumulator, part: PartOfType<"tool-call">): void {
  // The compatible SDK keys metadata by the endpoint's provider name; the signature field stays stable.
  const thoughtSignature = Object.values(part.providerMetadata ?? {})
    .map((metadata) => metadata[PART_PROVENANCE_KEY.thoughtSignature])
    .find((value): value is string => typeof value === "string");
  if (part.providerMetadata !== undefined) {
    acc.toolMetadata.set(acc.toolCalls.length, part.providerMetadata);
  }
  acc.toolCalls.push({
    toolCallId: toolCallIdSchema.parse(part.toolCallId),
    name: part.toolName,
    arguments: part.input,
    atChars: acc.reply.length,
    partOrdinal: acc.nextPartOrdinal++,
    ...(thoughtSignature === undefined ? {} : { thoughtSignature }),
  });
}

function applyFile(acc: Accumulator, part: PartOfType<"file">, callbacks: DrainCallbacks): void {
  const image = generatedImageOf(part);
  if (image === null) {
    return;
  }
  // Stamp the arrival point: the reply text accumulated so far is where this picture sat in the model's own output, and
  // the drain is the one place text and file parts are still interleaved in stream order. The chat reducer splices the
  // span there and mints the alt from the prose in front of it.
  const signature = stringAt(part.providerMetadata?.[PROVIDER_OPTIONS_KEY.google], PART_PROVENANCE_KEY.thoughtSignature);
  const placed: GeneratedImage = {
    ...image,
    atChars: acc.reply.length,
    partOrdinal: acc.nextPartOrdinal++,
    ...(signature === undefined ? {} : { thoughtSignature: signature }),
  };
  acc.images.push(placed);
  callbacks.onImage?.(placed);
}

function applyContentPart(acc: Accumulator, part: PartOfRole<"content">, callbacks: DrainCallbacks): void {
  applyTextSignature(acc, part);
  applySourcePart(acc, part);
  switch (part.type) {
    // Their effect is the signature, citation and channel bookkeeping above.
    case "text-start":
    case "text-end":
    case "source":
      return;
    case "text-delta":
      acc.reply += part.delta;
      callbacks.onText?.(part.delta);
      return;
    case "reasoning-start":
    case "reasoning-delta":
    case "reasoning-end":
      applyReasoningPart(acc, part, callbacks);
      return;
    case "tool-result":
      recordProviderResult(acc, part);
      return;
    case "tool-call":
      if (part.providerExecuted === true) {
        recordProviderCall(acc, part);
      } else {
        applyToolCall(acc, part);
      }
      return;
    case "file":
      applyFile(acc, part, callbacks);
      return;
    default:
      assertNever(part, ownText`applyContentPart`);
  }
}

// An `error` part carrying an `Error` is the SDK's own failure, never provider words (those arrive as plain JSON
// payloads). The one the wire can classify is the openai-compatible chat flush's missing-finish sentinel: it is the same
// cut the guard below names, so it becomes `truncated` here with the SDK's plain sentence. Every other SDK Error keeps its
// own classification downstream.
function throwErrorPart(error: Error, callbacks: DrainCallbacks): never {
  if (isStreamEndedError(error)) {
    throw new ProviderError({
      kind: "truncated",
      retryable: true,
      message: ownText`${callbacks.label}: ${STREAM_ENDED_WITHOUT_FINISH}`,
      cause: scrubbedError(error, callbacks.secrets),
    });
  }
  throw error;
}

// A plain JSON `error` part: the provider's own words after the stream began. A payload's numeric `status` is the HTTP
// status it would have carried before the stream, so the same table picks the kind; a payload without one stays a server
// fault.
//
// SECURITY: a frame never judges the key. The stream's own answer already accepted the key, so a 401 or 403 frame is a
// relayed upstream's refusal of a key that is not ours: it fails the turn in the service's words and strikes nothing
// (Tier-3b-Providers §10.13).
//
// SECURITY: the payload is never kept as the cause. Its words are in the message, scrubbed by the wire's `errorWords`,
// and the wire capture keeps the bytes. A raw payload with a string `message` is read as an error by the log serializer,
// which writes that message unscrubbed.
function frameFailure(error: unknown, callbacks: DrainCallbacks): ProviderError {
  const words = callbacks.errorWords?.(error);
  const message = words === undefined ? ownText`the stream carried an error part` : ownText`the stream failed: ${words}`;
  const status = errorPartStatusSchema.safeParse(error).data?.status;
  const table: ProviderErrorClass = status === undefined ? { kind: "server", retryable: true } : classifyHttpStatus(status);
  const classified: ProviderErrorClass = table.kind === "auth_failed" ? { kind: "invalid", retryable: false } : table;
  return new ProviderError({
    ...classified,
    message: ownText`${callbacks.label}: ${message}`,
    ...(status === undefined ? {} : { apiErrorStatus: status }),
  });
}

function applyControlPart(acc: Accumulator, part: PartOfRole<"control">, callbacks: DrainCallbacks): void {
  switch (part.type) {
    case "stream-start":
      acc.warnings.push(...part.warnings);
      return;
    case "response-metadata": {
      const id = providerGenerationIdSchema.safeParse(part.id);
      acc.responseId = id.success ? id.data : acc.responseId;
      acc.servedModel = part.modelId ?? acc.servedModel;
      return;
    }
    case "finish":
      acc.finish = part.finishReason;
      acc.usage = part.usage;
      acc.providerMetadata = part.providerMetadata;
      return;
    case "error":
      if (part.error instanceof Error) {
        throwErrorPart(part.error, callbacks);
      }
      throw frameFailure(part.error, callbacks);
    default:
      assertNever(part, ownText`applyControlPart`);
  }
}

// A block's Responses item, for an item whose encrypted content arrived on any of its blocks.
function openAiItemOf(block: ReasoningAcc, encrypted: ReadonlySet<ResponsesItemId | undefined>): Pick<ReasoningPartMeta, "openai"> {
  if (block.itemId === undefined || !encrypted.has(block.itemId)) {
    return {};
  }
  return { openai: { itemId: block.itemId, ...(block.encryptedContent === undefined ? {} : { encryptedContent: block.encryptedContent }) } };
}

// The accumulated blocks → the replayable parts, in the order the provider opened them. A block with NO
// provenance at all is dropped: replaying bare thinking text is what every converter refuses (the anthropic
// one warns and discards it, the OR one strips an unsigned entry), so carrying it would only manufacture a
// part that cannot ride. `text` may still be empty — a redacted block is provenance without prose.
//
// A Responses item's id counts as provenance only for an item that came back encrypted: a stateless input drops a
// reasoning item with no encrypted content, so an id alone names nothing a later turn can send. The content rides the
// item's last block (`@ai-sdk/openai` puts it on the `reasoning-end` of `response.output_item.done`), and every block of
// the item keeps the id, which is how the converter folds the blocks back into one item.
function reasoningPartsOf(acc: Accumulator): readonly ChatReasoningPart[] {
  const encrypted = new Set([...acc.reasoningParts.values()].flatMap((block) => (block.encryptedContent === undefined ? [] : [block.itemId])));
  const out: ChatReasoningPart[] = [];
  for (const block of acc.reasoningParts.values()) {
    const anthropic = {
      ...(block.signature !== undefined ? { signature: block.signature } : {}),
      ...(block.redactedData !== undefined ? { redactedData: block.redactedData } : {}),
    };
    const meta = {
      ...(block.thoughtSignature === undefined ? {} : { google: { thoughtSignature: block.thoughtSignature } }),
      ...(Object.keys(anthropic).length > 0 ? { anthropic } : {}),
      ...(block.reasoningDetails !== undefined ? { openrouter: { reasoningDetails: block.reasoningDetails } } : {}),
      ...openAiItemOf(block, encrypted),
    };
    if (Object.keys(meta).length > 0) {
      out.push({ type: "reasoning", text: block.text, meta });
    }
  }
  return out;
}

// The synthesized finish. `acc.finish === undefined` guards a stream that closed with no finish part. The Anthropic SDK
// reaches it directly: its outer flush adds an `interrupted` finish only when output arrived after the last finish, so a
// truncated stream with no output has none and this guard fires, and one with output ends `interrupted`. The
// openai-compatible chat transform takes a different road, which is why the sentinel arm in `applyControlPart` exists: its
// `doStream` leaves `finishReason` undefined, and when no chunk ever carried a `finish_reason` its flush enqueues an
// `InvalidResponseDataError` ("Response stream ended without a finish reason.") before the synthesized finish part. The
// fold sees the error part first and never reaches this guard. The same package's legacy `/completions` path initialises
// `{ unified: "other" }` and reaches `isSynthesizedFinish`; the responses transport initialises `{ unified: "interrupted" }`
// and ends on the `interrupted` arm.
//
// Without this guard a truncated openai-compat stream resolves: `drainStream` returns normally with `reply: ""`,
// `finishReason: "other"`, `stopReason: "other"` and null tokens, an empty reply committed as a successful turn, and a
// partial stream commits the partial text the same way. A byte-equality wire pin cannot see this, because the request is
// unchanged.
//
// The tell, and why it cannot swallow a legitimate termination: a real `other` finish carries at least one of the two
// things the synthesized default lacks, the provider's own raw stop word or a token count. The guard fires only when both
// are absent, which is the flush default and nothing else. A genuine `finish_reason: "error"` or `"other"` carries `raw`;
// an endpoint that reports no usage still carries `raw`; a provider that omits the stop word still reports tokens. `0`
// tokens is a reported zero and is `!== undefined`, so a legitimately empty generation is untouched.
function isSynthesizedFinish(finish: LanguageModelV4FinishReason, usage: LanguageModelV4Usage | undefined): boolean {
  if (finish.unified !== "other" || finish.raw !== undefined) {
    return false;
  }
  return usage === undefined || (usage.inputTokens.total === undefined && usage.outputTokens.total === undefined);
}

interface OpenChannel {
  readonly channel: "text" | "reasoning";
  readonly id: string;
  readonly terminal: "text-end" | "reasoning-end";
}

// The first channel block left open at drain end, in the order `trackChannel` closes them.
function openChannelOf(acc: Accumulator): OpenChannel | undefined {
  const [textId] = acc.openTextBlocks;
  if (textId !== undefined) {
    return { channel: "text", id: textId, terminal: "text-end" };
  }
  const [reasoningId] = acc.openReasoningBlocks;
  return reasoningId === undefined ? undefined : { channel: "reasoning", id: reasoningId, terminal: "reasoning-end" };
}

// Refuse a channel the fold recognised (it opened a text or reasoning block) whose terminal part never arrived. It is the
// tool-input triple's rule for the two channels the SDK models with a paired `*-start`/`*-end`: a wire that cuts
// mid-block must not resolve as a successful turn whose block simply ends where the bytes did.
//
// A length cut is exempt, because there the missing terminal is the vendor's answer rather than a broken stream:
// generation stopped at the output cap, so the block has no end. Failing it would turn every capped reasoning turn into a
// retryable error and spend the turn again; the drain keeps what arrived and `finishReason: "length"` says why the reply
// is short. A stream that reports a normal finish and leaves a block open is still refused, because nothing explains the
// silence.
function refuseOnUnfinishedChannel(acc: Accumulator, callbacks: DrainCallbacks): void {
  const open = openChannelOf(acc);
  if (open === undefined || acc.finish?.unified === LENGTH_FINISH) {
    return;
  }
  throw new ProviderError({
    kind: "truncated",
    retryable: true,
    message: ownText`${callbacks.label}: the stream opened the ${open.channel} block "${scrubbedText(open.id, callbacks.secrets)}" but never sent its ${open.terminal} part (provider contract violation)`,
  });
}

/** A cut or unfinished call as an operator reads it: its tool when the stream named one, and its wire id. */
export function cutCallLabel(call: CutToolCall, secrets: ProviderScrubSet): ScrubbedText {
  return scrubbedText(call.name === undefined ? `tool-call id "${call.id}"` : `"${call.name}" (tool-call id "${call.id}")`, secrets);
}

const UNKNOWN_PART_KIND = "frame type" satisfies WitnessKind;

// Hands one part to the stage its role names. A part type the table does not name is a newer SDK's: it is witnessed and
// the turn goes on. Each branch narrows `part` to that role's members, so the closing check leaves `never` only while
// every named role is dispatched.
function foldPart(acc: Accumulator, part: LanguageModelV4StreamPart, callbacks: DrainCallbacks, witness: WitnessBook): void {
  if (!Object.hasOwn(PART_ROLE, part.type)) {
    witness.add(UNKNOWN_PART_KIND, part.type);
    return;
  }
  if (hasRole(part, "raw")) {
    callbacks.onRaw?.(part.rawValue);
  } else if (hasRole(part, "content")) {
    applyUnclaimedContent(acc, part, callbacks);
  } else if (hasRole(part, "recorded")) {
    recordToolInput(acc, part);
  } else if (hasRole(part, "control")) {
    applyControlPart(acc, part, callbacks);
  } else if (!hasRole(part, "ignored")) {
    assertNever(part, ownText`foldPart`);
  }
}

export async function drainStream(stream: ReadableStream<LanguageModelV4StreamPart>, callbacks: DrainCallbacks, witness: WitnessBook): Promise<StreamDrain> {
  const acc: Accumulator = {
    nextPartOrdinal: 0,
    reply: "",
    reasoning: "",
    reasoningParts: new Map(),
    textParts: new Map(),
    toolCalls: [],
    providerItems: [],
    toolMetadata: new Map(),
    toolInputsStarted: new Map(),
    openTextBlocks: new Set(),
    openReasoningBlocks: new Set(),
    images: [],
    sources: [],
    warnings: [],
    finish: undefined,
    usage: undefined,
    providerMetadata: undefined,
    responseId: undefined,
    servedModel: undefined,
  };
  // A fold that throws leaves the loop early, and the stream's iterator cancels the stream on that exit, which reaches the
  // reply body under the SDK's pipe: the vendor's request ends with the turn rather than streaming into nothing.
  for await (const value of stream) {
    callbacks.onPart?.();
    foldPart(acc, value, callbacks, witness);
  }
  // An `interrupted` finish is the SDK's own word for a stream that ended with no completion signal: the same cut.
  if (acc.finish === undefined || acc.finish.unified === INTERRUPTED_FINISH || isSynthesizedFinish(acc.finish, acc.usage)) {
    throw new ProviderError({ kind: "truncated", retryable: true, message: ownText`${callbacks.label}: ${STREAM_CUT_WITHOUT_FINISH_PART} (truncated turn)` });
  }
  refuseOnUnfinishedChannel(acc, callbacks);
  // A tool-input triple that never reached its mandatory terminal `tool-call` part would leave the turn with the prose
  // around a call that does not exist. The `tool-call` part carries the triple's id as `toolCallId`, the key both sides share.
  const unfinished = [...acc.toolInputsStarted.entries()]
    .filter(([id]) => !(acc.toolCalls.some((call) => call.toolCallId === id) || acc.providerItems.some((item) => item.toolCallId === id)))
    .map(([id, name]): CutToolCall => ({ id, name }));
  // The length-cut exemption of `refuseOnUnfinishedChannel`, for a call: the cap ended generation inside the arguments, so
  // the call has no end and the turn keeps what came before it. The caller decides what a cut call costs a turn that
  // needed one.
  const [broken] = acc.finish.unified === LENGTH_FINISH ? [] : unfinished;
  if (broken !== undefined) {
    throw new ProviderError({
      kind: "truncated",
      retryable: true,
      message: ownText`${callbacks.label}: the stream sent tool-input deltas for ${cutCallLabel(broken, callbacks.secrets)} but no terminal tool-call part (provider contract violation)`,
    });
  }
  return {
    reply: acc.reply,
    textSignatures: [...acc.textParts.values()].flatMap((part) =>
      part.thoughtSignature === undefined ? [] : [{ text: part.text, thoughtSignature: part.thoughtSignature }],
    ),
    cutToolCalls: unfinished,
    sources: acc.sources,
    reasoning: acc.reasoning,
    reasoningParts: reasoningPartsOf(acc),
    toolCalls: acc.toolCalls.map((call, index) => ({ ...call, ...openRouterToolMeta(acc.toolMetadata.get(index)) })),
    providerItems: acc.providerItems,
    images: acc.images,
    finish: acc.finish,
    usage: acc.usage,
    providerMetadata: acc.providerMetadata,
    responseId: acc.responseId,
    servedModel: acc.servedModel,
    warnings: acc.warnings,
  };
}

/** The drain of a turn the vendor refused: the vendor's raw finish stays on `raw`, and the normalised one says the
 *  turn was filtered, as a classifier or safety block already reports itself. */
export function filteredFinish(drain: StreamDrain): StreamDrain {
  return { ...drain, finish: { ...drain.finish, unified: CONTENT_FILTER_FINISH } };
}
