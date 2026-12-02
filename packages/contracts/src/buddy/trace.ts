// The build trace (4442) — what ONE build did, joined across the subsystems that never met while it ran: the loop's
// steps, the workbench's commands, the host's refusals, the plugin guest's refused calls and the bash child's ending
// frame. The read is the OWNER's: the ring it comes from is process-wide, and its records name the familiar's actions,
// never a user's content.
//
// ONE KEY, TWO SUBSYSTEMS: every record and every wire capture carries the same `BuddyStepRef` (the build's workload
// id + the step number), so a step's trace record and the exact provider request it sent are one view of one step.
// `runId` is the build row's workload id, which a resumed build keeps, so a continue lands on the same build.
//
// THE REPLY SIDE IS A PROJECTION, not the outcome ring's raw row: the raw row carries the runner's event union, which
// lives below this package. What a step read shows is what 4443 names — finish reason, tool calls with their
// arguments, reasoning and text lengths, and the provider's warnings. The text itself, and its literal reply bytes,
// ride the request capture (`responseBody`) only when the reply tap is on.
//
// A STEP WITH NO CAPTURE SAYS SO. Capture is an opt-in (`WIRE_CAPTURE`), so the read's request arm is a discriminated
// union: `not-captured` is an honest absence, never an empty body a reader would take for a request with no messages.

import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { wireCaptureSchema } from "../debug/index.ts";
import { buddyStepRefSchema, LIMIT_SOURCES, modelIdSchema } from "../inference/index.ts";
import { EFFECTIVE_KNOBS, effectiveKnobReadingSchema } from "../preset/index.ts";

/** How many records one build read returns unless the caller asks for another count. */
export const BUDDY_TRACE_READ_DEFAULT = 500;
/** The most one read returns; the ring holds more than one build's worth. */
const BUDDY_TRACE_READ_MAX = 1000;

const chars = z.int().nonnegative();

/** What one step was told it had, and who said so: the window the connection's generation resolved, the size the
 *  loop ran in it, and the user's own request. `windowSource` is the same `LimitSource` every capability read
 *  answers, so a window a server or the user stated and one the kind floor guessed read differently here with no
 *  log beside them. */
const buddyStepContextSchema = z.strictObject({
  /** The window the step ran in: the model's resolved window after the preset's own max-context rule. */
  window: z.int().positive(),
  /** Where that window came from — stated by the server or catalog, declared on the connection, or guessed. */
  windowSource: z.enum(LIMIT_SOURCES),
  /** The size the loop ran: the user's request clamped to the window, or the window when the user set none. */
  size: z.int().positive(),
  /** The size the user set, or `null` for the default. */
  requested: z.int().positive().nullable(),
  /** Why the size is below what the user set, or `null` when it is not. */
  clampReason: z.string().nullable(),
  /** The size is below the small-window threshold, which loads a shorter prompt and fewer tools. */
  smallWindow: z.boolean(),
});

/** One loop step: the tools it offered, the calls the model made, and the size of its answer. Metadata only — the
 *  reply's text lives on the record the build stores, and its literal bytes only on a reply-tapped capture. */
const buddyStepRecordSchema = z.strictObject({
  kind: z.literal("step"),
  at: z.int(),
  step: buddyStepRefSchema,
  /** The tool definitions the step sent, by name. Empty on a restatement step, which offers none. */
  tools: z.array(z.string()).readonly(),
  /** The calls the model made this step, by name, in the model's order. */
  calls: z.array(z.string()).readonly(),
  replyChars: chars,
  reasoningChars: chars,
  finishReason: z.string().nullable(),
  tokensIn: z.int().nullable(),
  tokensOut: z.int().nullable(),
  /** The context the step was told it had, and where each number came from. */
  context: buddyStepContextSchema,
  /** Every scalar knob this step's turn resolved, with the rung that produced it. The same projection the preset
   *  deck renders, so a step and an editor cannot disagree: `floor` and `serverDefault` are the values the route
   *  runs for a knob the request left unset. */
  knobs: z.partialRecord(z.enum(EFFECTIVE_KNOBS), effectiveKnobReadingSchema),
});

/** One workbench run a step started: its exit code and the session log id `logs <id>` reads the full output by. A
 *  run that stopped before it finished has no log; its frame record names the stop. */
const buddyCommandRecordSchema = z.strictObject({
  kind: z.literal("command"),
  at: z.int(),
  step: buddyStepRefSchema,
  exitCode: z.int(),
  logId: typeIdSchema(ID_PREFIX.buddyBuildLog),
});

/** One refusal, by its code: a host command the workbench refused (`agent:not-granted`, `not-loaded`,
 *  `host-fault`, `malformed:<part>`) or the closing write a workspace cap refused. `command` is null for the closing
 *  write, which no command asked for. */
const buddyRefusalRecordSchema = z.strictObject({
  kind: z.literal("refusal"),
  at: z.int(),
  step: buddyStepRefSchema,
  code: z.string(),
  command: z.string().nullable(),
  /** The refusal line the model saw, capped. The host writes it; it echoes no request value. */
  detail: z.string(),
});

