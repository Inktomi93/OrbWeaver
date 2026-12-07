// The V4 STREAM REDUCER — the ONE fold from `LanguageModelV4StreamPart` into what a turn needs: the reply,
// the reasoning, the assembled tool calls, the tools the provider ran itself (kept apart, never ours to run), any
// generated images, the sources the model cited, the raw + unified finish reason, the nested usage and the provider
// metadata off the `finish` part. Shared by the openai-compat and anthropic-messages backends (both drive a V4
// `doStream`). `onText`/`onReasoning` fire per delta — the caller marks the retry COMMITTED on the first one; `onPart` fires on every part (the idle-timer
// reset).
// A stream that ends without a `finish` part — or with one the PROVIDER SYNTHESIZED on flush rather than read
// off the wire (`isSynthesizedFinish`, whose comment carries the measurement) — is a TRUNCATED turn and fails
// closed, never an empty success. An `error` part is re-thrown for the caller's classifier, EXCEPT the
// openai-compatible chat SDK's own "Response stream ended without a finish reason." sentinel: that sentence IS
// its missing-finish verdict, raised as an error part on flush, and is typed `truncated` here.
// A tool-input triple is dropped by contract (the terminal `tool-call` part is mandatory), and a stream that
// opens one and never sends that call fails closed by the same rule. A text or reasoning block the stream OPENS
// is the same shape: the paired `*-end` part is what closes it, and a stream that leaves one open fails closed
// rather than committing the prose around a block the provider never finished. A `length` finish exempts both: the
// cap is why the block or call has no end, so the drain keeps what arrived and hands the cut calls to the caller.

