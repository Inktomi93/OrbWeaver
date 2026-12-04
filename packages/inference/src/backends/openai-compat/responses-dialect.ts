// The `/responses` reasoning-stream dialect AND the route's frame allowlist. DeepSeek streams reasoning as RAW
// `response.reasoning_text.delta/done` frames (`content_index`-addressed), a spelling `@ai-sdk/openai`'s chunk
// union never modeled: the SDK's catch-all arm silently converts every unknown frame to an `unknown_chunk` it
// ignores, so on this route the reasoning text would vanish — no error, no deltas, just silence (deepseek-v4-pro
// streams `reasoning_text.delta/done` and never a `reasoning_summary_*` event; the SDK models only the summary
// spelling). vLLM's `/responses` stream emits the same pair.
//
// The fix rewrites the frames onto the summary spelling the SDK DOES fold, at the fetch seam — the same door
// `ollama-native.ts` translates Ollama's native route through — so the SDK never sees a dialect it cannot parse.
// `reasoning_text.delta` → `reasoning_summary_text.delta` with `summary_index: 0` (the delta handler reads only
// item/delta — a synthetic one-index-0 part needs no `part.added`), and `reasoning_text.done` →
// `reasoning_summary_part.done`.
//
// THE ALLOWLIST is the same seam's second job. `RESPONSES_FRAME_HANDLING` names every frame type this route may
// receive and what happens to it: folded here, forwarded to the SDK, or dropped by the SDK's catch-all because it
// carries nothing the fold lacks. A frame type that is not in the table is a NAMED refusal — the SDK cannot map
// it, so letting it ride would be a silent drop, which is the defect this table exists to end. The table is
// pinned to the installed SDK: `@ai-sdk/openai@4.0.99`'s `openaiResponsesModeledChunkTypes` is the forwarded set.
//
// THE ITEM TABLE is the allowlist one level down. `response.output_item.added/done` are forwarded frames, but the
// SDK applies a second filter to them: an `item.type` outside its modelled set is turned into the same ignored
// `unknown_chunk`. `RESPONSES_ITEM_KINDS` is that set, so an item type the SDK would drop is a NAMED refusal too.
//
// THE REFUSAL FRAMES. `response.refusal.delta/done` are not in the SDK's chunk union, so its catch-all would drop them
// and the turn would resolve as an empty reply. They ride through untouched and are `read` off the SDK's raw-chunk tap
// (`responsesRefusalTap`), which lands them on a `refusal` event.
//
// THE GUARD IS NOT GATED ON THE SPELLING. Every `/responses` route installs this translator; only the table's
// CONTENT differs. On a `text` row the raw spelling is `mapped` (the rewrite below). On every other row it is a
// `refused:` verdict that names the missing feature — the same bytes would meet the SDK's catch-all and vanish,
// which is the one outcome this file may not allow.
//
// Framing, the buffer limit and the data-line spelling are `backends/http/sse.ts`'s; this file holds only the fold.

import type { JsonValue } from "@orb/kit/json";
import { parseJsonText } from "@orb/kit/json";
import { ProviderError } from "#contract";
import { encodeSseData, sseDataPayload, sseFrameTransform } from "../http/sse.ts";
import { RESPONSES_REFUSAL_DELTA, RESPONSES_REFUSAL_DONE } from "./refusal.ts";

const EVENT_PREFIX = "event:";
const DELTA = "response.reasoning_text.delta";
const DONE = "response.reasoning_text.done";
const SUMMARY_DELTA = "response.reasoning_summary_text.delta";
const SUMMARY_PART_DONE = "response.reasoning_summary_part.done";
const SSE_DONE = "[DONE]";
const ROUTE = "the openai-compat /responses wire";
const PAYLOAD_PREVIEW = 200;

