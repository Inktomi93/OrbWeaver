// Native Query decodes JSON, but does not validate the fields this application's reducers consume.
// Unused frames and fields stay opaque; known projections refuse before arithmetic, callbacks or accounting.
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { AbortError } from "@anthropic-ai/claude-agent-sdk";
import { generationUsageLegSchema, generationUsageSchema } from "@orb/contracts/inference";
import { z } from "zod";
import {
  agentSdkSessionIdSchema,
  compactionTriggerSchema,
  compactResultSchema,
  ownText,
  ProviderError,
  rateLimitStatusSchema,
  sdkActivityStatusSchema,
} from "#contract";
import { assertInitFrameShape } from "./verify.ts";
import { MALFORMED_EXTERNAL_MESSAGE } from "./wire-read-copy.ts";

const tokenCount = generationUsageSchema.options[0].shape.tokensIn.unwrap();
const cost = generationUsageSchema.options[0].shape.costUsd;
const headerSchema = z
  .object({ type: z.string(), subtype: z.string().optional(), session_id: z.union([z.literal(""), agentSdkSessionIdSchema]).optional() })
  .strip();
const blockHeaderSchema = z.object({ type: z.string() }).strip();
const textBlockSchema = z.object({ text: z.string() }).strip();
const thinkingBlockSchema = z.object({ thinking: z.string() }).strip();
const toolBlockSchema = z.object({ id: z.string(), name: z.string(), input: z.unknown() }).strip();
const assistantSchema = z
  .object({
    message: z
      .object({
        stop_reason: z.string().nullish(),
        content: z.array(z.unknown()),
        // The call's own usage feeds the reported context fill; a frame without it reports no fill.
        model: z.string().optional(),
        usage: z
          .object({
            input_tokens: tokenCount,
            output_tokens: tokenCount,
            cache_read_input_tokens: tokenCount.nullish(),
            cache_creation_input_tokens: tokenCount.nullish(),
          })
          .strip()
          .optional(),
      })
      .strip(),
    error: z.string().optional(),
    request_id: z.string().optional(),
  })
  .strip();
const resultSchema = z
  .object({
    subtype: z.string(),
    is_error: z.boolean(),
    num_turns: generationUsageLegSchema.options[0].shape.modelCalls.unwrap(),
    terminal_reason: z.string().optional(),
    stop_reason: z.string().nullish(),
    total_cost_usd: cost,
    usage: z
      .object({
        input_tokens: tokenCount.optional(),
        output_tokens: tokenCount.optional(),
        cache_read_input_tokens: tokenCount.optional(),
        cache_creation_input_tokens: tokenCount.optional(),
        cache_creation: z.object({ ephemeral_5m_input_tokens: tokenCount, ephemeral_1h_input_tokens: tokenCount }).strip().optional(),
      })
      .strip(),
    modelUsage: z.record(
      z.string(),
      z
        .object({
          inputTokens: tokenCount,
          outputTokens: tokenCount,
          costUSD: cost,
          webSearchRequests: tokenCount,
          contextWindow: generationUsageLegSchema.options[0].shape.contextWindow.unwrap(),
          maxOutputTokens: generationUsageLegSchema.options[0].shape.maxOutputTokens.unwrap(),
        })
        .strip(),
    ),
    permission_denials: z.array(z.object({ tool_name: z.string() }).strip()).optional(),
  })
  .strip();
const successfulResultSchema = z
  .object({
    result: z.string(),
    ttft_ms: generationUsageLegSchema.options[0].shape.ttftMs.unwrap().optional(),
    duration_api_ms: generationUsageLegSchema.options[0].shape.durationApiMs.unwrap(),
    api_error_status: z.number().nullish(),
    warm_spare_claimed: z.boolean().optional(),
  })
  .strip();
const failedResultSchema = z.object({ errors: z.array(z.string()) }).strip();
const compactBoundarySchema = z
  .object({
    compact_metadata: z
      .object({
        trigger: compactionTriggerSchema,
        pre_tokens: tokenCount,
        post_tokens: tokenCount.optional(),
        duration_ms: z.number().optional(),
      })
      .strip(),
  })
  .strip();
