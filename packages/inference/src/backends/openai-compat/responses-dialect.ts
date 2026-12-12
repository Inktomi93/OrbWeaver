// The `/responses` reasoning-stream dialect and the route's frame allowlist. DeepSeek streams reasoning as raw
// `response.reasoning_text.delta/done` frames (`content_index`-addressed), a spelling `@ai-sdk/openai`'s chunk union
// never modeled: the SDK's catch-all arm silently converts every unknown frame to an `unknown_chunk` it ignores, so on
// this route the reasoning text would vanish with no error. The SDK models only the summary spelling. vLLM's
// `/responses` stream emits the same pair.
//
// The rewrite folds the frames onto the summary spelling the SDK does fold, at the fetch seam (the door `ollama-native.ts`
// translates Ollama's native route through), so the SDK never sees a dialect it cannot parse. `reasoning_text.delta`
// becomes `reasoning_summary_text.delta` with `summary_index: 0` (the delta handler reads only item and delta, so a
// synthetic index-0 part needs no `part.added`), and `reasoning_text.done` becomes `reasoning_summary_part.done`.
//
// The frame table is the same seam's second job. `RESPONSES_FRAME_HANDLING` names every frame type this route may
// receive and what happens to it: folded here, forwarded to the SDK, or dropped by the SDK's catch-all because it
// carries nothing the fold lacks. A frame type outside the table is witnessed, not refused: the SDK cannot map it, but a
// vendor adding a frame type must not break a route that still has an answer. It rides on, the raw-chunk tap
// (`responsesTap`) names it in an `unmodelled_wire_field` warning, and the turn is refused only when it ends with no
// content. The forwarded set is the SDK's `openaiResponsesModeledChunkTypes`.
//
// The item types are the allowlist one level down, and a miss there is witnessed rather than refused: the SDK turns an
// `item.type` outside its modelled set into the same ignored `unknown_chunk`, but a vendor adding an item type must not
// break the route. The raw-chunk tap (`responsesTap`) holds that table and warns by name; the turn is refused only when
// it ends with no content.
//
// The refusal frames. `response.refusal.delta/done` are in the SDK's chunk union, which streams each delta as an
// ordinary text delta and marks nothing, so the turn would resolve with the refusal as its reply. They ride through
// untouched and are `read` off the same tap, which claims those text deltas and lands the words on a `refusal` event.
//
// The guard is not gated on the spelling. Every `/responses` route installs this translator; only the table's content
// differs. On a `text` row the raw spelling is `mapped` (the rewrite below). On every other row it is a `refused:`
// verdict that names the missing feature, because the same bytes would meet the SDK's catch-all and vanish, which is
// the one outcome this file may not allow.
//
// Framing, the buffer limit and the data-line spelling are `backends/http/sse.ts`'s; this file holds only the fold.

import type { JsonValue } from "@orb/kit/json";
import { parseJsonText } from "@orb/kit/json";
import { CONTENT_TYPE, EVENT_STREAM, encodeSseData, SSE_DONE, scrubbedText, sseDataPayload, sseFrameTransform } from "#backends/http";
import type { ProviderScrubSet, ScrubbedText } from "#contract";
import { ownText, ProviderError } from "#contract";
import type { DroppedVerdict, ReadVerdict, RefusedVerdict } from "#src/contract/wire-vocabulary.ts";
import { REFUSED_PREFIX } from "#src/contract/wire-vocabulary.ts";

const EVENT_PREFIX = "event:";
const DELTA = "response.reasoning_text.delta";
const DONE = "response.reasoning_text.done";
const SUMMARY_DELTA = "response.reasoning_summary_text.delta";
const SUMMARY_PART_DONE = "response.reasoning_summary_part.done";
const ROUTE = "the openai-compat /responses wire";
const PAYLOAD_PREVIEW = 200;

/** The `/responses` frame types that carry a refusal; the table below lists them as `read` frames. */
export const RESPONSES_REFUSAL_DELTA = "response.refusal.delta";
export const RESPONSES_REFUSAL_DONE = "response.refusal.done";

