// The openai-compat wire's REFUSAL READER, the OpenAI half of the plan's rule that a refused turn is never an empty
// success. OpenAI streams a refusal on its own channel: `delta.refusal` on chat-completions and `response.refusal.*`
// on `/responses`. Neither SDK models it (`@ai-sdk/openai-compatible` and `@openrouter/ai-sdk-provider` strip the
// delta key; `@ai-sdk/openai`'s catch-all drops the frames), so a refused turn used to resolve with an empty reply
// and a plain `stop`.
//
// THE HOME is the SDK's raw-chunk tap (`includeRawChunks` + `drainStream`'s `onRaw`), the door the Google wire reads
// its raw frames through. A fetch-level rewrite would have to re-encode the SSE bytes to smuggle a refusal past a
// schema that has no field for it, and the capture would then hold bytes the vendor never sent.
//
// A tap is per ATTEMPT: a pre-commit retry redials and must not inherit the first attempt's text. The refusal lands on
// the EXISTING `refusal` ChatEvent that the anthropic-messages and google wires emit, and the turn's finish becomes
// `content-filter` (`filteredFinish`), so every consumer that reads either signal sees the refusal.
//
// THE DELTA TABLE is the chat-completions allowlist one level below the frame. Each SDK's chunk schema strips a delta
// key it does not model, so a key outside the dialect's table is a NAMED refusal instead of a silent drop (decision
// 18). A key whose value is `null` is absent: OpenAI sends `"refusal": null` on every ordinary delta. A key the
// row's `reasoningKeys` names is the row's own reasoning spelling, which the fetch seam copies onto
// `reasoning_content` before the SDK parses.

import type { Dialect } from "@orb/contracts/inference";
import { z } from "zod";
import type { ChatEvent } from "#contract";
import { ProviderError } from "#contract";
import type { DrainCallbacks, StreamDrain } from "#src/contract/v4.ts";
import { filteredFinish } from "../v4/stream.ts";

/** The `/responses` frame types that carry a refusal; `responses-dialect.ts` lists them as `read` frames. */
export const RESPONSES_REFUSAL_DELTA = "response.refusal.delta";
export const RESPONSES_REFUSAL_DONE = "response.refusal.done";

const REFUSAL_CATEGORY = "refusal";
const REFUSAL_KEY = "refusal";
const REFUSED_PREFIX = "refused: ";

type RefusalEvent = Extract<ChatEvent, { readonly kind: "refusal" }>;

/** One attempt's reader of the raw stream. */
export interface RefusalTap {
  /** Fed every raw chunk; throws a named `ProviderError` for a chunk it must refuse. */
  readonly onRaw: NonNullable<DrainCallbacks["onRaw"]>;
  /** The refusal the watched stream carried, or `null` when it carried none. */
  readonly eventOf: (model: string, at: number) => RefusalEvent | null;
}

/** Every delta key a chat-completions vendor is known to send that either SDK models, reads here or refuses. */
const CHAT_DELTA_KEYS = ["role", "content", "reasoning_content", "reasoning", "tool_calls", "refusal", "reasoning_details", "images", "annotations"] as const;
type ChatDeltaKey = (typeof CHAT_DELTA_KEYS)[number];
type DeltaHandling = `forwarded: ${string}` | `read: ${string}` | `refused: ${string}`;

const COMPAT_STRIPS = "the openai-compatible SDK's chunk schema strips it";
const OPENROUTER_STRIPS = "the openrouter SDK's chunk schema has no such key";
const REFUSAL_READ = "read: the raw-chunk tap turns it into a refusal event";

/** The verdict per delta key and dialect. Total over both axes, so a key added to the tuple needs a verdict in every
 *  dialect and a dialect added to the union needs a table. */
const CHAT_DELTA_HANDLING = {
  "openai-compatible": {
    role: "forwarded: the SDK's delta schema reads it",
    content: "forwarded: the SDK folds it into text",
    ["reasoning_content"]: "forwarded: the SDK folds it into reasoning",
    reasoning: "forwarded: the SDK folds it into reasoning",
    ["tool_calls"]: "forwarded: the SDK assembles the tool calls",
    refusal: REFUSAL_READ,
    ["reasoning_details"]: `refused: ${COMPAT_STRIPS}`,
    images: `refused: ${COMPAT_STRIPS}`,
    annotations: `refused: ${COMPAT_STRIPS}`,
  },
  openrouter: {
    role: "forwarded: the SDK's delta schema reads it",
    content: "forwarded: the SDK folds it into text",
    ["reasoning_content"]: `refused: ${OPENROUTER_STRIPS}`,
    reasoning: "forwarded: the SDK folds it into reasoning",
    ["tool_calls"]: "forwarded: the SDK assembles the tool calls",
    refusal: REFUSAL_READ,
    ["reasoning_details"]: "forwarded: the SDK keeps the replayable reasoning details",
    images: "forwarded: the SDK emits them as files",
    annotations: "forwarded: the SDK emits them as sources",
  },
} as const satisfies Record<Dialect, Record<ChatDeltaKey, DeltaHandling>>;

