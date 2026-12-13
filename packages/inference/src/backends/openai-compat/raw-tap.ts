// The openai-compat wire's raw-chunk tap: what the SDKs' schemas strip before the fold sees it. Three jobs, one door.
//
// 1. A refusal is mapped. OpenAI streams a refusal on its own channel: `delta.refusal` on chat-completions,
//    `response.refusal.*` on `/responses`, and the refusal parts of a finished message item. Both SDKs stream each
//    refusal piece as an ordinary text delta of its own, right after the raw chunk that carried it, and never mark it.
//    The tap claims exactly those deltas (`claimsText`), so a refused turn keeps an empty reply, and the words land on
//    the existing `refusal` ChatEvent that the anthropic-messages and google wires emit, with the turn's finish
//    `content-filter` (`filteredFinish`). A finished message item's refusal parts stream no text, so they are read only.
//
// 2. A key, frame type or item no table names is witnessed, not fatal. A vendor adding a delta key, a frame type or an
//    output item type must never break a route, so the turn goes on and carries an `unmodelled_wire_field` warning
//    naming the thing and the route, and the log says so once per route and key. The turn is refused only when the
//    unread thing may have been the answer: it ended with no content after something unread arrived, and no finish (the
//    output cap, a filter) says why. The warning, the log and the backstop are `backends/wire/unmodelled-witness.ts`'s,
//    shared with every wire.
//
// The home is the SDK's raw-chunk tap (`includeRawChunks` plus `drainStream`'s `onRaw`), the door the Google wire reads
// its raw frames through. A fetch-level rewrite would have to re-encode the SSE bytes to smuggle a refusal past a
// schema that has no field for it, and the capture would then hold bytes the vendor never sent.
//
// 3. The fingerprint on a `raw-chunk` transport (`Transport.fingerprint` in `model.ts`). `@ai-sdk/openai`'s chat chunk
//    schema models no `system_fingerprint` and its factory has no metadata hook, so the vendor's per-generation
//    fingerprint is read off the raw chunk here and filed under the key the fold reads (`foldTap`). An `extractor`
//    transport uses the compatible package's own `metadataExtractor` hook for the same field (`system-fingerprint.ts`).
//
// A tap is per attempt: a pre-commit retry redials and must not inherit the first attempt's words.
//
// The delta table: a key whose value is `null` is absent (OpenAI sends `"refusal": null` on every ordinary delta). A key
// the row's `reasoningKeys` names is the row's own reasoning spelling, which the fetch seam copies onto
// `reasoning_content` before the SDK parses. A key a route is seen to send that no table names becomes a table row once a
// witness shows it.