/** Every frame type the `/responses` route may receive. A frame outside this list is refused by name. */
const RESPONSES_FRAME_KINDS = [
  // Folded onto the summary spelling this file rewrites below.
  DELTA,
  DONE,
  // Modelled by the SDK's chunk union (`openaiResponsesModeledChunkTypes`, @ai-sdk/openai@4.0.99): forwarded
  // untouched and folded into V4 stream parts by the SDK.
  "error",
  "response.apply_patch_call_operation_diff.delta",
  "response.apply_patch_call_operation_diff.done",
  "response.code_interpreter_call_code.delta",
  "response.code_interpreter_call_code.done",
  "response.completed",
  "response.created",
  "response.custom_tool_call_input.delta",
  "response.failed",
  "response.function_call_arguments.delta",
  "response.function_call_arguments.done",
  "response.image_generation_call.partial_image",
  "response.in_progress",
  "response.incomplete",
  "response.output_item.added",
  "response.output_item.done",
  "response.output_text.annotation.added",
  "response.output_text.delta",
  "response.reasoning_summary_part.added",
  "response.reasoning_summary_part.done",
  "response.reasoning_summary_text.delta",
  // The SDK's catch-all drops these; the raw-chunk tap reads them (see the header).
  RESPONSES_REFUSAL_DELTA,
  RESPONSES_REFUSAL_DONE,
  // Known vendor frames the SDK's catch-all drops: each repeats content the deltas/terminal already carried
  // (`response.output_text.done`, the content parts) or closes a summary spelling whose deltas already folded.
  "response.content_part.added",
  "response.content_part.done",
  "response.output_text.done",
  "response.reasoning_summary_text.done",
] as const;
type ResponsesFrameKind = (typeof RESPONSES_FRAME_KINDS)[number];
type FrameHandling = "mapped" | "forwarded" | `read: ${string}` | `dropped: ${string}` | `refused: ${string}`;

/** Every output item type the SDK's `response.output_item.added/done` schemas model (`@ai-sdk/openai@4.0.99`,
 *  `openaiResponsesModeledOutputItemTypes`). An item type outside this list is refused by name. */