const retrySchema = z
  .object({
    error: z.string(),
    attempt: z.number(),
    max_retries: z.number(),
    retry_delay_ms: z.number(),
    error_status: z.number().nullable(),
  })
  .strip();
const statusSchema = z
  .object({
    status: sdkActivityStatusSchema.nullish(),
    compact_result: compactResultSchema.optional(),
    compact_error: z.string().optional(),
  })
  .strip();
const thinkingTokensSchema = z.object({ estimated_tokens: tokenCount }).strip();
const refusalSchema = z
  .object({ original_model: z.string(), api_refusal_category: z.string().nullish(), api_refusal_explanation: z.string().nullish() })
  .strip();
const fallbackSchema = z.object({ fallback_model: z.string() }).strip();
const initModelSchema = z.object({ model: z.string() }).strip();
const rateLimitSchema = z
  .object({
    rate_limit_info: z
      .object({
        status: rateLimitStatusSchema,
        rateLimitType: z.string().optional(),
        resetsAt: z.number().optional(),
        utilization: z.number().optional(),
        isUsingOverage: z.boolean().optional(),
        surpassedThreshold: z.number().optional(),
        overageStatus: rateLimitStatusSchema.optional(),
        overageResetsAt: z.number().optional(),
        overageDisabledReason: z.string().optional(),
        errorCode: z.string().optional(),
      })
      .strip(),
  })
  .strip();
const authStatusSchema = z.object({ isAuthenticating: z.boolean(), error: z.string().optional() }).strip();
const streamEventSchema = z.object({ event: z.object({ type: z.string(), delta: z.unknown().optional() }).strip() }).strip();
const deltaHeaderSchema = z.object({ type: z.string() }).strip();
const messageDeltaSchema = z.object({ stop_reason: z.string().nullish() }).strip();

function readAssistant(message: unknown): void {
  const parsed = assistantSchema.parse(message);
  for (const block of parsed.message.content) {
    const header = blockHeaderSchema.parse(block);
    if (header.type === "text") {
      textBlockSchema.parse(block);
    } else if (header.type === "thinking") {
      thinkingBlockSchema.parse(block);
    } else if (header.type === "tool_use") {
      toolBlockSchema.parse(block);
    }
  }
}

const MISSING_SUBTYPE = "(none)";

type SystemFrame = Extract<SDKMessage, { type: "system" }>;
type SystemSubtype = SystemFrame["subtype"];
type SystemRead = (message: unknown) => void;

function parsing(...schemas: readonly z.ZodType[]): SystemRead {
  return (message) => {
    for (const schema of schemas) {
      schema.parse(message);
    }
  };
}

// The one table of system frames: what the wire read checks for each SDK subtype, and `null` for a subtype the app
// reads nothing from. Total over the SDK's union, so a subtype a new SDK release adds fails `tsc` here until it is
// given a check or named as ignored. The turn reducer handles exactly the subtypes that have a check
// (`isReadSystemFrame`), and its switch ends in an exhaustive check, so a handled subtype with no check, or a
// check with no handler, fails `tsc` there.
const SYSTEM_FRAME_READERS = {
  init: (message): void => {
    assertInitFrameShape(message);
    initModelSchema.parse(message);
  },
  compact_boundary: parsing(compactBoundarySchema),
  api_retry: parsing(retrySchema),
  status: parsing(statusSchema),
  thinking_tokens: parsing(thinkingTokensSchema),
  model_refusal_fallback: parsing(refusalSchema, fallbackSchema),
  model_refusal_no_fallback: parsing(refusalSchema),
  background_tasks_changed: null,
  commands_changed: null,
  control_request_progress: null,
  elicitation_complete: null,
  files_persisted: null,
  hook_progress: null,
  hook_response: null,
  hook_started: null,
  informational: null,
  local_command_output: null,
  memory_recall: null,
  mirror_error: null,
  notification: null,
  permission_denied: null,
  plugin_install: null,
  session_state_changed: null,
  task_notification: null,
  task_progress: null,
  task_started: null,
  task_updated: null,
  worker_shutting_down: null,
} satisfies Record<SystemSubtype, SystemRead | null>;

