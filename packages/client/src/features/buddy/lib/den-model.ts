// The Den's view model: the session transcript as the Den's console and the Workshop's build log, a build's state from
// its workload row, and the pose the buddy's sprite plays for that state. Pure, so a spec feeds it real transcript rows.
//
// THE CONSOLE NEVER READS THE MODEL'S PROSE FOR MEANING. A reply prints as text; a tool line prints the tool name and the
// path or script from the call's structured arguments, with the first line its answer printed (the Workshop's log holds
// the rest); the step's thinking prints folded above the reply; a failed check prints the checker's own output verbatim
// (D364). The console closes on how the newest build ended when it stopped at the workspace limit or on failing checks,
// so a stopped build never ends on an empty line.

import type {
  BuddyBondTier,
  BuddyBuildOutcome,
  BuddyCompanionView,
  BuddyEvent,
  BuddyFood,
  BuddyMood,
  BuddyPose,
  BuddyStat,
  BuddyStats,
  BuddyTemperament,
} from "@orb/contracts/buddy";
import {
  BUDDY_ASK_TOOL,
  BUDDY_BOND_TIER_XP,
  BUDDY_BOND_TIERS,
  BUDDY_LINK_SETTING_TOOL,
  BUDDY_STATS,
  buddyAskArgumentsSchema,
  buddyBashResultSchema,
} from "@orb/contracts/buddy";
import type { AgentAction } from "@orb/contracts/identity";
import type { ConfigGroupId } from "@orb/contracts/settings-catalog";
import type { BuddyFailedCheck, WorkloadStatus } from "@orb/contracts/workloads";
import type { BuddyBranchId, BuddyDraftId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { jsonObjectOf, parseJsonText } from "@orb/kit/json";
import type { CozyPixelIllustration } from "@orb/ui/cozy-pixel";
import type { LogLine } from "@orb/ui/log-viewer";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { isConfigGroupId } from "#lib";
import { buddyLinkedSettingSchema } from "./buddy.ts";
import type { DenAwayNews } from "./buddy-copy.ts";
import {
  BUDDY_HOST,
  BUDDY_NAME,
  BUDDY_YOU,
  BUILD_STATE_WORDS,
  DEN_BOND_TIER_WORDS,
  DEN_CHECK_PASSED_LINE,
  DEN_CHECK_SOURCE,
  DEN_COMPACTED_LINE,
  DEN_COMPACTION_SOURCE,
  DEN_MOOD_LINE,
  DEN_RESTATEMENT_LINE,
  DEN_RESTATEMENT_SOURCE,
  DEN_STAT_WORDS,
  DEN_STDERR_SOURCE,
  DEN_STDOUT_SOURCE,
  DEN_THINKING_SOURCE,
  denBashExitLine,
  denCheckFailedLine,
  denResultPreview,
  HATCH_TEMPERAMENT_WORDS,
  workshopSpend,
} from "./buddy-copy.ts";

export type BuddyTranscriptEntry = inferOutput<Trpc["buddy"]["transcript"]>[number];
type WorkloadRow = inferOutput<Trpc["workloads"]["list"]>[number];
type TurnSpend = NonNullable<inferOutput<Trpc["buddy"]["budget"]>["build"]>["turns"][number];
export type BuddyBuildRow = Extract<WorkloadRow, { readonly kind: "buddy-build"; readonly poison: false }>;

const YOU = { label: BUDDY_YOU, tone: "primary" } as const;
const BUDDY = { label: BUDDY_NAME, tone: "neutral" } as const;
const HOST = { label: BUDDY_HOST, tone: "info" } as const;

type ToolEntry = Extract<BuddyTranscriptEntry, { readonly kind: "tool" }>;

/** The question an ask call's own arguments state, whether or not its answer has landed; `undefined` for any other
 *  call. The answer's entry arrives only once the user replied, so an open question is read from the call alone. */
export function callAsk(call: { readonly name: string; readonly arguments: string }): ReturnType<typeof buddyAskArgumentsSchema.parse> | undefined {
  if (call.name !== BUDDY_ASK_TOOL) {
    return undefined;
  }
  const args = buddyAskArgumentsSchema.safeParse(parseJsonText(call.arguments));
  return args.success ? args.data : undefined;
}

// An ask that ran, read from the call's structured arguments; `undefined` for any other call.
function askOf(entry: ToolEntry): ReturnType<typeof buddyAskArgumentsSchema.parse> | undefined {
  return entry.isError ? undefined : callAsk(entry);
}

/** The question a successful ask offered, which the console prints as the familiar's own message; `undefined` for any
 *  other call and for a refused ask. */
export const askedQuestion = (entry: ToolEntry): string | undefined => askOf(entry)?.question;

/** One answer the buddy offered with its question. */
interface DenChoice {
  readonly label: string;
  readonly recommended: boolean;
}

/** The ask a session is waiting on: the newest assistant step's `ask_user` call that no tool entry answers. A
 *  compaction only shortens what a step sends, so it is not a thing that answers. `undefined` when nothing waits on the
 *  user. */
export function openAskOf(
  entries: readonly BuddyTranscriptEntry[],
): { readonly toolCallId: string; readonly ask: NonNullable<ReturnType<typeof callAsk>> } | undefined {
  const stepAt = entries.findLastIndex((entry) => entry.kind === "assistant");
  const step = entries[stepAt];
  if (step?.kind !== "assistant") {
    return undefined;
  }
  // A user's new message after the step is a build that moved on, which closes the question.
  if (entries.slice(stepAt + 1).some((entry) => entry.kind === "user")) {
    return undefined;
  }
  // Only an entry LANDED AFTER the step answers its calls, the same rule the server's unanswered-ask walk reads. An
  // earlier step's tool entry can carry the same id (a stateless provider, a recorded corpus), and it answered that step's
  // call, not this one.
  const answered = new Set(entries.slice(stepAt + 1).flatMap((entry) => (entry.kind === "tool" ? [entry.toolCallId] : [])));
  for (const call of step.calls) {
    const ask = answered.has(call.toolCallId) ? undefined : callAsk(call);
    if (ask !== undefined) {
      return { toolCallId: call.toolCallId, ask };
    }
  }
  return undefined;
}

// One ask's offered choices: the contract's optional recommendation reads as the console's boolean.
function choicesOf(ask: NonNullable<ReturnType<typeof callAsk>>): readonly DenChoice[] {
  return (ask.choices ?? []).map((choice) => ({ label: choice.label, recommended: choice.recommended === true }));
}

/** What the session waits on from the user, derived once for the prompt, the choices and the transcript. */
export type DenQuestion =
  /** A stored ask the newest build still holds: its choices are the answer, and its question prints. */
  | { readonly kind: "open"; readonly toolCallId: string; readonly choices: readonly DenChoice[] }
  /** The server holds a turn on an answer whose step is not stored yet — the agent-sdk wire stores a step at its turn's
   *  end (D370) — so the question cannot print; the console says in words that the familiar waits. */
  | { readonly kind: "waiting" }
  /** A stored ask no live build holds: the user stopped the build, or it died at the question. The question stays in
   *  the log, its choices are gone, and the prompt starts the next build. */
  | { readonly kind: "lapsed"; readonly toolCallId: string }
  | { readonly kind: "none" };

/** What the console knows about the wait: whether the server waits on an answer, and whether a running build holds that
 *  turn. A queued build cannot hold an ask (a message answers the live one), and a cancelling build abandons it. */
export interface DenWaitFacts {
  readonly asking: boolean;
  readonly held: boolean;
}

/** The session's one question, from the record and its own wait facts: a stored ask a running build holds is open, a
 *  stored ask nothing holds is lapsed, and a server waiting with no stored step is waiting. */
export function denQuestion(entries: readonly BuddyTranscriptEntry[], { asking, held }: DenWaitFacts): DenQuestion {
  const open = openAskOf(entries);
  if (open !== undefined) {
    const toolCallId = open.toolCallId;
    return held ? { kind: "open", toolCallId, choices: choicesOf(open.ask) } : { kind: "lapsed", toolCallId };
  }
  return asking ? { kind: "waiting" } : { kind: "none" };
}

/** A place in Settings the familiar pointed the user at in chat, as its `link_setting` call answered. */
export interface DenSettingLink {
  readonly group: ConfigGroupId;
  readonly sub: string;
  readonly setting: string | undefined;
  readonly label: string;
}

/** The places the chat's `link_setting` calls pointed at, each once. A refused call, and a result that is not the tool's
 *  answer, point at nothing. */
export function settingLinksOf(entries: readonly BuddyTranscriptEntry[]): readonly DenSettingLink[] {
  const links = new Map<string, DenSettingLink>();
  for (const entry of entries) {
    if (entry.kind !== "tool" || entry.name !== BUDDY_LINK_SETTING_TOOL || entry.isError) {
      continue;
    }
    const answer = buddyLinkedSettingSchema.safeParse(parseJsonText(entry.result));
    if (!answer.success) {
      continue;
    }
    const { group, sub, setting } = answer.data.link;
    if (!isConfigGroupId(group)) {
      continue;
    }
    links.set([group, sub, setting ?? ""].join("."), { group, sub, setting, label: answer.data.label });
  }
  return [...links.values()];
}

// One host line per check a tool call ran: passed, or failed with the checker's exit code. The output stays in the
// Workshop's log, and the console's ending prints the one that stopped the build.
function checkRunLines(entry: Extract<BuddyTranscriptEntry, { readonly kind: "tool" }>): LogLine[] {
  return entry.checks.map(
    (check): LogLine =>
      check.exitCode === 0
        ? { text: DEN_CHECK_PASSED_LINE, speaker: HOST, source: DEN_CHECK_SOURCE, level: "info" }
        : { text: denCheckFailedLine(check.exitCode), speaker: HOST, source: DEN_CHECK_SOURCE, level: "warn" },
  );
}

// A turn the user or the buddy spoke, the buddy's question, or the host's compaction mark; any other tool entry has no
// console line.
function spokenLine(entry: BuddyTranscriptEntry): LogLine[] {
  switch (entry.kind) {
    case "user":
      return [{ text: entry.text, speaker: YOU }];
    case "assistant":
      // The step after a compaction restates the model's own notes for the next send; the Workshop keeps them folded
      // for a reader diagnosing the run, and `denLines` draws the console's one host line instead.
      if (entry.restatement) {
        return [{ text: entry.text, speaker: BUDDY, source: DEN_RESTATEMENT_SOURCE, level: "info", fold: true }];
      }
      return entry.text === "" ? [] : [{ text: entry.text, speaker: BUDDY, prose: true }];
    case "compaction":
      return [{ text: DEN_COMPACTED_LINE, speaker: HOST, source: DEN_COMPACTION_SOURCE, level: "info" }];
    case "tool": {
      const question = askedQuestion(entry);
      return question === undefined ? [] : [{ text: question, speaker: BUDDY }];
    }
  }
}

// The model's own thinking for a step, labelled and folded: the console shows the familiar at work before its reply.
function thinkingLines(entry: Extract<BuddyTranscriptEntry, { readonly kind: "assistant" }>): LogLine[] {
  const thinking = entry.reasoning.trim();
  return thinking === "" ? [] : [{ text: thinking, speaker: BUDDY, source: DEN_THINKING_SOURCE, level: "info", fold: true }];
}

// The first non-blank line of a tool answer's text, undented.
function firstLine(text: string): string | undefined {
  const line = text.trim().split("\n", 1)[0]?.trim() ?? "";
  return line === "" ? undefined : line;
}

// A tool call's answer as the console shows it: the first line of what it printed, capped. A bash answer answers JSON, so
// its output streams are read out of it, and a call the loop refused without running it answers the registry's
// `{ error }` shape, so its reason prints rather than the JSON it arrived in. A failed command's own complaint is its
// stderr; a passing one's is its stdout. A write or edit's answer is the host's own bookkeeping, which its call line
// already names, so it prints nothing. The Workshop's build log holds every line.
function resultLine(entry: ToolEntry): LogLine[] {
  const bash = buddyBashResultSchema.safeParse(parseJsonText(entry.result));
  if (bash.success) {
    const { exitCode, stdout, stderr } = bash.data;
    const failed = entry.isError || exitCode !== 0;
    const streams: readonly (readonly [string, string])[] = failed
      ? [
          [DEN_STDERR_SOURCE, stderr],
          [DEN_STDOUT_SOURCE, stdout],
        ]
      : [
          [DEN_STDOUT_SOURCE, stdout],
          [DEN_STDERR_SOURCE, stderr],
        ];
    for (const [source, text] of streams) {
      const first = firstLine(text);
      if (first !== undefined) {
        return [{ text: denResultPreview(first), speaker: HOST, source, ...(source === DEN_STDERR_SOURCE ? { level: "warn" as const } : {}) }];
      }
    }
    return [];
  }
  const refusal = jsonObjectOf(parseJsonText(entry.result))?.["error"];
  if (typeof refusal === "string") {
    return [{ text: denResultPreview(refusal), speaker: HOST, level: "warn" }];
  }
  return [];
}

// The call itself, as the host ran it: the file a write or edit touches, or the host command a bash script runs.
function callLine(entry: ToolEntry): LogLine[] {
  return [{ text: callSummary(entry.name, entry.arguments), speaker: HOST }];
}

/** How the session's newest build ended, as far as the console closes on it. */
export interface DenEnding {
  readonly state: BuildState;
  readonly failedCheck: BuddyFailedCheck | null;
  /** The estimate a limit stop inside a step weighed, as the build's result keeps it. */
  readonly limitEstimate: number | null;
  /** The reason the server gave a build that broke; `null` for every build that ended in its own outcome. */
  readonly error: string | null;
}

// One entry's console lines: a tool call's summary and the first line of its answer, the step's folded thinking above
// its reply, the ask's question, and each check run. The step after a compaction is host-summarised by its one line.
function consoleLine(entry: BuddyTranscriptEntry): LogLine[] {
  if (entry.kind === "assistant") {
    return entry.restatement
      ? [{ text: DEN_RESTATEMENT_LINE, speaker: HOST, source: DEN_RESTATEMENT_SOURCE, level: "info" }]
      : [...thinkingLines(entry), ...spokenLine(entry)];
  }
  if (entry.kind === "tool") {
    return [...(askedQuestion(entry) === undefined ? [...callLine(entry), ...resultLine(entry)] : []), ...spokenLine(entry), ...checkRunLines(entry)];
  }
  return spokenLine(entry);
}

/** The chat's log: what the user said, the familiar's folded thinking and its replies and questions, each tool call with
 *  the first line it printed, and each check run. The Den's console reads {@link denTranscript} instead. */
export function denLines(entries: readonly BuddyTranscriptEntry[]): readonly LogLine[] {
  return entries.flatMap(consoleLine);
}

// The part of a tool call's arguments a log line shows: the file it touched, or the first line of the script it ran.
function callSummary(name: string, argumentsJson: string): string {
  const args = jsonObjectOf(parseJsonText(argumentsJson));
  const path = args?.["path"];
  if (typeof path === "string") {
    return `${name} ${path}`;
  }
  const script = args?.["script"];
  if (typeof script === "string") {
    const first = script
      .split("\n")
      .find((line) => line.trim() !== "")
      ?.trim();
    return first === undefined ? name : `$ ${first}`;
  }
  return name;
}

// A tool call's result as the build log prints it. A bash call answers JSON with the output inside an escaped string, so
// its exit code and each stream print as their own lines, with the output's real line breaks. A call the loop refuses
// without running it answers in the tool registry's `{ error }` shape, so its reason prints as one line rather than the
// JSON it arrived in; any other result prints as it is.
function resultLines(entry: ToolEntry): LogLine[] {
  const level = entry.isError ? "error" : "info";
  const bash = buddyBashResultSchema.safeParse(parseJsonText(entry.result));
  if (!bash.success) {
    const refusal = jsonObjectOf(parseJsonText(entry.result))?.["error"];
    return typeof refusal === "string" ? [{ text: refusal, level: "warn" }] : [{ text: entry.result, level, fold: true }];
  }
  const { exitCode, stdout, stderr } = bash.data;
  return [
    { text: denBashExitLine(exitCode), level: exitCode === 0 && !entry.isError ? "info" : "warn" },
    ...(stdout.trim() === "" ? [] : [{ text: stdout.trimEnd(), source: DEN_STDOUT_SOURCE, fold: true }]),
    ...(stderr.trim() === "" ? [] : [{ text: stderr.trimEnd(), source: DEN_STDERR_SOURCE, level: "warn" as const, fold: true }]),
  ];
}

// One transcript entry in the build log: a tool call, its result, and each failed check's output verbatim.
function buildLine(entry: BuddyTranscriptEntry): LogLine[] {
  if (entry.kind !== "tool") {
    return spokenLine(entry);
  }
  const tool = { label: entry.name, tone: "info" } as const;
  const failedChecks = entry.checks
    .filter((check) => check.exitCode !== 0)
    .map((check): LogLine => ({ text: check.output, speaker: tool, level: "error", fold: true }));
  return [{ text: callSummary(entry.name, entry.arguments), speaker: tool }, ...resultLines(entry), ...failedChecks];
}

/** The Workshop's build log: the buddy's replies, each tool call and its result, and every failed check verbatim. A model
 *  step the latest build paid for carries its spend as the line's gloss. */
export function workshopLines(entries: readonly BuddyTranscriptEntry[], turns: readonly TurnSpend[]): readonly LogLine[] {
  const spendBySeq = new Map(turns.map((turn) => [turn.seq, turn.spend]));
  return entries.flatMap((entry) => {
    const lines = buildLine(entry);
    const spend = entry.kind === "assistant" ? spendBySeq.get(entry.seq) : undefined;
    const [first, ...rest] = lines;
    if (spend === undefined || first === undefined || typeof first === "string") {
      return lines;
    }
    return [{ ...first, source: workshopSpend(spend.tokens, spend.costUsd) }, ...rest];
  });
}

/** A build's state as the Den names it. */
export type BuildState = keyof typeof BUILD_STATE_WORDS;

const ACTIVE: Readonly<Record<WorkloadStatus, boolean>> = {
  queued: true,
  running: true,
  cancelling: true,
  succeeded: false,
  failed: false,
  cancelled: false,
  ["worker_died"]: false,
};

/** Whether a build still holds the session: queued, running or being stopped. */
export function isBuildActive(build: BuddyBuildRow): boolean {
  return ACTIVE[build.status];
}

/** What waits on the user in a session: a proposal to review, a question to answer. */
export interface SessionWaits {
  readonly proposal: boolean;
  readonly asking: boolean;
}

/** The state the Den shows for the session's newest build and what waits on the user. A question holds its build's turn
 *  open, so it outranks every state the row reports, `running` included; a proposal to review is a finished build's
 *  next step and outranks the rest, as the inbox does. */
export function buildState(build: BuddyBuildRow | null, waits: SessionWaits): BuildState {
  if ((build === null || build.status === "succeeded") && waits.proposal) {
    return "proposal";
  }
  if (waits.asking) {
    return "asking";
  }
  if (build === null) {
    return "idle";
  }
  switch (build.status) {
    case "queued":
      return "queued";
    case "running":
    case "cancelling":
      return "building";
    case "cancelled":
      return "stopped";
    case "failed":
    case "worker_died":
      return "failed";
    case "succeeded":
      switch (build.result?.end) {
        case "capped":
          return "capped";
        case "failed-checks":
          return "failed-checks";
        case "step-limit":
          return "step-limit";
        case "provider-failed":
          return "provider-failed";
        // A build its model stopped writing is its own state: it waits for the user to continue it, and the chip,
        // the Workshop's controls and the console's closing note all read the same word.
        case "truncated":
          return "truncated";
        // A build abandoned at its question and no longer asking is stopped, like one the user stopped.
        case "asked":
          return "stopped";
        case "replied":
        case undefined:
          return "finished";
      }
  }
}

/** The pose the buddy holds in a build state. */
export const BUILD_STATE_POSE: Readonly<Record<BuildState, BuddyPose>> = {
  idle: "idle",
  queued: "thinking",
  building: "working",
  proposal: "proud",
  asking: "thinking",
  finished: "cheering",
  capped: "sulking",
  "failed-checks": "hurt",
  "step-limit": "thinking",
  // The model was out of reach, not the buddy at fault: no hurt pose.
  "provider-failed": "thinking",
  // A cut-off reply waits on the user to continue it, as a step-limited build does.
  truncated: "thinking",
  failed: "hurt",
  stopped: "idle",
};

/** The status chip's tone and word for each build state. */
export const BUILD_STATE_VOCABULARY = {
  idle: { label: BUILD_STATE_WORDS.idle, tone: "neutral", expected: true },
  queued: { label: BUILD_STATE_WORDS.queued, tone: "neutral" },
  building: { label: BUILD_STATE_WORDS.building, tone: "info" },
  proposal: { label: BUILD_STATE_WORDS.proposal, tone: "warning" },
  asking: { label: BUILD_STATE_WORDS.asking, tone: "warning" },
  finished: { label: BUILD_STATE_WORDS.finished, tone: "success" },
  capped: { label: BUILD_STATE_WORDS.capped, tone: "warning" },
  "failed-checks": { label: BUILD_STATE_WORDS["failed-checks"], tone: "destructive" },
  "step-limit": { label: BUILD_STATE_WORDS["step-limit"], tone: "warning" },
  truncated: { label: BUILD_STATE_WORDS.truncated, tone: "warning" },
  "provider-failed": { label: BUILD_STATE_WORDS["provider-failed"], tone: "warning" },
  failed: { label: BUILD_STATE_WORDS.failed, tone: "destructive" },
  stopped: { label: BUILD_STATE_WORDS.stopped, tone: "neutral" },
} as const;

/** A build that stopped at the step limit, whose model was cut off mid-reply, or whose model could not be reached: the
 *  Workshop offers Continue. A build stopped at the project limit continues when the user raises the limit instead. */
export function buildWaitsToContinue(state: BuildState): boolean {
  return state === "step-limit" || state === "truncated" || state === "provider-failed";
}

/** The buddy's mood as the habitat shows it: its companion mood, or asleep, which outranks every mood. */
export type DenMood = BuddyMood | "asleep";

type Companion = Pick<BuddyCompanionView, "mood" | "pose" | "asleep">;

export function denMood(companion: Companion): DenMood {
  return companion.asleep ? "asleep" : companion.mood;
}

/** The emote over the pet for each mood. */
export const DEN_MOOD_EMOTE = {
  content: "emoteHappy",
  working: "emoteDots",
  curious: "emoteQuestion",
  excited: "emoteStar",
  playful: "emoteMusic",
  proud: "emoteLove",
  queasy: "emoteSweat",
  grumpy: "emoteAngry",
  anxious: "emoteExclaim",
  asleep: "emoteSleepy",
} as const satisfies Record<DenMood, CozyPixelIllustration>;

/** The buddy's line in the dialogue box for each mood. */
export const DEN_MOOD_LINES = DEN_MOOD_LINE satisfies Record<DenMood, string>;
/** Each stat's, bond tier's and temperament's words, total over the contract's tuples. */
export const DEN_STAT_LABELS = DEN_STAT_WORDS satisfies Record<BuddyStat, string>;
export const DEN_BOND_TIER_LABELS = DEN_BOND_TIER_WORDS satisfies Record<BuddyBondTier, string>;
export const HATCH_TEMPERAMENTS = HATCH_TEMPERAMENT_WORDS satisfies Record<BuddyTemperament, { readonly label: string; readonly description: string }>;

/** What the hatch form starts with ticked: the actions a buddy needs to write, check, run and propose a plugin. A test
 *  run reaches the provider the user picks on this same form, so it starts ticked beside the build (D363: only a run
 *  judges a plugin's behavior); settings changes reach the user's configuration, so they start unticked. */
export const HATCH_GRANTS_DEFAULT: readonly AgentAction[] = ["workspace-write", "build", "test-run", "propose"];

/** The emote each temperament's choice shows in the hatch: its picture of the buddy's character. */
export const HATCH_TEMPERAMENT_EMOTE = {
  steady: "emoteDots",
  curious: "emoteQuestion",
  warm: "emoteLove",
  playful: "emoteMusic",
  studious: "emoteStar",
} as const satisfies Record<BuddyTemperament, CozyPixelIllustration>;

// A session with nothing under way shows the companion's own pose; a build's state, while it has one, shows that build.
const SESSION_AT_REST: Readonly<Record<BuildState, boolean>> = {
  idle: true,
  stopped: true,
  truncated: true,
  queued: false,
  building: false,
  proposal: false,
  asking: false,
  finished: false,
  capped: false,
  "failed-checks": false,
  "step-limit": false,
  "provider-failed": false,
  failed: false,
};

/** The build states whose model is at work: the bubble keeps to the mood's line through them, never a reaction. */
export const DEN_STREAMING_STATES: ReadonlySet<BuildState> = new Set<BuildState>(["queued", "building"]);

/** What the Den plays after a care action: the poses in order, the plain treat, the favourite food, and play. */
export const DEN_CARE_POSES = {
  fed: ["eating"],
  "fed-favourite": ["eating", "cheering"],
  played: ["running", "cheering"],
} as const satisfies Record<Extract<BuddyEvent, "fed" | "fed-favourite" | "played">, readonly BuddyPose[]>;

/** How long each care or quirk pose plays before the next, or before the pet returns to its own pose. A wander step
 *  glides for the `--motion-glide` token's span, so the two keep the same pace. */
export const DEN_POSE_STEP_MS = 1200;

/** Whether the session leaves the pet at rest: nothing under way, so it shows its own pose and may wander. */
export function denAtRest(state: BuildState): boolean {
  return SESSION_AT_REST[state];
}

/** One step of an idle quirk: the pose the pet plays and how far left of its own place it stands, in art pixels. */
export interface DenQuirkStep {
  readonly pose: BuddyPose;
  readonly left: number;
}

// How far the pet wanders: toward its food, and never past the narrow perch's view, which ends at its right edge.
const WANDER = 20;

/** The idle quirks each bond tier unlocks, never announced. A tier shows its own and every lower tier's. Each quirk
 *  starts with a facing pose no other quirk starts with and no mood shows, so its start reads apart from the rest, and
 *  ends back at the pet's own place. */
export const DEN_QUIRKS = {
  stranger: [
    [
      { pose: "sitting-left", left: 0 },
      { pose: "sitting-right", left: 0 },
    ],
  ],
  acquaintance: [
    [
      { pose: "walking-left", left: WANDER },
      { pose: "sitting-right", left: WANDER },
      { pose: "walking-right", left: 0 },
    ],
  ],
  friend: [
    [
      { pose: "running-left", left: WANDER },
      { pose: "running-right", left: 0 },
    ],
  ],
  bestie: [
    [
      { pose: "sitting-right", left: 0 },
      { pose: "running-left", left: WANDER },
      { pose: "cheering", left: WANDER },
      { pose: "walking-right", left: 0 },
    ],
  ],
} as const satisfies Record<BuddyBondTier, readonly (readonly DenQuirkStep[])[]>;
export type DenQuirk = readonly DenQuirkStep[];

/** The quirks a pet of bond `tier` may play: its tier's and every lower one's, lowest first. */
export function denQuirksAt(tier: BuddyBondTier): readonly DenQuirk[] {
  return BUDDY_BOND_TIERS.slice(0, BUDDY_BOND_TIERS.indexOf(tier) + 1).flatMap((reached): readonly DenQuirk[] => DEN_QUIRKS[reached]);
}

/** How long the pet rests at its place between quirks. */
export const DEN_QUIRK_EVERY_MS = 20_000;

/** The art each food stands as in the Den's food slot. */
export const DEN_FOOD_ART = { cupcake: "cupcake", mushrooms: "mushrooms", tea: "mugSteaming" } as const satisfies Record<BuddyFood, CozyPixelIllustration>;

/** The pose the pet plays: asleep sleeps, a session at rest shows the companion's pose, and a build shows its state's. */
export function denPose(state: BuildState, companion: Companion): BuddyPose {
  if (companion.asleep) {
    return "sleeping";
  }
  return SESSION_AT_REST[state] ? companion.pose : BUILD_STATE_POSE[state];
}

/** The bond meter: experience into the current tier over the tier's span, or a full bar at the last tier. */
export function denBondProgress(bond: BuddyCompanionView["bond"]): { readonly value: number; readonly max: number } {
  const floor = BUDDY_BOND_TIER_XP[bond.tier];
  if (bond.nextTierXp === null) {
    return { value: 1, max: 1 };
  }
  return { value: bond.xp - floor, max: bond.nextTierXp - floor };
}

// Stats start at the temperament's seed and grow by one per host event, so the stat meters share one scale that grows
// with the highest stat.
const STAT_SCALE_FLOOR = 10;

export function denStatScale(stats: BuddyStats): number {
  return Math.max(STAT_SCALE_FLOOR, ...BUDDY_STATS.map((stat) => stats[stat]));
}

/** The newest build of one session among the caller's buddy builds, newest first by creation. */
export function sessionBuild(rows: readonly WorkloadRow[], sessionId: BuddyBranchId): BuddyBuildRow | null {
  const builds = rows.filter((row): row is BuddyBuildRow => row.kind === "buddy-build" && !row.poison && row.params.sessionId === sessionId);
  return builds.toSorted((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

/** The id a draft card's path names its stored draft by. */
export const draftIdOf = (path: string): BuddyDraftId => typeIdSchema(ID_PREFIX.buddyDraft).parse(path);

/** The greeting's news: a build that ended on a reply counts as finished unless its session now waits on an answer;
 *  a build abandoned at its question counts as that question while it is still open and as stopped once it is not; a
 *  build the user stopped is no news. */
export function denAwayNews(
  greeting: { readonly endedSince: readonly { readonly sessionId: BuddyBranchId; readonly outcome: BuddyBuildOutcome }[]; readonly proposalsWaiting: number },
  askingIds: ReadonlySet<BuddyBranchId>,
): DenAwayNews {
  const ended = greeting.endedSince.filter((build) => build.outcome !== "cancelled");
  const asks = (build: { readonly sessionId: BuddyBranchId }): boolean => askingIds.has(build.sessionId);
  return {
    finished: ended.filter((build) => build.outcome === "replied" && !asks(build)).length,
    stopped: ended.filter((build) => (build.outcome === "asked" ? !asks(build) : build.outcome !== "replied")).length,
    asking: new Set(ended.flatMap((build) => ((build.outcome === "replied" || build.outcome === "asked") && asks(build) ? [build.sessionId] : []))).size,
    waiting: greeting.proposalsWaiting,
  };
}