import type {
  JSONObject,
  LanguageModelV4File,
  LanguageModelV4FinishReason,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
  SharedV4ProviderMetadata,
  SharedV4Warning,
} from "@ai-sdk/provider";
import type { ChatReasoningPart, ChatSource, ProviderExecutedItem, ReasoningPartMeta, ResponsesItemId } from "@orb/contracts/chat";
import { providerExecutedItemSchema, responsesItemIdSchema, toolCallIdSchema } from "@orb/contracts/chat";
import type { ProviderGenerationId } from "@orb/contracts/inference";
import { providerGenerationIdSchema } from "@orb/contracts/inference";
import { HTTP_STATUS_CLASS, HTTP_STATUS_MAX } from "@orb/kit/http-status";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema, parseJsonText } from "@orb/kit/json";
import { z } from "zod";
import { classifyHttpStatus } from "#backends/http";
import type { WitnessBook, WitnessKind } from "#backends/wire";
import type { GeneratedImage, ToolCallInput } from "#contract";
import { ProviderError } from "#contract";
import { assertNever } from "#src/contract/errors.ts";
import type { CutToolCall, DrainCallbacks, StreamDrain } from "#src/contract/v4.ts";
import { BASE64, CONTENT_FILTER_FINISH, PART_PROVENANCE_KEY, PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";

/** An OpenAI-compatible error frame's payload (NanoGPT's Error Handling page: `{status, message, code}`). */
const errorPartStatusSchema = z.looseObject({ status: z.number().int().min(HTTP_STATUS_CLASS.clientError).max(HTTP_STATUS_MAX) });

/** `@ai-sdk/openai-compatible@3.0.100`'s chat `flush` raises this as an ERROR part when the body closed before
 *  any chunk carried a `finish_reason` — `new InvalidResponseDataError({ data: void 0, message: … })` (its
 *  dist `index.js`, the `flush` arm). The SDK emits that error part BEFORE its synthesized finish part, so the
 *  fold sees the error first; without this arm the raw SDK Error escapes to the HTTP classifier, which has no
 *  status to read and floors it to `unknown` (non-retryable), ending the build `failed` on a cut it can name.
 *  The sentence is the SDK's and the scripted plain-dialect case in
 *  `tests/inference/conformance/streaming-completion.suite.int.test.ts` pins it, so an SDK rewording reds there
 *  instead of silently re-flooring every cut. No other wire emits this name+sentence: provider words arrive as
 *  plain JSON payloads, and Anthropic's own `InvalidResponseDataError` is a message-sequence violation. */
const STREAM_ENDED_WITHOUT_FINISH = "Response stream ended without a finish reason.";
/** The cut's sentence when the fold itself finds no finish part, `label` and a closing note around it. */
export const STREAM_CUT_WITHOUT_FINISH_PART = "the stream ended without a finish part";
const INTERRUPTED_FINISH = "interrupted" satisfies LanguageModelV4FinishReason["unified"];
const LENGTH_FINISH = "length" satisfies LanguageModelV4FinishReason["unified"];
const STREAM_SENTINEL_NAME = "AI_InvalidResponseDataError";

function isStreamEndedError(error: Error): boolean {
  return error.name === STREAM_SENTINEL_NAME && error.message === STREAM_ENDED_WITHOUT_FINISH;
}

const IMAGE_PREFIX = "image/";
const SIGNATURE_KEY = "signature";
const REDACTED_DATA_KEY = "redactedData";
/** The router's span keys under `providerMetadata.openrouter`, filed from the response's `url_citation` annotation
 *  by `openai-compat/router-frames.ts`. A zero-width span and an empty string both read as "the wire supplied none". */
const START_INDEX_KEY = "startIndex";
const END_INDEX_KEY = "endIndex";
const SOURCE_CONTENT_KEY = "content";

/** One reasoning block under construction: its text so far and whichever wire provenance has arrived. The
 *  provenance and the text arrive on DIFFERENT parts and in wire-specific order — Anthropic puts the
 *  `signature` on a trailing zero-length `reasoning-delta` and the `redactedData` on `reasoning-start`;
 *  OpenRouter puts the whole accumulated `reasoning_details` list on `reasoning-end`. Keying by the SDK's
 *  part `id` is what lets a turn with several blocks keep each one's provenance with its own text. */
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

/** One text block under construction: its text so far, its thought signature, and where it OPENED in
 *  `acc.reply`. The arrival point is the origin a block-relative citation index is measured from, and it is
 *  only knowable here — nothing later sees text blocks and citations interleaved in stream order. */
interface TextBlockAcc {
  text: string;
  thoughtSignature: string | undefined;
  atChars: number;
}

/** Which member of the SDK's stream union the fold hands to which stage. TOTAL over
 *  `LanguageModelV4StreamPart["type"]`: a part type a newer provider SDK adds fails `satisfies` here until it is
 *  mapped by the fold (`content`), folded for its warnings/finish (`control`), held for a mandatory terminal
 *  (`recorded`), forwarded to the caller's raw tap (`raw`), or ruled harmless by name (`ignored`, with the
 *  reason it carries nothing this reducer replays). The dispatch below is this table, so no part disappears
 *  through a cascade that forgot an `else`. */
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
  // Approval is a host surface (the buddy's bash tool, the agent-sdk wire); this reducer drives the four hosted
  // chat wires, which never ask.
  "tool-approval-request": "ignored",
  // Custom content is an opaque provider payload with no slot in `ChatResult`.
  custom: "ignored",
  // A keep-alive carries no content; the idle window already resets on every part.
  ping: "ignored",
} as const satisfies Record<LanguageModelV4StreamPart["type"], "content" | "control" | "recorded" | "raw" | "ignored">;

type PartRole = (typeof PART_ROLE)[keyof typeof PART_ROLE];

/** The members of the SDK's stream union the table gives `Role`. Each role's handler takes these, so a part type
 *  mapped to a role without an arm in that handler stops compiling there. */
type PartOfRole<Role extends PartRole> = Extract<
  LanguageModelV4StreamPart,
  { type: { [Type in keyof typeof PART_ROLE]: (typeof PART_ROLE)[Type] extends Role ? Type : never }[keyof typeof PART_ROLE] }
>;