type ReadSystemSubtype = { [Subtype in SystemSubtype]: (typeof SYSTEM_FRAME_READERS)[Subtype] extends null ? never : Subtype }[SystemSubtype];

/** The system frames the wire read validates, so the ones the turn reducer handles. */
export type ReadSystemFrame = Extract<SystemFrame, { subtype: ReadSystemSubtype }>;

function isSystemSubtype(subtype: unknown): subtype is SystemSubtype {
  return typeof subtype === "string" && Object.hasOwn(SYSTEM_FRAME_READERS, subtype);
}

export function isReadSystemFrame(message: SystemFrame): message is ReadSystemFrame {
  const { subtype } = message;
  return isSystemSubtype(subtype) && SYSTEM_FRAME_READERS[subtype] !== null;
}

/** The subtype of a system frame the table does not name, which a newer runtime sends or a frame omits; `undefined` for
 *  a named one, ignored or read. */
export function unmodelledSystemSubtype(message: SystemFrame): string | undefined {
  const subtype: unknown = message.subtype;
  if (isSystemSubtype(subtype)) {
    return undefined;
  }
  return typeof subtype === "string" ? subtype : MISSING_SUBTYPE;
}

/** The raw `type` of a frame outside the SDK's declared union, which a newer runtime sends. `assertSdkMessageRead` has
 *  already refused a frame whose `type` is not a string, so the header read cannot fail here. */
export function unmodelledFrameType(message: SDKMessage): string {
  return headerSchema.parse(message).type;
}

// A frame with no subtype, or one a newer runtime adds, carries nothing this application reads.
function readSystem(message: unknown, subtype: string | undefined): void {
  if (!isSystemSubtype(subtype)) {
    return;
  }
  const read = SYSTEM_FRAME_READERS[subtype];
  if (read !== null) {
    read(message);
  }
}

function readStreamEvent(message: unknown): void {
  const { event } = streamEventSchema.parse(message);
  if (event.type === "message_delta") {
    messageDeltaSchema.parse(event.delta);
  } else if (event.type === "content_block_delta") {
    const delta = deltaHeaderSchema.parse(event.delta);
    if (delta.type === "text_delta") {
      textBlockSchema.parse(event.delta);
    } else if (delta.type === "thinking_delta") {
      thinkingBlockSchema.parse(event.delta);
    }
  }
}

// The platform's abort exception is a `DOMException`, whose `name` is its specified error code.
const PLATFORM_ABORT = "AbortError";

/** True when a native Query rejected because it was aborted: the SDK's exported class, or the platform's abort
 *  `DOMException`. */
export function isQueryAbort(error: unknown): boolean {
  return error instanceof AbortError || (error instanceof DOMException && error.name === PLATFORM_ABORT);
}

/** Validate only the SDK message fields the application's stream consumers actually read. */
export function assertSdkMessageRead(message: unknown): void {
  try {
    const header = headerSchema.parse(message);
    switch (header.type) {
      case "assistant":
        readAssistant(message);
        break;
      case "system":
        readSystem(message, header.subtype);
        break;
      case "result": {
        const result = resultSchema.parse(message);
        if (result.subtype === "success") {
          successfulResultSchema.parse(message);
        } else {
          failedResultSchema.parse(message);
        }
        break;
      }
      case "stream_event":
        readStreamEvent(message);
        break;
      case "rate_limit_event":
        rateLimitSchema.parse(message);
        break;
      case "auth_status":
        authStatusSchema.parse(message);
        break;
    }
    return;
  } catch (cause) {
    if (!(cause instanceof z.ZodError)) {
      throw cause;
    }
  }
  // Schema issues contain untrusted property paths; a raw cause would expose those bytes through error serializers.
  throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${MALFORMED_EXTERNAL_MESSAGE}` });
}
