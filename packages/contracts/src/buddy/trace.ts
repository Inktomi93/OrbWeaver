// The build trace — what ONE build did, joined across the subsystems that never met while it ran: the loop's
// steps and compactions, the workbench's commands, the host's refusals, the plugin guest's refused calls and the bash
// child's ending frame. The read is the OWNER's: the ring it comes from is process-wide, and its records name the
// familiar's actions, never a user's content.
//
// THE HATCH ARM rides the same ring because the hatch is the one automation a familiar's own action can raise:
// the sheets it stores are assets, and an asset's creation is a domain trigger a rule can watch. A `hatch-fire` record
// names the asset the hatch wrote, the rule the fire belongs to, and the terminal the dispatch reached; it carries no
// step, because a hatch is not a build. The reader is the hatch's owner, never the instance owner.
//
// ONE KEY, TWO SUBSYSTEMS: every record and every wire capture carries the same `BuddyStepRef` (the build's workload
// id + the step number), so a step's trace record and the exact provider request it sent are one view of one step.
// `runId` is the build row's workload id, which a resumed build keeps, so a continue lands on the same build.
//
// THE REPLY SIDE IS A PROJECTION, not the outcome ring's raw row: the raw row carries the runner's event union, which
// lives below this package. What a step read shows is what the wire entry names — finish reason, tool calls with their
// arguments, reasoning and text lengths, and the provider's warnings. The text itself, and its literal reply bytes,
// ride the request capture (`responseBody`) only when the reply tap is on.
//
// A STEP WITH NO CAPTURE SAYS SO. Capture is an opt-in (`WIRE_CAPTURE`), so the read's request arm is a discriminated
// union: `not-captured` is an honest absence, never an empty body a reader would take for a request with no messages.

import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { AUTOMATION_FIRE_OUTCOMES, AUTOMATION_RULE_NAME_MAX_CHARS, DOMAIN_TRIGGER_TYPES } from "../automation/index.ts";
import { wireCaptureSchema } from "../debug/index.ts";
import { buddyStepRefSchema, LIMIT_SOURCES, modelIdSchema } from "../inference/index.ts";
import { EFFECTIVE_KNOBS, effectiveKnobReadingSchema } from "../preset/index.ts";

/** How many records one build read returns unless the caller asks for another count. */
export const BUDDY_TRACE_READ_DEFAULT = 500;
/** The most one read returns; the ring holds more than one build's worth. */
const BUDDY_TRACE_READ_MAX = 1000;

const chars = z.int().nonnegative();

/** What one step's turn asked the route for, before any backend spells it: `on` when the funnel resolved a level or a
 *  budget, `off` when the preset chose reasoning off, `unset` when nothing was stated and the model states no default.
 *  A zero `reasoningChars` under `on` is the route's answer; under `off` or `unset` nothing was asked. */
const BUDDY_REASONING_ASKS = ["on", "off", "unset"] as const;
type BuddyReasoningAsk = (typeof BUDDY_REASONING_ASKS)[number];
const buddyReasoningAskSchema = z.enum(BUDDY_REASONING_ASKS) satisfies z.ZodType<BuddyReasoningAsk>;

/** Why the loop compacted a session: the fill passed the compaction point before a step, or a provider refused the
 *  prompt as past the model's window. A manual compaction names no build, so it records no trace row. */
const BUDDY_COMPACTION_TRIGGERS = ["pre-turn", "overflow-recovery"] as const;
export type BuddyCompactionTrigger = (typeof BUDDY_COMPACTION_TRIGGERS)[number];
const buddyCompactionTriggerSchema = z.enum(BUDDY_COMPACTION_TRIGGERS) satisfies z.ZodType<BuddyCompactionTrigger>;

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
  /** The ask this step's turn made, from the one funnel that resolves it; see {@link BUDDY_REASONING_ASKS}. */
  reasoning: buddyReasoningAskSchema,
  finishReason: z.string().nullable(),
  tokensIn: z.int().nullable(),
  tokensOut: z.int().nullable(),
  /** The context the step was told it had, and where each number came from. */
  context: buddyStepContextSchema,
  /** The prompt-cache depth this step's copy pinned — the one number `sendCopy` computed over the very rows the wire
   *  received. Depth 0 is a real pin for a copy that ends on a stored tool row, so it is spelled, never read as
   *  "no pin"; absent when the copy pins nothing. The route places it where explicit markers are admitted. */
  cacheBreakpointDepth: z.int().nonnegative().optional(),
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

/** One automatic compaction, recorded where it cut the record: the session was folded into a single row before the
 *  step that needed the room, or after a provider refused the prompt as past the model's window. `throughSeq` is the
 *  last entry the summary covers; every entry after it still rides the next send whole. `foldedTokens`/`keptTokens`
 *  are the record's own estimated size on each side of the cut — the loop's estimator, the quantity its compaction
 *  point weighs, never a provider's count; the neighbouring steps' `tokensIn` are those. `tokensIn`/`tokensOut` are
 *  the compaction turn's own reported usage. */