/** One plugin-guest call a build step reached and the sandbox refused: the call, the sandbox's own failure name, and
 *  the line the model read. A script's own throw is not here — it names no capability and blames no sandbox. */
const buddyGuestRecordSchema = z.strictObject({
  kind: z.literal("guest"),
  at: z.int(),
  step: buddyStepRefSchema,
  /** The host command that reached the guest: `js`. */
  call: z.string(),
  /** The sandbox's refusal under the name its guest reads: `guest:PluginCapabilityError`. */
  code: z.string(),
  /** The refusal line, capped. It names the capability, never a request value. */
  detail: z.string(),
});

/** The frame the bash child ended a run on, or the stop that ended it before one: `finished`, a limit (`deadline`,
 *  `heap`, `cancelled`, `unprotected`) or a protocol break (`broken-framing`, `malformed-message`,
 *  `message-after-finish`, `exited`, …). A finished run's script exit is its command row's; this names the child's own
 *  ending, which a stopped run has no command row for. */
const buddyFrameRecordSchema = z.strictObject({
  kind: z.literal("frame"),
  at: z.int(),
  step: buddyStepRefSchema,
  frame: z.string(),
  /** The stop's own line, or `null` for a child that finished. */
  detail: z.string().nullable(),
});

const buddyTraceRecordSchema = z.discriminatedUnion("kind", [
  buddyStepRecordSchema,
  buddyCommandRecordSchema,
  buddyRefusalRecordSchema,
  buddyGuestRecordSchema,
  buddyFrameRecordSchema,
]);
export type BuddyTraceRecord = z.infer<typeof buddyTraceRecordSchema>;
export type BuddyStepRecord = z.infer<typeof buddyStepRecordSchema>;
export type BuddyCommandRecord = z.infer<typeof buddyCommandRecordSchema>;
export type BuddyRefusalRecord = z.infer<typeof buddyRefusalRecordSchema>;
export type BuddyGuestRecord = z.infer<typeof buddyGuestRecordSchema>;
export type BuddyFrameRecord = z.infer<typeof buddyFrameRecordSchema>;

/** The reply half of one step, projected from the wire-capture outcome row. `null` on a step whose outcome the ring
 *  no longer holds (a restart, a capped ring), which is an absence and not a turn that produced nothing. */
const buddyStepOutcomeSchema = z.strictObject({
  at: z.int(),
  model: modelIdSchema.nullable(),
  /** Engine lifecycle: a returned but refused generation is still `completed`. */
  disposition: z.string(),
  finishReason: z.string().nullable(),
  stopReason: z.string().nullable(),
  terminalReason: z.string().nullable(),
  contentChars: chars,
  reasoningChars: chars,
  reasoningEffort: z.string().nullable(),
  tokensOut: z.int().nullable(),
  maxOutputTokens: z.int().nullable(),
  modelCalls: z.int().nullable(),
  toolCalls: z.array(z.strictObject({ name: z.string(), args: z.string() })).readonly(),
  warnings: z.array(z.strictObject({ code: z.string(), message: z.string() })).readonly(),
});
export type BuddyStepOutcome = z.infer<typeof buddyStepOutcomeSchema>;

/** A step's provider request: the capture body as the model received it, or the honest absence capture-off leaves. */
const buddyStepRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("captured"), capture: wireCaptureSchema }),
  z.strictObject({ kind: z.literal("not-captured") }),
]);
/** One step as the read joins it: the loop's record, its commands, refusals, refused guest calls and its child's
 *  ending, with its request and reply. Any arm may be absent — a step known only from a capture has no record, and the
 *  reverse holds with capture off. */
const buddyStepTraceSchema = z.strictObject({
  step: buddyStepRefSchema,
  record: buddyStepRecordSchema.nullable(),
  commands: z.array(buddyCommandRecordSchema).readonly(),
  refusals: z.array(buddyRefusalRecordSchema).readonly(),
  guests: z.array(buddyGuestRecordSchema).readonly(),
  frames: z.array(buddyFrameRecordSchema).readonly(),
  request: buddyStepRequestSchema,
  outcome: buddyStepOutcomeSchema.nullable(),
});
export type BuddyStepTrace = z.infer<typeof buddyStepTraceSchema>;

/** The owner-only per-build read: every record the ring still holds for the build, newest first, and each step the
 *  build's records or wire entries name, ascending by step. */
export const buddyTraceReadSchema = z.strictObject({
  runId: typeIdSchema(ID_PREFIX.workload),
  records: z.array(buddyTraceRecordSchema).readonly(),
  steps: z.array(buddyStepTraceSchema).readonly(),
});
export type BuddyTraceRead = z.infer<typeof buddyTraceReadSchema>;

export const buddyTraceInputSchema = z.strictObject({
  workloadId: typeIdSchema(ID_PREFIX.workload),
  limit: z.int().positive().max(BUDDY_TRACE_READ_MAX).optional(),
});
export type BuddyTraceInput = z.infer<typeof buddyTraceInputSchema>;