/** Narrows a part to the members of `role`, by the same table the narrowed type is derived from. */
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
  /** Tool-call ids the stream opened (id → tool name); a delta for an id the stream never opened records
   *  `undefined`, because a delta is itself a promise of a call. Keyed by ID, never by name: two calls to one
   *  tool are two ids, and a name-keyed check would excuse a truncated second call. The drain refuses any entry
   *  with no terminal `tool-call` — see the contract note at the `tool-input-*` arm. */
  readonly toolInputsStarted: Map<string, string | undefined>;
  /** Text and reasoning blocks the stream OPENED and has not closed with their `*-end` part. Keyed by the SDK's
   *  block id, one set per channel because the id namespaces are the wire's, not ours. The drain refuses any
   *  entry left here — the same rule the tool-input triple guard applies to a call (see {@link trackChannel}). */
  readonly openTextBlocks: Set<string>;
  readonly openReasoningBlocks: Set<string>;
  readonly images: GeneratedImage[];
  /** Every source the wire cited, in arrival order and never deduplicated (see {@link citedSource}). */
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
  if (!file.mediaType.startsWith(IMAGE_PREFIX)) {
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

/** A wire-supplied string where the EMPTY STRING means "not supplied", as an empty `title` or `content` on a
 *  `url_citation` does. */
function suppliedAt(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

function numberAt(bag: JSONObject | undefined, key: string): number | undefined {
  const value = bag?.[key];
  return typeof value === "number" ? value : undefined;
}

/** The provider's own JSON list, kept VERBATIM. PARSED across the seam rather than cast: the SDK's
 *  `JSONValue` admits `undefined`-valued object properties and ours does not, so `jsonValueSchema` is what
 *  makes the two shapes one — the same parse-on-read idiom the JSON columns use, at the only cost of a
 *  handful of small objects per turn. */
function jsonArrayAt(bag: JSONObject | undefined, key: string): readonly JsonValue[] | undefined {
  const parsed = jsonValueSchema.safeParse(bag?.[key]);
  return parsed.success && Array.isArray(parsed.data) ? parsed.data : undefined;
}

/** Fold one reasoning part's `providerMetadata` into its block. Each field is LAST-WRITE-WINS on purpose:
 *  the wires deliver provenance incrementally (a signature arrives after its text; OpenRouter re-sends the
 *  whole accumulated details list), so the newest value is always the complete one. */
function applyReasoningMeta(block: ReasoningAcc, metadata: SharedV4ProviderMetadata | undefined): void {
  block.thoughtSignature = stringAt(metadata?.[PROVIDER_OPTIONS_KEY.google], PART_PROVENANCE_KEY.thoughtSignature) ?? block.thoughtSignature;
  const anthropic = metadata?.[PROVIDER_OPTIONS_KEY.anthropic];
  block.signature = stringAt(anthropic, SIGNATURE_KEY) ?? block.signature;
  block.redactedData = stringAt(anthropic, REDACTED_DATA_KEY) ?? block.redactedData;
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

/** The three reasoning parts, all of which may carry provenance (`reasoning-start` for Anthropic's redacted
 *  payload, `reasoning-delta` for its signature, `reasoning-end` for OpenRouter's `reasoning_details`). */
function applyReasoningPart(acc: Accumulator, part: LanguageModelV4StreamPart, callbacks: DrainCallbacks): void {
  if (part.type === "reasoning-start" || part.type === "reasoning-end") {
    applyReasoningMeta(reasoningBlock(acc, part.id), part.providerMetadata);
    callbacks.onReasoningMetadata?.(part.providerMetadata);
    return;
  }
  if (part.type !== "reasoning-delta") {
    return;
  }
  const block = reasoningBlock(acc, part.id);
  block.text += part.delta;
  applyReasoningMeta(block, part.providerMetadata);
  callbacks.onReasoningMetadata?.(part.providerMetadata);
  acc.reasoning += part.delta;
  if (part.delta !== "") {
    callbacks.onReasoning?.(part.delta);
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

/** Where the text block the wire is currently writing opened, in `acc.reply` offsets. A `source` part carries
 *  no block id (the SDK's part has none) and the wire that emits one writes a single text block per message,
 *  so the last block the fold opened is the block the part belongs to. `0` before any text arrives, which is
 *  also where a citation of the message's own text starts. */
function textBlockStart(acc: Accumulator): number {
  let at = 0;
  for (const block of acc.textParts.values()) {
    at = block.atChars;
  }
  return at;
}

/** ONE cited source on the reply's own offset frame. A wire-supplied span is measured from the text block the
 *  citation belongs to (`origin`); a wire that supplies none is placed where the fold learned of it
 *  (`arrival`), the only offset such a wire states. The empty-string substitutions read as absent, and a
 *  zero-width span counts as no span — an `end > start` test is what tells the provider's `0`-for-missing
 *  default from a real span. */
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

/** A text block's `text-end` citations → the same list. The SDK defines `LanguageModelV4Citation.startIndex`
 *  as an offset "in the containing generated text", so the block's arrival point shifts it into the reply
 *  frame; the installed `@ai-sdk/anthropic@4.0.115` states `citedText` and the source and no index at all
 *  (its `mapAnthropicCitation`), which places the citation at the block it supports. A document-typed source drops
 *  here for the same reason it drops off a `source` part — see {@link applySourcePart}. */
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

/** A `source` part → one entry. The OpenRouter wire states its span in `providerMetadata.openrouter` and
 *  stamps the same URL once per `url_citation` annotation, so the part IS the citation arrival.
 *
 *  TWO parts of this wire family are skipped, each for a measured reason:
 *   · an Anthropic URL citation can arrive TWICE — inside its block's `text-end.citations`
 *     (`@ai-sdk/anthropic@4.0.115`'s `content_block_stop` arm maps the block's collected citations through
 *     `mapAnthropicCitation`) and as a bare `source` part, either from the `citations_delta` case's
 *     `createCitationSource` for a `search_result_location`, or, when the response carried no server-side
 *     web-search results, from the `!hasWebSearchResults` fallback loop over `fallbackWebCitations` in
 *     `message_stop` — and only the block-associated copy can be placed in the reply, so the bare copy is
 *     not a second fact.
 *   · a `document` source has NO producer in this graph (this app sends no document content block and the
 *     OpenRouter provider emits `url` sources only), so the refused member drops without faulting the turn.
 *
 *  Offered EVERY part, like `applyTextSignature` above it: every other type returns at the first test, so the
 *  content cascade carries no branch of its own for a citation. */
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

/** Records a tool-input triple's opening id in `acc.toolInputsStarted`; the call itself is the terminal
 *  `tool-call` part, and the drain refuses a triple that never reaches it. */
function recordToolInput(acc: Accumulator, part: PartOfRole<"recorded">): void {
  if (part.type === "tool-input-end") {
    return;
  }
  // The triple carries ARGUMENT BYTES only, and the terminal `tool-call` part is the contract's mandatory
  // completion whatever the delta encoding (@ai-sdk/provider@4.0.40's `inputEncoding` doc on the
  // `tool-input-start` part: "The final tool-call input must still be JSON-encoded, regardless of the delta
  // encoding"). The fold drops these parts and keeps the call — and the drain refuses a stream that leaves
  // the call behind, because a deltas-only wire would otherwise commit ZERO tool calls as a successful prose
  // turn.
  acc.toolInputsStarted.set(part.id, part.type === "tool-input-start" ? part.toolName : acc.toolInputsStarted.get(part.id));
}

/** Records which text/reasoning blocks are OPEN, so the drain can refuse a stream whose channel it recognised but
 *  whose terminal part never arrived. Every installed wire closes its blocks before its `finish` part
 *  (`@ai-sdk/openai-compatible@3.0.100`, `@ai-sdk/openai@4.0.130`, `@ai-sdk/anthropic@4.0.115`
 *  and `@ai-sdk/google@4.0.133` all pair `*-start` with `*-end`, and their
 *  flush arms close whatever is still open), so a start with no end is a provider contract violation and the
 *  turn fails closed instead of committing the prose around it. A delta is itself a promise of a block, the same
 *  way a tool-input delta is a promise of a call, so it opens the channel too. */
function trackChannel(acc: Accumulator, part: LanguageModelV4StreamPart): void {
  if (part.type === "text-start" || part.type === "text-delta") {
    acc.openTextBlocks.add(part.id);
  } else if (part.type === "text-end") {
    acc.openTextBlocks.delete(part.id);
  } else if (part.type === "reasoning-start" || part.type === "reasoning-delta") {
    acc.openReasoningBlocks.add(part.id);
  } else if (part.type === "reasoning-end") {
    acc.openReasoningBlocks.delete(part.id);
  }
}

// A text delta the wire claims for another channel is not content: it opens no block and reaches no reply.
// A value as the column will hold it: an `undefined` member is not JSON and leaves on storage, so it leaves here too.
// The SDKs write them: the Messages SDK's `caller.toolId` on a direct call, the Responses SDK's `action.query` on a
// web search that ran several queries.
function stored(value: unknown): JsonValue | undefined {
  return value === undefined ? undefined : parseJsonText(JSON.stringify(value));
}

type PartOfType<Type extends LanguageModelV4StreamPart["type"]> = Extract<LanguageModelV4StreamPart, { type: Type }>;

/** Keeps a provider-executed call verbatim, for a later turn's replay. */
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

/** Keeps a provider-executed call's final result verbatim; a preliminary result is a progress frame the final one
 *  replaces. */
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
  // STAMP THE ARRIVAL POINT: the reply text accumulated SO FAR is where this picture sat in the
  // model's own output, and it is the only moment that offset is knowable — the drain is the one place
  // text and file parts are still interleaved in stream order. The chat reducer splices the span there
  // and mints the alt from the prose in front of it.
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
      assertNever(part, "applyContentPart");
  }
}

/** An `error` part carrying an `Error` is the SDK's own failure, never provider words (those arrive as plain JSON
 *  payloads). The one the wire can classify is the openai-compatible chat flush's missing-finish sentinel: it is
 *  the same cut the guard below names, so it becomes `truncated` here with the SDK's plain sentence. Every other
 *  SDK Error keeps its own classification downstream. */
function throwErrorPart(error: Error, label: string): never {
  if (isStreamEndedError(error)) {
    throw new ProviderError({ kind: "truncated", retryable: true, message: `${label}: ${STREAM_ENDED_WITHOUT_FINISH}`, cause: error });
  }
  throw error;
}

/** A plain JSON `error` part: the provider's own words after the stream began. A payload's numeric `status` is the HTTP
 *  status it would have carried before the stream, so the same table picks the kind; a payload without one stays a
 *  server fault.
 *
 *  SECURITY: a frame never judges the key. The stream's own answer already accepted the key, so a 401 or 403 frame is a
 *  relayed upstream's refusal of a key that is not ours: it fails the turn in the service's words and strikes nothing
 *  (Tier-3b-Providers §10.13). */
function frameFailure(error: unknown, callbacks: DrainCallbacks): ProviderError {
  const words = callbacks.errorWords?.(error);
  const message = words === undefined ? "the stream carried an error part" : `the stream failed: ${words}`;
  const status = errorPartStatusSchema.safeParse(error).data?.status;
  const table = status === undefined ? { kind: "server" as const, retryable: true } : classifyHttpStatus(status);
  const classified = table.kind === "auth_failed" ? { kind: "invalid" as const, retryable: false } : table;
  return new ProviderError({
    ...classified,
    message: `${callbacks.label}: ${message}`,
    ...(status === undefined ? {} : { apiErrorStatus: status }),
    cause: error,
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
        throwErrorPart(part.error, callbacks.label);
      }
      throw frameFailure(part.error, callbacks);
    default:
      assertNever(part, "applyControlPart");
  }
}

// A block's Responses item, for an item whose encrypted content arrived on any of its blocks.
function openAiItemOf(block: ReasoningAcc, encrypted: ReadonlySet<ResponsesItemId | undefined>): Pick<ReasoningPartMeta, "openai"> {
  if (block.itemId === undefined || !encrypted.has(block.itemId)) {
    return {};
  }
  return { openai: { itemId: block.itemId, ...(block.encryptedContent === undefined ? {} : { encryptedContent: block.encryptedContent }) } };
}

/** The accumulated blocks → the replayable parts, in the order the provider opened them. A block with NO
 *  provenance at all is dropped: replaying bare thinking text is what every converter refuses (the anthropic
 *  one warns and discards it, the OR one strips an unsigned entry), so carrying it would only manufacture a
 *  part that cannot ride. `text` may still be empty — a redacted block is provenance without prose.
 *
 *  A Responses item's id counts as provenance only for an item that came back encrypted: a stateless input drops a
 *  reasoning item with no encrypted content, so an id alone names nothing a later turn can send. The content rides the
 *  item's last block (`@ai-sdk/openai` puts it on the `reasoning-end` of `response.output_item.done`), and every block of
 *  the item keeps the id, which is how the converter folds the blocks back into one item. */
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

/**
 * THE SYNTHESIZED FINISH.
 *
 * `acc.finish === undefined` is the honest guard for a stream that closed with no finish part, and
 * `@ai-sdk/anthropic@4.0.115` reaches it directly: its `message_stop` arm reads the wire's finish, and its outer
 * flush adds an `interrupted` finish only when output arrived after the last finish, so a truncated Anthropic stream
 * with no output has none and this guard fires, and one with output ends `interrupted`.
 * The other, `@ai-sdk/openai-compatible@3.0.100`'s CHAT transform, takes a different road and is why the
 * sentinel arm in `applyControlPart` exists: its `doStream` leaves `finishReason` UNDEFINED, and when no chunk
 * ever carried a `finish_reason` its `flush` enqueues an `InvalidResponseDataError` (`data: void 0`, message
 * "Response stream ended without a finish reason.") BEFORE the synthesized finish part. The fold therefore
 * sees the error part first and never reaches this guard; the sentinel arm types that sentence `truncated`.
 * (The same package's legacy `/completions` path initialises `{ unified: "other" }` and reaches
 * {@link isSynthesizedFinish}; the responses transport `@ai-sdk/openai@4.0.130` initialises `{ unified: "interrupted" }`
 * and ends on the `interrupted` arm. Only the chat route needed the sentinel arm.)
 *
 * Absent this guard, a truncated openai-compat stream RESOLVES: `drainStream` returns normally with
 * `reply: ""`, `finishReason: "other"`, `stopReason: "other"` and null tokens — an empty reply committed to
 * canon as a successful turn, and a partial stream commits the partial text the same way. A byte-equality
 * wire pin cannot see this: the REQUEST is unchanged.
 *
 * THE TELL, and why it cannot swallow a legitimate termination: a real `other` finish always carries at
 * least ONE of the two things the synthesized default lacks — the provider's own raw stop word, or a token
 * count. The guard fires only when BOTH are absent, which is the flush default and nothing else. A genuine
 * `finish_reason: "error"`/`"other"` carries `raw`; an endpoint that reports no usage still carries `raw`; a
 * provider that omits the stop word still reports tokens. `0` tokens is a REPORTED zero and is `!== undefined`,
 * so a legitimately empty generation is untouched.
 */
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

/** The first channel block left open at drain end, in the order {@link trackChannel} closes them. */
function openChannelOf(acc: Accumulator): OpenChannel | undefined {
  const [textId] = acc.openTextBlocks;
  if (textId !== undefined) {
    return { channel: "text", id: textId, terminal: "text-end" };
  }
  const [reasoningId] = acc.openReasoningBlocks;
  return reasoningId === undefined ? undefined : { channel: "reasoning", id: reasoningId, terminal: "reasoning-end" };
}

/** Refuse a channel the fold recognised — it opened a text or reasoning block — whose terminal part never arrived.
 *  The same rule as the tool-input triple below, for the two channels the SDK models with a paired
 *  `*-start`/`*-end`: a wire that cuts mid-block must not resolve as a successful turn whose block simply ends
 *  where the bytes did.
 *
 *  A LENGTH CUT is exempt, because there the missing terminal is the vendor's answer rather than a broken stream:
 *  generation stopped at the output cap, so the block genuinely has no end. Failing it would turn every capped
 *  reasoning turn into a retryable error and spend the turn again; the product behaviour is to keep what arrived
 *  and let `finishReason: "length"` say why the summary is short. The rule still holds where it matters: a stream
 *  that reports a NORMAL finish and leaves a block open is refused, because nothing explains the silence. */
function refuseOnUnfinishedChannel(acc: Accumulator, label: string): void {
  const open = openChannelOf(acc);
  if (open === undefined || acc.finish?.unified === LENGTH_FINISH) {
    return;
  }
  throw new ProviderError({
    kind: "truncated",
    retryable: true,
    message: `${label}: the stream opened the ${open.channel} block "${open.id}" but never sent its ${open.terminal} part (provider contract violation)`,
  });
}

/** A cut or unfinished call as an operator reads it: its tool when the stream named one, and its wire id. */
export function cutCallLabel(call: CutToolCall): string {
  return call.name === undefined ? `tool-call id "${call.id}"` : `"${call.name}" (tool-call id "${call.id}")`;
}

const UNKNOWN_PART_KIND = "frame type" satisfies WitnessKind;

/** Hands one part to the stage its role names. A part type the table does not name is a newer SDK's: it is witnessed
 *  and the turn goes on. Each branch narrows `part` to that role's members, so the closing check leaves `never` only
 *  while every named role is dispatched. */
function foldPart(acc: Accumulator, part: LanguageModelV4StreamPart, callbacks: DrainCallbacks, witness: WitnessBook | undefined): void {
  if (!Object.hasOwn(PART_ROLE, part.type)) {
    witness?.add(UNKNOWN_PART_KIND, part.type);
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
    assertNever(part, "foldPart");
  }
}

export async function drainStream(stream: ReadableStream<LanguageModelV4StreamPart>, callbacks: DrainCallbacks, witness?: WitnessBook): Promise<StreamDrain> {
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
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      callbacks.onPart?.();
      foldPart(acc, value, callbacks, witness);
    }
  } finally {
    reader.releaseLock();
  }
  // An `interrupted` finish is the SDK's own word for a stream that ended with no completion signal: the same cut.
  if (acc.finish === undefined || acc.finish.unified === INTERRUPTED_FINISH || isSynthesizedFinish(acc.finish, acc.usage)) {
    throw new ProviderError({ kind: "truncated", retryable: true, message: `${callbacks.label}: ${STREAM_CUT_WITHOUT_FINISH_PART} (truncated turn)` });
  }
  refuseOnUnfinishedChannel(acc, callbacks.label);
  // A tool-input triple that never reached its mandatory terminal `tool-call` part (see the arm in
  // `applyContentPart`) would leave the turn with the prose around a call that does not exist. The `tool-call`
  // part carries the triple's id as `toolCallId`, so that is the key both sides share.
  const unfinished = [...acc.toolInputsStarted.entries()]
    .filter(([id]) => !(acc.toolCalls.some((call) => call.toolCallId === id) || acc.providerItems.some((item) => item.toolCallId === id)))
    .map(([id, name]): CutToolCall => ({ id, name }));
  // The length-cut exemption of `refuseOnUnfinishedChannel`, for a call: the cap ended generation inside the
  // arguments (Anthropic ends on `max_tokens` with no `content_block_stop` for the block), so the call has no end and
  // the turn keeps what came before it. The caller decides what a cut call costs a turn that needed one.
  const [broken] = acc.finish.unified === LENGTH_FINISH ? [] : unfinished;
  if (broken !== undefined) {
    throw new ProviderError({
      kind: "truncated",
      retryable: true,
      message: `${callbacks.label}: the stream sent tool-input deltas for ${cutCallLabel(broken)} but no terminal tool-call part (provider contract violation)`,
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