const buddyCompactionRecordSchema = z.strictObject({
  kind: z.literal("compaction"),
  at: z.int(),
  step: buddyStepRefSchema,
  trigger: buddyCompactionTriggerSchema,
  throughSeq: z.int().positive(),
  foldedTokens: z.int().nonnegative(),
  keptTokens: z.int().nonnegative(),
  tokensIn: z.int().nullable(),
  tokensOut: z.int().nullable(),
});

/** One rule fire a hatch's own sheet write caused: the asset the hatch stored, the rule whose trigger matched
 *  its `asset.created`, and the terminal the dispatch reached. The asset id IS the join to the hatch run — a packed
 *  sheet, a drawn row or a canonical image, each stored by the hatch verb that owns it. No `step`: a hatch is not a
 *  build, and every step-keyed arm of this union stays absent. */
const buddyHatchFireRecordSchema = z.strictObject({
  kind: z.literal("hatch-fire"),
  at: z.int(),
  /** The hatch-written asset whose creation raised the fact. */
  assetId: typeIdSchema(ID_PREFIX.asset),
  /** The human whose hatch wrote the asset; the read returns only the caller's own records. */
  ownerUserId: brandedId("UserId"),
  ruleId: typeIdSchema(ID_PREFIX.automationRule),
  /** The rule's name at the fire, so the read needs no second lookup that a rename would make lie. Capped at the
   *  contract's own rule-name ceiling: a longer name could never have come from a rule. */
  ruleName: z.string().max(AUTOMATION_RULE_NAME_MAX_CHARS),
  /** The domain event the rule watched. */
  trigger: z.enum(DOMAIN_TRIGGER_TYPES),
  /** The terminal the dispatch recorded, in the fire log's own vocabulary. */
  outcome: z.enum(AUTOMATION_FIRE_OUTCOMES),
});

const buddyTraceRecordSchema = z.discriminatedUnion("kind", [
  buddyStepRecordSchema,
  buddyCompactionRecordSchema,
  buddyCommandRecordSchema,
  buddyRefusalRecordSchema,
  buddyGuestRecordSchema,
  buddyFrameRecordSchema,
  buddyHatchFireRecordSchema,
]);
export type BuddyTraceRecord = z.infer<typeof buddyTraceRecordSchema>;
export type BuddyStepRecord = z.infer<typeof buddyStepRecordSchema>;
export type BuddyCompactionRecord = z.infer<typeof buddyCompactionRecordSchema>;
export type BuddyCommandRecord = z.infer<typeof buddyCommandRecordSchema>;
export type BuddyRefusalRecord = z.infer<typeof buddyRefusalRecordSchema>;
export type BuddyGuestRecord = z.infer<typeof buddyGuestRecordSchema>;
export type BuddyFrameRecord = z.infer<typeof buddyFrameRecordSchema>;
export type BuddyHatchFireRecord = z.infer<typeof buddyHatchFireRecordSchema>;
/** Every record a build read joins: the step-keyed arms, never the hatch arm (whose record names no build). */
export type BuddyBuildTraceRecord = Exclude<BuddyTraceRecord, BuddyHatchFireRecord>;

/** What a fire caused by a hatch hands the trace writer: the owner and the timestamp are the buddy's to supply from
 *  the asset and the root clock, so no caller states either. */
export type BuddyHatchFire = Omit<BuddyHatchFireRecord, "kind" | "at" | "ownerUserId">;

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
/** One step as the read joins it: the loop's record, the compactions that ran for it, its commands, refusals, refused
 *  guest calls and its child's ending, with its request and reply. Any arm may be absent — a step known only from a
 *  capture has no record, and the reverse holds with capture off. */
const buddyStepTraceSchema = z.strictObject({
  step: buddyStepRefSchema,
  record: buddyStepRecordSchema.nullable(),
  /** Oldest-first, like every event arm below. */
  compactions: z.array(buddyCompactionRecordSchema).readonly(),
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
const buddyTraceReadObjectSchema = z.strictObject({
  runId: typeIdSchema(ID_PREFIX.workload),
  records: z.array(buddyTraceRecordSchema).readonly(),
  steps: z.array(buddyStepTraceSchema).readonly(),
});
export interface BuddyTraceRead extends z.output<typeof buddyTraceReadObjectSchema> {}
export const buddyTraceReadSchema: z.ZodType<BuddyTraceRead> = buddyTraceReadObjectSchema;

export const buddyTraceInputSchema = z.strictObject({
  workloadId: typeIdSchema(ID_PREFIX.workload),
  limit: z.int().positive().max(BUDDY_TRACE_READ_MAX).optional(),
});
export type BuddyTraceInput = z.infer<typeof buddyTraceInputSchema>;

/** A hatch owner's read of the fires their own hatches raised: the records the ring still holds for them, newest
 *  first. No workload and no owner argument — the caller's own id is the scope. */
export const buddyHatchTraceReadSchema = z.strictObject({
  records: z.array(buddyHatchFireRecordSchema).readonly(),
});
export type BuddyHatchTraceRead = z.infer<typeof buddyHatchTraceReadSchema>;

export const buddyHatchTraceInputSchema = z.strictObject({
  limit: z.int().positive().max(BUDDY_TRACE_READ_MAX).optional(),
});
export type BuddyHatchTraceInput = z.infer<typeof buddyHatchTraceInputSchema>;