const chatChunkSchema = z.looseObject({
  choices: z.array(z.looseObject({ delta: z.record(z.string(), z.unknown()).nullish() })).nullish(),
});

const responsesFrameSchema = z.looseObject({
  type: z.string(),
  delta: z.string().optional(),
  refusal: z.string().optional(),
});

function deltaHandlingOf(dialect: Dialect, key: string): DeltaHandling | undefined {
  const table: Readonly<Record<string, DeltaHandling>> = CHAT_DELTA_HANDLING[dialect];
  return table[key];
}

function refusalEventOf(text: string, model: string, at: number): RefusalEvent | null {
  return text === "" ? null : { kind: "refusal", at, model, category: REFUSAL_CATEGORY, explanation: text, retried: false, fallbackModel: null };
}

function refuseDelta(args: { readonly label: string; readonly dialect: Dialect; readonly key: string; readonly because: string }): never {
  throw new ProviderError({
    kind: "invalid",
    retryable: false,
    message: `${args.label}: the ${args.dialect} chat-completions stream sent the delta key "${args.key}", and ${args.because}`,
  });
}

interface DeltaContext {
  readonly dialect: Dialect;
  readonly label: string;
  readonly ownReasoning: readonly string[];
}

/** The refusal words one delta key carries (empty for every other key); a key the dialect's SDK would strip is refused
 *  by name. A `null` key is absent, and a key the row names as its own reasoning spelling is read upstream. */
function refusalWordsOfDeltaKey(context: DeltaContext, key: string, value: unknown): string {
  if (value === null || value === undefined || context.ownReasoning.includes(key)) {
    return "";
  }
  const { dialect, label } = context;
  const handling = deltaHandlingOf(dialect, key);
  if (handling === undefined) {
    return refuseDelta({ label, dialect, key, because: "the SDK's chunk schema would drop it silently" });
  }
  if (handling.startsWith(REFUSED_PREFIX)) {
    return refuseDelta({ label, dialect, key, because: handling.slice(REFUSED_PREFIX.length) });
  }
  if (key !== REFUSAL_KEY) {
    return "";
  }
  return typeof value === "string" ? value : refuseDelta({ label, dialect, key, because: "it carried a value that is not text" });
}

/** The chat-completions tap: reads `delta.refusal` into one refusal and refuses any other delta key the dialect's SDK
 *  would strip. `reasoningKeys` are the row's own reasoning spellings. */
export function chatCompletionsRefusalTap(args: {
  readonly dialect: Dialect;
  readonly label: string;
  readonly reasoningKeys: readonly string[] | undefined;
}): RefusalTap {
  const context: DeltaContext = { dialect: args.dialect, label: args.label, ownReasoning: args.reasoningKeys ?? [] };
  let words = "";
  return {
    onRaw: (raw): void => {
      const chunk = chatChunkSchema.safeParse(raw);
      if (!chunk.success) {
        return;
      }
      const deltas = (chunk.data.choices ?? []).flatMap((choice) => Object.entries(choice.delta ?? {}));
      for (const [key, value] of deltas) {
        words += refusalWordsOfDeltaKey(context, key, value);
      }
    },
    eventOf: (model, at): RefusalEvent | null => refusalEventOf(words, model, at),
  };
}

/** The `/responses` tap: the refusal text is the done frame's own, or the deltas before it when no done frame came. */
export function responsesRefusalTap(): RefusalTap {
  let streamed = "";
  let final: string | undefined;
  return {
    onRaw: (raw): void => {
      const frame = responsesFrameSchema.safeParse(raw);
      if (!frame.success) {
        return;
      }
      if (frame.data.type === RESPONSES_REFUSAL_DELTA) {
        streamed += frame.data.delta ?? "";
      } else if (frame.data.type === RESPONSES_REFUSAL_DONE) {
        final = frame.data.refusal;
      }
    },
    eventOf: (model, at): RefusalEvent | null => refusalEventOf(final ?? streamed, model, at),
  };
}

/** What a drained turn becomes once its attempt's tap is read: the drain the result folds from, and the refusal
 *  events to append to it. */
export function foldRefusal(
  tap: RefusalTap | undefined,
  drained: StreamDrain,
  model: string,
  at: number,
): { readonly drain: StreamDrain; readonly events: readonly RefusalEvent[] } {
  const refusal = tap?.eventOf(model, at);
  return refusal === null || refusal === undefined ? { drain: drained, events: [] } : { drain: filteredFinish(drained), events: [refusal] };
}