import type { ChatDeltaKey, RouteKey, SamplerKnob } from "@orb/contracts/inference";
import { CHAT_DELTA_KEY, CHAT_DELTA_KEYS, WARNING_CODE } from "@orb/contracts/inference";
import { z } from "zod";
import { quotedText, scrubbedText } from "#backends/http";
import { filteredFinish } from "#backends/language-model";
import type { DrainCallbacks, MetadataTable, StreamDrain, WitnessBook } from "#backends/wire";
import { foldUnnamedFields, foldWitnesses, hasOutcome, witnessBook, witnessUnnamedFields } from "#backends/wire";
import type { ProviderScrubSet, RefusalEvent, ScrubbedText, ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import type { ProviderLogger, WitnessLog } from "#src/contract/http.ts";
import type { ReadVerdict } from "#src/contract/wire-vocabulary.ts";
import { SYSTEM_FINGERPRINT_WIRE_KEY } from "#src/contract/wire-vocabulary.ts";
import { adjustedKnobOf } from "#src/plan/sampling.ts";
import {
  isModelledResponsesFrame,
  RESPONSES_OUTPUT_ITEM_ADDED,
  RESPONSES_OUTPUT_ITEM_DONE,
  RESPONSES_REFUSAL_DELTA,
  RESPONSES_REFUSAL_DONE,
} from "./responses-dialect.ts";
import { unreadRouterMembers } from "./router-frames.ts";
import { SERVICE_TIER_KEY } from "./service-tier.ts";
import { systemFingerprintBag } from "./system-fingerprint.ts";

const REFUSAL_CATEGORY = "refusal";
const REFUSAL_KEY = CHAT_DELTA_KEY.refusal;
const OUTPUT_ITEM_FRAMES = [RESPONSES_OUTPUT_ITEM_ADDED, RESPONSES_OUTPUT_ITEM_DONE] as const;
const REFUSAL_PART = "refusal";

/** One attempt's reader of the raw stream. */
export interface RawTap {
  /** Fed every raw chunk. Never throws: an unread thing is recorded for {@link foldTap}. */
  readonly onRaw: NonNullable<DrainCallbacks["onRaw"]>;
  /** Claims the next text delta when it is the refusal piece the last raw chunks carried, in arrival order. */
  readonly claimsText: NonNullable<DrainCallbacks["claimsText"]>;
  /** The refusal the watched stream carried, or `null` when it carried none. */
  readonly eventOf: (model: string, at: number, secrets: ProviderScrubSet) => RefusalEvent | null;
  /** What the stream carried that no table names, once each, in arrival order: the raw chunks this tap reads, and the
   *  stream parts the drain is handed it for (a newer SDK's part type). */
  readonly book: WitnessBook;
  /** The vendor's `system_fingerprint` when this tap reads it (a `raw-chunk` transport), else `undefined`. */
  readonly fingerprint?: () => string | undefined;
  /** One warning per sampler the server reported it left out or ran at another value. */
  readonly samplerWarnings: (secrets: ProviderScrubSet) => readonly ScrubbedWarning[];
  /** The service tier the stream last reported, which neither SDK's chat chunk schema keeps. */
  readonly serviceTier: () => string | undefined;
}

const FORWARDED_PREFIX = "forwarded: ";
const WITNESSED_PREFIX = "witnessed: ";
const ROUTER_PREFIX = "router: ";
const UNSENT_PREFIX = "unsent: ";
// `forwarded`: the SDK folds it. `read`: this tap folds it. `witnessed`: known, and the SDK package strips it.
// `router`: the router frames read its members, and each member they cannot read is witnessed here. `unsent`: known,
// and it carries nothing this route can show or send back, so it is neither read nor witnessed.
type DeltaHandling =
  | `${typeof FORWARDED_PREFIX}${string}`
  | ReadVerdict
  | `${typeof WITNESSED_PREFIX}${string}`
  | `${typeof ROUTER_PREFIX}${string}`
  | `${typeof UNSENT_PREFIX}${string}`;

const COMPAT_STRIPS = "the openai-compatible SDK's chunk schema strips it";
const OPENAI_STRIPS = "the openai SDK's chat chunk schema has no such key";
const ROUTER_FRAMES_READ = "router: the router frames read its members (`openai-compat/router-frames.ts`)";
const REFUSAL_READ = "read: the raw-chunk tap turns it into a refusal event";
// Gemini's compatible layer puts a thought's signature on a delta of its own, so a capped all-thought reply is that one
// delta. The tool-call copy rides `tool_calls[].extra_content`, which the compatible SDK reads; a text part has no
// field to send this one back on, and the signature is no answer.
const THOUGHT_SIGNATURE_UNSENT = "unsent: a thought's signature, which no text part of this route sends back";
// Some LiteRouter upstreams repeat the choice's own `index` on the delta beside an empty `content`; it names no content.
const CHOICE_INDEX_UNSENT = "unsent: the choice's index repeated on the delta, which names no content";

/** One SDK package's verdict per delta key. Total over the keys, and each transport (`Transport.deltaHandling` in
 *  `model.ts`) names its package's table, so a key added to the tuple needs a verdict in every table and a transport
 *  needs a table. */
export type ChatDeltaHandling = Readonly<Record<ChatDeltaKey, DeltaHandling>>;

/** `@ai-sdk/openai`'s chat model. */
export const OPENAI_DELTA_HANDLING: ChatDeltaHandling = {
  role: "forwarded: the SDK's delta schema reads it",
  content: "forwarded: the SDK folds it into text",
  [CHAT_DELTA_KEY.reasoningContent]: `witnessed: ${OPENAI_STRIPS}`,
  reasoning: `witnessed: ${OPENAI_STRIPS}`,
  [CHAT_DELTA_KEY.toolCalls]: "forwarded: the SDK assembles the tool calls",
  refusal: REFUSAL_READ,
  [CHAT_DELTA_KEY.reasoningDetails]: `witnessed: ${OPENAI_STRIPS}`,
  images: `witnessed: ${OPENAI_STRIPS}`,
  annotations: "forwarded: the SDK emits them as sources",
  [CHAT_DELTA_KEY.extraContent]: THOUGHT_SIGNATURE_UNSENT,
  index: CHOICE_INDEX_UNSENT,
};

/** `@ai-sdk/openai-compatible`'s chat model. */
export const COMPATIBLE_DELTA_HANDLING: ChatDeltaHandling = {
  role: "forwarded: the SDK's delta schema reads it",
  content: "forwarded: the SDK folds it into text",
  [CHAT_DELTA_KEY.reasoningContent]: "forwarded: the SDK folds it into reasoning",
  reasoning: "forwarded: the SDK folds it into reasoning",
  [CHAT_DELTA_KEY.toolCalls]: "forwarded: the SDK assembles the tool calls",
  refusal: REFUSAL_READ,
  [CHAT_DELTA_KEY.reasoningDetails]: `witnessed: ${COMPAT_STRIPS}`,
  images: `witnessed: ${COMPAT_STRIPS}`,
  annotations: `witnessed: ${COMPAT_STRIPS}`,
  [CHAT_DELTA_KEY.extraContent]: THOUGHT_SIGNATURE_UNSENT,
  index: CHOICE_INDEX_UNSENT,
};

/** The compatible chat model behind the router frames. */
export const ROUTER_DELTA_HANDLING: ChatDeltaHandling = {
  role: "forwarded: the SDK's delta schema reads it",
  content: "forwarded: the SDK folds it into text",
  [CHAT_DELTA_KEY.reasoningContent]: "forwarded: the SDK folds it into reasoning",
  reasoning: "forwarded: the SDK folds it into reasoning",
  [CHAT_DELTA_KEY.toolCalls]: "forwarded: the SDK assembles the tool calls",
  refusal: REFUSAL_READ,
  [CHAT_DELTA_KEY.reasoningDetails]: ROUTER_FRAMES_READ,
  images: ROUTER_FRAMES_READ,
  annotations: ROUTER_FRAMES_READ,
  [CHAT_DELTA_KEY.extraContent]: THOUGHT_SIGNATURE_UNSENT,
  index: CHOICE_INDEX_UNSENT,
};

/** Every output item type the SDK's `response.output_item.added/done` schemas model (`openaiResponsesModeledOutputItemTypes`
 *  in `@ai-sdk/openai`). An item type outside this list is witnessed. */
export const RESPONSES_ITEM_KINDS = [
  "apply_patch_call",
  "code_interpreter_call",
  "compaction",
  "computer_call",
  "custom_tool_call",
  "file_search_call",
  "function_call",
  "image_generation_call",
  "local_shell_call",
  "mcp_approval_request",
  "mcp_call",
  "mcp_list_tools",
  "message",
  "program",
  "program_output",
  "reasoning",
  "shell_call",
  "shell_call_output",
  "tool_search_call",
  "tool_search_output",
  "web_search_call",
] as const;
type ResponsesItemKind = (typeof RESPONSES_ITEM_KINDS)[number];

// What the SDK makes of each modelled item type. Total over `RESPONSES_ITEM_KINDS`, so a member without a
// verdict fails `tsc`.
const RESPONSES_ITEM_HANDLING = {
  ["apply_patch_call"]: "a provider-executed tool call",
  ["code_interpreter_call"]: "a provider-executed tool call",
  compaction: "a custom compaction part",
  ["computer_call"]: "a provider-executed tool call",
  ["custom_tool_call"]: "a tool call",
  ["file_search_call"]: "a provider-executed tool call",
  ["function_call"]: "a tool call",
  ["image_generation_call"]: "a provider-executed tool call",
  ["local_shell_call"]: "a tool call",
  ["mcp_approval_request"]: "a provider-executed call and its approval request",
  ["mcp_call"]: "a provider-executed tool call",
  ["mcp_list_tools"]: "a tool listing the fold does not replay",
  message: "the reply text",
  program: "a provider-executed call",
  ["program_output"]: "a provider-executed result",
  reasoning: "reasoning parts",
  ["shell_call"]: "a tool call",
  ["shell_call_output"]: "a provider-executed tool result",
  ["tool_search_call"]: "a provider-executed tool call",
  ["tool_search_output"]: "a provider-executed tool result",
  ["web_search_call"]: "a provider-executed tool call",
} as const satisfies Record<ResponsesItemKind, string>;

// One sampler the server changed: `effective` is `null` when it was left out.
const samplerChangeSchema = z.looseObject({
  parameter: z.string(),
  requested: z.unknown(),
  effective: z.unknown(),
  reason: z.string().optional().catch(undefined),
});
type SamplerChange = z.infer<typeof samplerChangeSchema>;

const chatChunkSchema = z.looseObject({
  choices: z.array(z.looseObject({ delta: z.record(z.string(), z.unknown()).nullish() })).nullish(),
  [SYSTEM_FINGERPRINT_WIRE_KEY]: z.string().min(1).nullish().catch(null),
  // A router that omits or clamps a sampler names it on the chunk that carries the usage (NanoGPT's chat page).
  ["dropped_sampler_parameters"]: z.array(z.string()).nullish().catch(null),
  ["effective_sampler_parameters"]: z
    .array(z.unknown())
    .transform((values) => values.flatMap((value) => samplerChangeSchema.safeParse(value).data ?? []))
    .nullish()
    .catch(null),
  [SERVICE_TIER_KEY]: z.string().min(1).nullish().catch(null),
});

const responsesFrameSchema = z.looseObject({
  type: z.string(),
  delta: z.string().optional(),
  refusal: z.string().optional(),
  item: z
    .looseObject({
      type: z.string().optional(),
      content: z.array(z.looseObject({ type: z.string(), refusal: z.string().optional() })).nullish(),
    })
    .optional(),
  response: z.looseObject({ [SERVICE_TIER_KEY]: z.string().min(1).nullish().catch(null) }).optional(),
});

// What one SDK package makes of a delta key the vendor sent, or `undefined` for a key outside the table. Walks the tuple
// so the index stays a literal.
function deltaHandlingOf(handling: ChatDeltaHandling, key: string): DeltaHandling | undefined {
  const found = CHAT_DELTA_KEYS.find((known) => known === key);
  return found === undefined ? undefined : handling[found];
}

// What the SDK makes of an item type, or `undefined` when the type is outside the table. Walks the tuple so the index
// stays a literal.
function itemHandlingOf(type: string): string | undefined {
  const found = RESPONSES_ITEM_KINDS.find((kind) => kind === type);
  return found === undefined ? undefined : RESPONSES_ITEM_HANDLING[found];
}

function refusalEventOf(text: string, model: string, at: number, secrets: ProviderScrubSet): RefusalEvent | null {
  return text === ""
    ? null
    : {
        kind: "refusal",
        at,
        model: scrubbedText(model, secrets),
        category: ownText`${REFUSAL_CATEGORY}`,
        explanation: quotedText(text, secrets),
        retried: false,
        fallbackModel: null,
      };
}

interface DeltaContext {
  readonly handling: ChatDeltaHandling;
  readonly ownReasoning: readonly string[];
  readonly book: WitnessBook;
}

// The refusal words one delta key carries (empty for every other key), and the key witnessed when no table reads it.
// A `null` key is absent, and a key the row names as its own reasoning spelling is read upstream.
function refusalWordsOfDeltaKey(context: DeltaContext, key: string, value: unknown): string {
  if (value === null || value === undefined || context.ownReasoning.includes(key)) {
    return "";
  }
  const handling = deltaHandlingOf(context.handling, key);
  if (handling === undefined || handling.startsWith(WITNESSED_PREFIX)) {
    context.book.add("delta key", key);
    return "";
  }
  if (handling.startsWith(ROUTER_PREFIX)) {
    for (const thing of unreadRouterMembers(key, value)) {
      context.book.add(thing.kind, thing.name);
    }
    return "";
  }
  if (key !== REFUSAL_KEY) {
    return "";
  }
  if (typeof value !== "string") {
    context.book.add("delta key", key);
    return "";
  }
  return value;
}

// The refusal pieces raw chunks carried and the SDK has yet to stream as text, oldest first. The SDK streams each piece
// as its own delta after the chunk's content, so a delta is claimed only when it is the oldest piece exactly.
function refusalPieces(): { readonly add: (piece: string) => void; readonly claims: RawTap["claimsText"] } {
  const pending: string[] = [];
  return {
    add: (piece): void => {
      if (piece !== "") {
        pending.push(piece);
      }
    },
    claims: (text): boolean => {
      if (pending[0] !== text) {
        return false;
      }
      pending.shift();
      return true;
    },
  };
}

function jsonText(value: unknown): string {
  return value === undefined ? "nothing" : JSON.stringify(value);
}

// The warnings a server's own sampler report earns: a left-out sampler names its knob where the route's spelling
// maps back to one, and a sampler run at another value says what ran.
function samplerWarningsOf(
  dropped: ReadonlySet<string>,
  changes: readonly SamplerChange[],
  knobOfKey: (key: string) => SamplerKnob | undefined,
  secrets: ProviderScrubSet,
): ScrubbedWarning[] {
  const left = new Set([...dropped, ...changes.filter((change) => change.effective === null).map((change) => change.parameter)]);
  const leftOut = [...left].map((name): ScrubbedWarning => {
    const sampler = knobOfKey(name);
    const knob = sampler === undefined ? undefined : adjustedKnobOf(sampler);
    return {
      code: WARNING_CODE.sdkUnsupportedSetting,
      ...(knob === undefined ? {} : { knob }),
      message: ownText`the server left out "${scrubbedText(name, secrets)}": no route it chose for this model takes it`,
    };
  });
  const changed = changes
    .filter((change) => change.effective !== null && !left.has(change.parameter))
    .map(
      (change): ScrubbedWarning => ({
        code: WARNING_CODE.sdkCompatibility,
        message: scrubbedText(
          `the server ran "${change.parameter}" at ${jsonText(change.effective)} where ${jsonText(change.requested)} was asked${change.reason === undefined ? "" : ` (${change.reason})`}`,
          secrets,
        ),
      }),
    );
  return [...leftOut, ...changed];
}

const FINGERPRINT_READERS = ["raw-chunk", "extractor"] as const;
/** Where a route reads the vendor fingerprint: the raw tap, from the chunk, or the package's metadata extractor. */
export type FingerprintReader = (typeof FINGERPRINT_READERS)[number];

/** The chat-completions tap: reads `delta.refusal` into one refusal and witnesses any other delta key the route's
 *  SDK would strip. `reasoningKeys` are the row's own reasoning spellings. */
export function chatCompletionsTap(args: {
  /** The route's SDK package's delta verdicts (`Transport.deltaHandling`). */
  readonly handling: ChatDeltaHandling;
  /** Where the route's transport reads the vendor fingerprint; `raw-chunk` makes this tap its reader. */
  readonly fingerprint: FingerprintReader;
  readonly reasoningKeys: readonly string[] | undefined;
  /** The knob a body key this route spells carries, so a server's report of a key names the knob. */
  readonly samplerKnobOfKey: (key: string) => SamplerKnob | undefined;
}): RawTap {
  const book = witnessBook();
  const context: DeltaContext = { handling: args.handling, ownReasoning: args.reasoningKeys ?? [], book };
  let words = "";
  const pieces = refusalPieces();
  let fingerprint: string | undefined;
  const dropped = new Set<string>();
  const changes: SamplerChange[] = [];
  let serviceTier: string | undefined;
  return {
    onRaw: (raw): void => {
      const chunk = chatChunkSchema.safeParse(raw);
      if (!chunk.success) {
        return;
      }
      fingerprint = fingerprint ?? chunk.data[SYSTEM_FINGERPRINT_WIRE_KEY] ?? undefined;
      for (const name of chunk.data["dropped_sampler_parameters"] ?? []) {
        dropped.add(name);
      }
      changes.push(...(chunk.data["effective_sampler_parameters"] ?? []));
      serviceTier = chunk.data[SERVICE_TIER_KEY] ?? serviceTier;
      const deltas = (chunk.data.choices ?? []).flatMap((choice) => Object.entries(choice.delta ?? {}));
      for (const [key, value] of deltas) {
        const piece = refusalWordsOfDeltaKey(context, key, value);
        words += piece;
        pieces.add(piece);
      }
    },
    claimsText: pieces.claims,
    eventOf: (model, at, secrets): RefusalEvent | null => refusalEventOf(words, model, at, secrets),
    book,
    serviceTier: (): string | undefined => serviceTier,
    ...(args.fingerprint === "raw-chunk" ? { fingerprint: (): string | undefined => fingerprint } : {}),
    samplerWarnings: (secrets) => samplerWarningsOf(dropped, changes, args.samplerKnobOfKey, secrets),
  };
}

function witnessResponsesFrame(book: WitnessBook, type: string, itemType: string | undefined): void {
  if (!isModelledResponsesFrame(type)) {
    book.add("frame type", type);
  }
  if (OUTPUT_ITEM_FRAMES.some((kind) => kind === type) && itemType !== undefined && itemHandlingOf(itemType) === undefined) {
    book.add("output item type", itemType);
  }
}

/** The `/responses` tap. The refusal text is the done frame's own, else the deltas before it, else the refusal parts of a
 *  finished message item (the SDK strips a message item's content, so a vendor that sends the refusal only there would
 *  otherwise read as an empty reply). A frame type outside the frame table and an output item type outside the item
 *  table are witnessed. */
export function responsesTap(): RawTap {
  const book = witnessBook();
  let streamed = "";
  let final: string | undefined;
  let inItems = "";
  let serviceTier: string | undefined;
  const pieces = refusalPieces();
  return {
    claimsText: pieces.claims,
    onRaw: (raw): void => {
      const frame = responsesFrameSchema.safeParse(raw);
      if (!frame.success) {
        return;
      }
      const { type, item } = frame.data;
      witnessResponsesFrame(book, type, item?.type);
      // The created frame echoes the asked tier and the completed frame states the one that served, so the last wins.
      serviceTier = frame.data.response?.[SERVICE_TIER_KEY] ?? serviceTier;
      if (type === RESPONSES_REFUSAL_DELTA) {
        streamed += frame.data.delta ?? "";
        pieces.add(frame.data.delta ?? "");
      } else if (type === RESPONSES_REFUSAL_DONE) {
        final = frame.data.refusal;
      }
      if (type === RESPONSES_OUTPUT_ITEM_DONE) {
        inItems += (item?.content ?? []).map((part) => (part.type === REFUSAL_PART ? (part.refusal ?? "") : "")).join("");
      }
    },
    eventOf: (model, at, secrets): RefusalEvent | null => refusalEventOf(final ?? (streamed === "" ? inItems : streamed), model, at, secrets),
    book,
    samplerWarnings: () => [],
    serviceTier: (): string | undefined => serviceTier,
  };
}

interface FoldTapArgs {
  readonly tap: RawTap | undefined;
  readonly drained: StreamDrain;
  readonly model: string;
  readonly at: number;
  readonly label: ScrubbedText;
  // The route the payload came from.
  readonly route: RouteKey;
  // What the server-chosen names the witnesses report are scrubbed of.
  readonly secrets: ProviderScrubSet;
  // The key the fold reads the vendor bag from, which a tap-read fingerprint is filed under.
  readonly providerMetadataKey: string;
  // The verdict table of the bag the transport's SDK files under that key.
  readonly metadataFields: MetadataTable;
  readonly warnings: ScrubbedWarning[];
  readonly log: ProviderLogger;
  // The backend's record of what it has already logged.
  readonly logged: WitnessLog;
}

/** What a drained turn becomes once its attempt's tap is read: the drain the result folds from, and the refusal
 *  events to append to it. Each witnessed thing is warned and a turn that ends with no content after something unread
 *  arrived and no finish explains it is refused (`foldWitnesses`). A refusal is an answer, so it never trips the backstop. */
export function foldTap(args: FoldTapArgs): { readonly drain: StreamDrain; readonly events: readonly RefusalEvent[] } {
  const { tap, drained } = args;
  const refusal = tap?.eventOf(args.model, args.at, args.secrets) ?? null;
  args.warnings.push(...(tap?.samplerWarnings(args.secrets) ?? []));
  foldWitnesses({
    report: tap?.book.report() ?? { things: [], truncated: false },
    answered: refusal !== null || hasOutcome(drained),
    label: args.label,
    route: args.route,
    secrets: args.secrets,
    warnings: args.warnings,
    log: args.log,
    logged: args.logged,
  });
  const fields = witnessBook();
  witnessUnnamedFields(fields, args.metadataFields, drained.providerMetadata?.[args.providerMetadataKey]);
  foldUnnamedFields(fields.report(), {
    label: args.label,
    route: args.route,
    secrets: args.secrets,
    warnings: args.warnings,
    log: args.log,
    logged: args.logged,
  });
  const fingerprinted = withFingerprint(drained, tap?.fingerprint?.(), args.providerMetadataKey);
  return refusal === null ? { drain: fingerprinted, events: [] } : { drain: filteredFinish(fingerprinted), events: [refusal] };
}

// The drain with the tap's fingerprint filed in its vendor bag, which the SDK left without one.
function withFingerprint(drain: StreamDrain, fingerprint: string | undefined, key: string): StreamDrain {
  const bag = systemFingerprintBag(key, fingerprint);
  return bag === undefined ? drain : { ...drain, providerMetadata: { ...drain.providerMetadata, [key]: { ...drain.providerMetadata?.[key], ...bag[key] } } };
}