/** The `/responses` frames that open and close one output item. */
export const RESPONSES_OUTPUT_ITEM_ADDED = "response.output_item.added";
export const RESPONSES_OUTPUT_ITEM_DONE = "response.output_item.done";

// Every frame type the `/responses` route may receive. A frame outside this list rides on and the tap witnesses it.
const RESPONSES_FRAME_KINDS = [
  // Folded onto the summary spelling this file rewrites below.
  DELTA,
  DONE,
  // Modelled by the SDK's chunk union (`openaiResponsesModeledChunkTypes`): forwarded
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
  RESPONSES_OUTPUT_ITEM_ADDED,
  RESPONSES_OUTPUT_ITEM_DONE,
  "response.output_text.annotation.added",
  "response.output_text.delta",
  "response.reasoning_summary_part.added",
  "response.reasoning_summary_part.done",
  "response.reasoning_summary_text.delta",
  // The SDK streams these as text deltas; the raw-chunk tap reads and claims them (see the header).
  RESPONSES_REFUSAL_DELTA,
  RESPONSES_REFUSAL_DONE,
  // Known vendor frames the SDK's catch-all drops: each repeats content the deltas/terminal already carried
  // (`response.output_text.done`, the content parts) or closes a summary spelling whose deltas already folded.
  "response.content_part.added",
  "response.content_part.done",
  "response.output_text.done",
  "response.reasoning_summary_text.done",
  // OpenRouter's answer to `debug.echo_upstream_body`: the body it sent upstream, which the wire capture reads.
  "response.debug",
] as const;
type ResponsesFrameKind = (typeof RESPONSES_FRAME_KINDS)[number];
type FrameHandling = "mapped" | "forwarded" | ReadVerdict | DroppedVerdict | RefusedVerdict;

/** The row's reasoning spelling decides WHICH table is walked (`contracts/src/inference/features.ts`
 *  `RESPONSES_REASONING_STREAMS`): `rewrite` is a `text` row whose raw frames this file folds onto the summary
 *  spelling; `guard` is every other row, where the same raw frames have no fold to land on. */
export type ResponsesFrameMode = "rewrite" | "guard";

/** The verdict per frame type. Total over `RESPONSES_FRAME_KINDS`, so a member without a verdict fails `tsc`. */
export const RESPONSES_FRAME_HANDLING = {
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
  [RESPONSES_OUTPUT_ITEM_ADDED]: "forwarded",
  [RESPONSES_OUTPUT_ITEM_DONE]: "forwarded",
  "response.output_text.annotation.added": "forwarded",
  "response.output_text.delta": "forwarded",
  "response.reasoning_summary_part.added": "forwarded",
  "response.reasoning_summary_part.done": "forwarded",
  "response.reasoning_summary_text.delta": "forwarded",
  [RESPONSES_REFUSAL_DELTA]: "read: the raw-chunk tap accumulates the refusal text and claims the SDK's text delta for it",
  [RESPONSES_REFUSAL_DONE]: "read: the raw-chunk tap takes the refusal text; the SDK marks nothing",
  "response.content_part.added": "dropped: the content parts repeat text the delta frames already carried",
  "response.content_part.done": "dropped: the content parts repeat text the delta frames already carried",
  "response.output_text.done": "dropped: the text arrived on its delta frames",
  "response.reasoning_summary_text.done": "dropped: the summary arrived on its delta frames",
  "response.debug": "dropped: it holds the body the router sent upstream, which the wire capture reads (`wire/upstream-echo.ts`)",
} as const satisfies Record<ResponsesFrameKind, FrameHandling>;

const RAW_REASONING_REFUSED = `${REFUSED_PREFIX}on a row that declares no responsesReasoningStream "text" (the raw spelling has no fold to land on)` as const;

// The same allowlist on a row whose spelling is NOT `text`. Only the raw-reasoning pair changes verdict: the row
// declared no fold for the spelling the SDK's chunk union never modelled, so those two frames are refused BY NAME
// rather than handed to the catch-all that would drop them. Every other row is unchanged.
const RESPONSES_FRAME_HANDLING_GUARD = {
  ...RESPONSES_FRAME_HANDLING,
  [DELTA]: RAW_REASONING_REFUSED,
  [DONE]: RAW_REASONING_REFUSED,
} as const satisfies Record<ResponsesFrameKind, FrameHandling>;