const RESPONSES_ITEM_KINDS = [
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

/** What the SDK makes of each modelled item type. Total over {@link RESPONSES_ITEM_KINDS}, so a member without a
 *  verdict fails `tsc`; the refusal quotes this table so a reader sees what the route does model. */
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

const OUTPUT_ITEM_FRAMES: readonly ResponsesFrameKind[] = ["response.output_item.added", "response.output_item.done"];

/** The row's reasoning spelling decides WHICH table is walked (`contracts/src/inference/features.ts`
 *  `RESPONSES_REASONING_STREAMS`): `rewrite` is a `text` row whose raw frames this file folds onto the summary
 *  spelling; `guard` is every other row, where the same raw frames have no fold to land on. */
export type ResponsesFrameMode = "rewrite" | "guard";

const REFUSED_PREFIX = "refused: ";

/** The verdict per frame type. Total over {@link RESPONSES_FRAME_KINDS}, so a member without a verdict fails `tsc`. */
const RESPONSES_FRAME_HANDLING = {
  [DELTA]: "mapped",
  [DONE]: "mapped",
  error: "forwarded",
  "response.apply_patch_call_operation_diff.delta": "forwarded",
  "response.apply_patch_call_operation_diff.done": "forwarded",
  "response.code_interpreter_call_code.delta": "forwarded",
  "response.code_interpreter_call_code.done": "forwarded",
  "response.completed": "forwarded",
  "response.created": "forwarded",
  "response.custom_tool_call_input.delta": "forwarded",
  "response.failed": "forwarded",
  "response.function_call_arguments.delta": "forwarded",
  "response.function_call_arguments.done": "forwarded",
  "response.image_generation_call.partial_image": "forwarded",
  "response.in_progress": "forwarded",
  "response.incomplete": "forwarded",
  "response.output_item.added": "forwarded",
  "response.output_item.done": "forwarded",
  "response.output_text.annotation.added": "forwarded",
  "response.output_text.delta": "forwarded",
  "response.reasoning_summary_part.added": "forwarded",
  "response.reasoning_summary_part.done": "forwarded",
  "response.reasoning_summary_text.delta": "forwarded",
  [RESPONSES_REFUSAL_DELTA]: "read: the raw-chunk tap accumulates the refusal text; the SDK ignores the frame",
  [RESPONSES_REFUSAL_DONE]: "read: the raw-chunk tap takes the refusal text; the SDK ignores the frame",
  "response.content_part.added": "dropped: the content parts repeat text the delta frames already carried",
  "response.content_part.done": "dropped: the content parts repeat text the delta frames already carried",
  "response.output_text.done": "dropped: the text arrived on its delta frames",
  "response.reasoning_summary_text.done": "dropped: the summary arrived on its delta frames",
} as const satisfies Record<ResponsesFrameKind, FrameHandling>;

/** The same allowlist on a row whose spelling is NOT `text`. Only the raw-reasoning pair changes verdict: the row
 *  declared no fold for the spelling the SDK's chunk union never modelled, so those two frames are refused BY NAME
 *  rather than handed to the catch-all that would drop them. Every other row is unchanged. */
const RESPONSES_FRAME_HANDLING_GUARD = {
  ...RESPONSES_FRAME_HANDLING,
  [DELTA]: `refused: on a row that declares no responsesReasoningStream "text" (the raw spelling has no fold to land on)`,
  [DONE]: `refused: on a row that declares no responsesReasoningStream "text" (the raw spelling has no fold to land on)`,
} as const satisfies Record<ResponsesFrameKind, FrameHandling>;

/** The table each spelling walks. Total over both axes, so a frame kind added to the tuple needs a verdict in
 *  BOTH spellings and a mode added to the union needs a table. */
const FRAME_HANDLING_BY_MODE = {
  rewrite: RESPONSES_FRAME_HANDLING,
  guard: RESPONSES_FRAME_HANDLING_GUARD,
} as const satisfies Record<ResponsesFrameMode, Record<ResponsesFrameKind, FrameHandling>>;

/** The fold target for one parsed frame payload, or `undefined` to keep the frame as-is. */
interface Fold {
  readonly payload: Record<string, JsonValue>;
  readonly summaryType: string;
}

function truncatePayload(payload: string): string {
  return payload.length > PAYLOAD_PREVIEW ? `${payload.slice(0, PAYLOAD_PREVIEW)}…` : payload;
}

/** The verdict for a frame type under the row's spelling, or `undefined` when the type is outside the table. Walks
 *  the tuple so the index stays a literal — the table is the runtime allowlist, not a parallel list. */
function frameHandlingOf(type: string, mode: ResponsesFrameMode): FrameHandling | undefined {
  for (const kind of RESPONSES_FRAME_KINDS) {
    if (kind === type) {
      return FRAME_HANDLING_BY_MODE[mode][kind];
    }
  }
  return undefined;
}

/** The `item.type` an output-item frame carries, or `undefined` when the frame carries none to judge: the SDK's own
 *  filter lets a frame with no string item type through to its schema, which refuses it loudly. */
function itemTypeOf(data: Record<string, JsonValue>): string | undefined {
  const item = data["item"];
  if (typeof item !== "object" || item === null || Array.isArray(item)) {
    return undefined;
  }
  const type = item["type"];
  return typeof type === "string" ? type : undefined;
}

function isModelledItem(type: string): boolean {
  return RESPONSES_ITEM_KINDS.some((kind) => kind === type);
}

/** A frame this route cannot model. `invalid` is the contract's structurally-invalid RESPONSE arm and is
 *  non-retryable: the vendor will send the same shape again, so a retry only re-buys the refusal. */
function refuseFrame(detail: string): never {
  throw new ProviderError({
    kind: "invalid",
    retryable: false,
    message: `${ROUTE} received ${detail}, and the SDK's chunk union would drop it silently`,
  });
}

function foldOf(record: Record<string, JsonValue>): Fold | undefined {
  const type = record["type"];
  const itemId = typeof record["item_id"] === "string" ? record["item_id"] : undefined;
  if (type === DELTA && itemId !== undefined && typeof record["delta"] === "string") {
    return { payload: { ...record, type: SUMMARY_DELTA, ["summary_index"]: 0 }, summaryType: SUMMARY_DELTA };
  }
  if (type === DONE && itemId !== undefined) {
    const outputIndex = typeof record["output_index"] === "number" ? record["output_index"] : undefined;
    return {
      payload: {
        type: SUMMARY_PART_DONE,
        ["item_id"]: itemId,
        ...(outputIndex === undefined ? {} : { ["output_index"]: outputIndex }),
        ["summary_index"]: 0,
      },
      summaryType: SUMMARY_PART_DONE,
    };
  }
  return undefined;
}

/** Rewrite one SSE frame from the raw-reasoning spelling onto the summary spelling, or `undefined` to keep it.
 *  Every data frame is first checked against the row's table; a type outside it, and a type the row's spelling
 *  refuses, are both named refusals. The frame's other lines ride ahead of the rewritten `event:` and data lines
 *  (field order within a frame carries no meaning), and the data line takes the canonical `data: ` spacing. */
function rewriteFrame(frame: string, mode: ResponsesFrameMode): string | undefined {
  const lines = frame.split("\n");
  const payloads = lines.flatMap((line) => sseDataPayload(line) ?? []);
  // No data line: a comment, a blank separator, or a bare `event:` — no frame to inspect or rewrite.
  if (payloads.length === 0) {
    return undefined;
  }
  // Multi-line `data:` accumulation is a framing this rewriter does not name: rewriting one line of it would
  // corrupt it, so it rides untouched and the SDK's JSON parser refuses it loudly (pinned in
  // `tests/inference/backends/openai-compat/responses-turn.int.test.ts`). That is a refusal, not a drop.
  if (payloads.length > 1) {
    return undefined;
  }
  const [payload] = payloads;
  if (payload === undefined || payload === "" || payload === SSE_DONE) {
    return undefined;
  }
  const data = parseJsonText(payload);
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    refuseFrame(`a data frame that is not a JSON object (${truncatePayload(payload)})`);
  }
  const type = data["type"];
  if (typeof type !== "string") {
    refuseFrame(`a data frame with no string "type" (${truncatePayload(payload)})`);
  }
  const handling = frameHandlingOf(type, mode);
  if (handling === undefined) {
    refuseFrame(`the unmodelled frame "${type}"`);
  }
  if (handling.startsWith(REFUSED_PREFIX)) {
    refuseFrame(`the frame "${type}" ${handling.slice(REFUSED_PREFIX.length)}`);
  }
  const itemType = OUTPUT_ITEM_FRAMES.some((kind) => kind === type) ? itemTypeOf(data) : undefined;
  if (itemType !== undefined && !isModelledItem(itemType)) {
    const modelled = RESPONSES_ITEM_KINDS.map((kind) => `${kind} (${RESPONSES_ITEM_HANDLING[kind]})`).join(", ");
    refuseFrame(`the unmodelled output item type "${itemType}" in the frame "${type}" (the route models: ${modelled})`);
  }
  const fold = foldOf(data);
  if (fold === undefined) {
    return undefined;
  }
  const named = lines.some((line) => line.startsWith(EVENT_PREFIX));
  const rest = lines.filter((line) => sseDataPayload(line) === undefined && !line.startsWith(EVENT_PREFIX));
  return [...rest.map((line) => `${line}\n`), named ? `${EVENT_PREFIX} ${fold.summaryType}\n` : "", encodeSseData(fold.payload)].join("");
}

/** The reply translator EVERY `/responses` route installs. Frames are checked against the row's table, and the raw
 *  reasoning spelling is rewritten only when the row asked for it (`mode: "rewrite"`); a `guard` row refuses that
 *  spelling by name. A non-SSE response (an error body) rides untouched for the error classifier. */
export function responsesFrameStream(mode: ResponsesFrameMode): (res: Response) => Promise<Response> {
  return (res) => {
    const contentType = res.headers.get("content-type") ?? "";
    if (res.body === null || !contentType.includes("text/event-stream")) {
      return Promise.resolve(res);
    }
    const body = res.body.pipeThrough(sseFrameTransform((frame) => rewriteFrame(frame, mode)));
    return Promise.resolve(new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers }));
  };
}
