// The Anthropic Messages stream's EVENT vocabulary, screened at the fetch seam before the SDK parses it. The SDK's chunk
// schema (`anthropicChunkSchema`) is a closed discriminated union: an event type, a
// `content_block_start` block type or a `content_block_delta` delta type it does not model is a parse miss, which the
// stream turns into an `error` part, so a vendor that adds one would fail a turn that already has its answer.
//
// Such a thing is WITNESSED instead: the frame is withheld from the SDK, the name goes into the attempt's
// witness book, and the turn goes on; `foldWitnesses` warns once the turn is drained and refuses only when it ended with no
// content. An unknown block is withheld whole: its deltas and its stop carry its index, so they are dropped with it.
// What is withheld may also be content the stream then loses: a block, a delta, or an event carrying more than its type
// is recorded in a second book, `lost`, so a stream cut after one is refused rather than retried into the same frame.
// The tuples name the types the installed SDK's union models; a new type becomes a row once a witness shows it.

import { isPlainObject } from "@orb/kit/guards";
import { parseJsonText } from "@orb/kit/json";
import { CONTENT_TYPE, EVENT_STREAM, sseDataPayload, sseFrameTransform } from "#backends/http";
import type { WitnessBook, WitnessKind } from "#backends/wire";

/** The stream event types the installed SDK's chunk union models. */
export const EVENT_TYPES = [
  "message_start",
  "content_block_start",
  "content_block_delta",
  "content_block_stop",
  "error",
  "message_delta",
  "message_stop",
  "ping",
] as const;

/** The `content_block_start` block types the installed SDK's chunk union models. */
export const CONTENT_BLOCK_TYPES = [
  "text",
  "thinking",
  "tool_use",
  "redacted_thinking",
  "compaction",
  "server_tool_use",
  "mcp_tool_use",
  "mcp_tool_result",
  "web_fetch_tool_result",
  "web_search_tool_result",
  "code_execution_tool_result",
  "bash_code_execution_tool_result",
  "text_editor_code_execution_tool_result",
  "tool_search_tool_result",
  "advisor_tool_result",
  "fallback",
] as const;

/** The `content_block_delta` delta types the installed SDK's chunk union models. */
export const DELTA_TYPES = ["input_json_delta", "text_delta", "thinking_delta", "signature_delta", "compaction_delta", "citations_delta"] as const;

const BLOCK_START = "content_block_start" satisfies (typeof EVENT_TYPES)[number];
const BLOCK_DELTA = "content_block_delta" satisfies (typeof EVENT_TYPES)[number];
const BLOCK_STOP = "content_block_stop" satisfies (typeof EVENT_TYPES)[number];
const BLOCK_KIND = "content block type" satisfies WitnessKind;
const DELTA_KIND = "delta type" satisfies WitnessKind;
const EVENT_KIND = "event type" satisfies WitnessKind;
// The replacement of a withheld frame: nothing, not even its separator.
const WITHHELD = "";

function typeOf(value: unknown): string | undefined {
  return isPlainObject(value) && typeof value["type"] === "string" ? value["type"] : undefined;
}

function isKnown(types: readonly string[], type: string): boolean {
  return types.includes(type);
}

// What one reply's screen holds: where an unmodelled thing is recorded, where the ones that may have carried content are
// recorded again, and the indexes of the unknown blocks withheld so far, whose deltas and stop are withheld with them.
interface Screen {
  readonly book: WitnessBook;
  readonly lost: WitnessBook;
  readonly withheldBlocks: Set<number>;
}

// A `content_block_start` of a block type the SDK cannot model.
function screenBlockStart(screen: Screen, event: Record<string, unknown>): string | undefined {
  const block = typeOf(event["content_block"]);
  if (block === undefined || isKnown(CONTENT_BLOCK_TYPES, block)) {
    return undefined;
  }
  screen.book.add(BLOCK_KIND, block);
  screen.lost.add(BLOCK_KIND, block);
  if (typeof event["index"] === "number") {
    screen.withheldBlocks.add(event["index"]);
  }
  return WITHHELD;
}

// A frame of a block already withheld goes with it; a delta of a block the SDK models is read for its own type.
function screenBlockBody(screen: Screen, type: string, event: Record<string, unknown>): string | undefined {
  const index = event["index"];
  if (typeof index === "number" && screen.withheldBlocks.has(index)) {
    if (type === BLOCK_STOP) {
      screen.withheldBlocks.delete(index);
    }
    return WITHHELD;
  }
  const delta = typeOf(event["delta"]);
  if (type === BLOCK_DELTA && delta !== undefined && !isKnown(DELTA_TYPES, delta)) {
    screen.book.add(DELTA_KIND, delta);
    screen.lost.add(DELTA_KIND, delta);
    return WITHHELD;
  }
  return undefined;
}

// The replacement for one event: `WITHHELD` for a frame the SDK cannot model, `undefined` to forward it as sent.
function screenEvent(screen: Screen, event: Record<string, unknown>): string | undefined {
  const type = typeOf(event);
  if (type === undefined) {
    return undefined;
  }
  if (!isKnown(EVENT_TYPES, type)) {
    screen.book.add(EVENT_KIND, type);
    // An event that states more than its type may have carried the answer; a bare one (a keep-alive) carried nothing.
    if (Object.keys(event).length > 1) {
      screen.lost.add(EVENT_KIND, type);
    }
    return WITHHELD;
  }
  if (type === BLOCK_START) {
    return screenBlockStart(screen, event);
  }
  return type === BLOCK_DELTA || type === BLOCK_STOP ? screenBlockBody(screen, type, event) : undefined;
}

// The replacement for one SSE frame. Anything but one JSON object (a comment, a bare `event:`, a malformed line) rides on
// for the SDK to read as before.
function screenFrame(screen: Screen, frame: string): string | undefined {
  const payloads = frame.split("\n").flatMap((line) => sseDataPayload(line) ?? []);
  const [payload] = payloads;
  if (payloads.length !== 1 || payload === undefined) {
    return undefined;
  }
  const event = parseJsonText(payload);
  return isPlainObject(event) ? screenEvent(screen, event) : undefined;
}

/** The reply translator of one anthropic-messages call: it withholds every frame the SDK cannot model and records what it
 *  was in `book`, and in `lost` when it may have carried content. A non-SSE reply (an error body) rides untouched for the
 *  error classifier. */
export function anthropicEventStream(book: WitnessBook, lost: WitnessBook): (res: Response) => Promise<Response> {
  return (res) => {
    if (res.body === null || !(res.headers.get(CONTENT_TYPE) ?? "").includes(EVENT_STREAM)) {
      return Promise.resolve(res);
    }
    const screen: Screen = { book, lost, withheldBlocks: new Set() };
    const body = res.body.pipeThrough(sseFrameTransform((frame) => screenFrame(screen, frame)));
    return Promise.resolve(new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers }));
  };
}