// The table each spelling walks. Total over both axes, so a frame kind added to the tuple needs a verdict in
// BOTH spellings and a mode added to the union needs a table.
const FRAME_HANDLING_BY_MODE = {
  rewrite: RESPONSES_FRAME_HANDLING,
  guard: RESPONSES_FRAME_HANDLING_GUARD,
} as const satisfies Record<ResponsesFrameMode, Record<ResponsesFrameKind, FrameHandling>>;

// The fold target for one parsed frame payload.
interface Fold {
  readonly payload: Record<string, JsonValue>;
  readonly summaryType: string;
}

/** Whether the table names this frame type. */
export function isModelledResponsesFrame(type: string): boolean {
  return RESPONSES_FRAME_KINDS.some((kind) => kind === type);
}

// The verdict for a frame type under the row's spelling, or `undefined` when the type is outside the table. Walks
// the tuple so the index stays a literal — the table is the runtime allowlist, not a parallel list.
function frameHandlingOf(type: string, mode: ResponsesFrameMode): FrameHandling | undefined {
  for (const kind of RESPONSES_FRAME_KINDS) {
    if (kind === type) {
      return FRAME_HANDLING_BY_MODE[mode][kind];
    }
  }
  return undefined;
}

// A frame this route cannot model. `invalid` is the contract's structurally-invalid RESPONSE arm and is
// non-retryable: the vendor will send the same shape again, so a retry only re-buys the refusal.
function refuseFrame(detail: ScrubbedText): never {
  throw new ProviderError({
    kind: "invalid",
    retryable: false,
    message: ownText`${ROUTE} received ${detail}, and the SDK's chunk union would drop it silently`,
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

// Rewrite one SSE frame from the raw-reasoning spelling onto the summary spelling, or `undefined` to keep it.
// Every data frame is first checked against the row's table: a type the row's spelling refuses is a named refusal,
// and a type outside the table rides on untouched for the tap to witness. The frame's other lines ride ahead of the
// rewritten `event:` and data lines (field order within a frame carries no meaning), and the data line takes the
// canonical `data: ` spacing.
function rewriteFrame(frame: string, mode: ResponsesFrameMode, secrets: ProviderScrubSet): string | undefined {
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
  // The preview is scrubbed before it is bounded: a server may echo the request's key into a frame, and a key the bound
  // cut in half would leave no spelling for a later scrub to find.
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    refuseFrame(ownText`a data frame that is not a JSON object (${scrubbedText(payload, secrets, PAYLOAD_PREVIEW)})`);
  }
  const type = data["type"];
  if (typeof type !== "string") {
    refuseFrame(ownText`a data frame with no string "type" (${scrubbedText(payload, secrets, PAYLOAD_PREVIEW)})`);
  }
  const handling = frameHandlingOf(type, mode);
  if (handling === undefined) {
    return undefined;
  }
  if (handling.startsWith(REFUSED_PREFIX)) {
    // The frame type is the server's word, so the sentence is scrubbed whole: a type can echo the request's key.
    refuseFrame(scrubbedText(`the frame "${type}" ${handling.slice(REFUSED_PREFIX.length)}`, secrets));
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
 *  spelling by name. A non-SSE response (an error body) rides untouched for the error classifier. `secrets` is the call's
 *  scrub set, which a refused frame's quoted preview is scrubbed of. */
export function responsesFrameStream(mode: ResponsesFrameMode, secrets: ProviderScrubSet): (res: Response) => Promise<Response> {
  return (res) => {
    const contentType = res.headers.get(CONTENT_TYPE) ?? "";
    if (res.body === null || !contentType.includes(EVENT_STREAM)) {
      return Promise.resolve(res);
    }
    const body = res.body.pipeThrough(sseFrameTransform((frame) => rewriteFrame(frame, mode, secrets)));
    return Promise.resolve(new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers }));
  };
}
