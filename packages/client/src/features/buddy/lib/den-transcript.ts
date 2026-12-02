// The Den console's transcript (D362, D364, item 4439): the session as the two things a reader follows — messages and the
// work between them. A user's line and the familiar's reply are message rows; EVERY run of reasoning and tool calls
// between two messages is ONE collapsible activity row, whose collapsed line counts the FINISHED work in one fixed order
// (`3 commands, 1 edit, 2 thoughts, 1 tool`) and whose expanded body holds each thought, each call with its status, the
// exact command or arguments and the full stored answer. Host chrome that is not the model's work — a compaction, the
// step after it, a build's ending — prints as its own row and closes the run it interrupted.
//
// The counts are DERIVED from the stored entries and never stored: a step's assistant entry opens a run with its
// reasoning as a finished thought and its calls as running items, each tool entry that lands finishes its call (and
// appends the checks that call ran), and the label is recomputed from what has landed. An ask is answered, not running:
// it prints where the model asked it, a live build's wait shows the call as the session's WAIT, and the answer finishes
// that call in the row the question already closed (4463). A step's calls print in the order the model wrote them, so an
// ask stops them: the calls after it run only once the user answers, and each prints when its own entry lands (4512). A
// live step (the `stream` frames of 4437) hangs off the same run as its running thought plus a trailing message, and both
// vanish the moment the step's own entry lands, which the caller marks by passing an empty tail. A running line names the
// unit of work, never the tool id.
//
// NO ROW PRINTS THE STORED JSON. `arguments` and `result` are decoded into named parts — the shell's script as the
// command itself, a write's or edit's fields under their own names, a bash answer's streams under the names the
// Workshop already prints them with — so a reader never sees `{"exitCode":…}` in the Den.

import type { BuddyToolName } from "@orb/contracts/buddy";
import { BUDDY_ASK_TOOL, BUDDY_TOOL_NAMES, buddyBashResultSchema } from "@orb/contracts/buddy";
import { jsonObjectOf, parseJsonText } from "@orb/kit/json";
import type { DenCallStatus } from "./buddy-copy.ts";
import {
  DEN_ACTIVITY_UNITS,
  DEN_BUILD_FAILED_DETAIL_HINT,
  DEN_BUILD_FAILED_LINE,
  DEN_CALL_EXIT,
  DEN_CALL_RESULT,
  DEN_CALL_SCRIPT,
  DEN_CHECK_PASSED_LINE,
  DEN_COMPACTED_LINE,
  DEN_COMPACTION_SOURCE,
  DEN_FAILED_CHECKS_LINE,
  DEN_RESTATEMENT_LINE,
  DEN_RESTATEMENT_SOURCE,
  DEN_RUNNING_CODE,
  DEN_RUNNING_COMMAND,
  DEN_RUNNING_EDIT,
  DEN_RUNNING_THOUGHT,
  DEN_RUNNING_TOOL,
  DEN_STDERR_SOURCE,
  DEN_STDOUT_SOURCE,
  DEN_WAITING_ANSWER,
  denCheckFailedLine,
  WORKSHOP_CAPPED_LINE,
  WORKSHOP_STEP_LIMIT_LINE,
  WORKSHOP_TRUNCATED_LINE,
  WORKSHOP_UNREACHABLE_LINE,
  workshopLimitEstimateLine,
} from "./buddy-copy.ts";
import type { BuddyTranscriptEntry, DenEnding, DenQuestion } from "./den-model.ts";
import { askedQuestion, callAsk, denQuestion } from "./den-model.ts";

/** How strongly a row reads: the host's own words, a warning, or a failure. */
const DEN_LINE_LEVELS = ["info", "warn", "error"] as const;

type DenLineLevel = (typeof DEN_LINE_LEVELS)[number];

/** One piece of a call's arguments or of its answer: the exact text under the name that says what it is. */
export interface DenCallPart {
  readonly label: string;
  readonly text: string;
}

/** A call that has landed: its verdict and the answer it stored. */
interface DenCallEnding {
  readonly status: DenCallStatus;
  readonly result: readonly DenCallPart[];
}

/** One thing the familiar did between two messages. */
export type DenActivityItem =
  /** Its own thinking. `running` while the model is still generating it; a stored thought has finished. */
  | { readonly kind: "thought"; readonly text: string; readonly running: boolean }
  | {
      readonly kind: "call";
      readonly toolCallId: string;
      readonly name: string;
      readonly arguments: readonly DenCallPart[];
      /** `null` until the call's own entry lands: the row paints it as still at work. */
      readonly ended: DenCallEnding | null;
      /** The ask opened its question and the user has not answered: not at work, waiting on the person (4463). */
      readonly waiting: boolean;
    }
  /** A check the call before it ran, printed where it happened. */
  | { readonly kind: "line"; readonly text: string; readonly level: DenLineLevel };

interface DenMessageRow {
  readonly kind: "message";
  readonly key: string;
  readonly speaker: "you" | "familiar";
  readonly text: string;
  /** The familiar's reply reads as prose; a command line or a label does not. */
  readonly prose: boolean;
  /** Still arriving: the live tail's partial reply. */
  readonly live: boolean;
}

interface DenNoteRow {
  readonly kind: "note";
  readonly key: string;
  readonly text: string;
  readonly level: DenLineLevel;
  readonly source?: string;
  /** The host's own output under the line (a failing checker's last words), folded by the renderer. */
  readonly detail?: string;
}

export interface DenActivityRow {
  readonly kind: "activity";
  readonly key: string;
  /** The collapsed line: what finished, or the first running item's status while nothing has. */
  readonly label: string;
  /** Something in the run has not finished. */
  readonly live: boolean;
  /** The run holds a question the user has not answered: the row reads as waiting on them, not at work. */
  readonly waiting: boolean;
  readonly items: readonly DenActivityItem[];
}

export type DenTranscriptRow = DenMessageRow | DenNoteRow | DenActivityRow;

/** The live tail of the step the model is generating right now (4437): the console paints it under the stored
 *  transcript and drops it the moment the step's own entry lands. */
export interface DenLiveTail {
  readonly text: string;
  readonly reasoning: string;
}

export const NO_LIVE_TAIL: DenLiveTail = { text: "", reasoning: "" };

type ToolEntry = Extract<BuddyTranscriptEntry, { readonly kind: "tool" }>;
type CallItem = Extract<DenActivityItem, { readonly kind: "call" }>;

// Which unit a finished call counts as, keyed by the tools the buddy is offered (D363): a new offered tool must name
// its unit here or this Record fails the build. A name outside the tuple — a chat tool's, a plugin's own — is a tool.
type DenActivityUnit = (typeof DEN_ACTIVITY_UNITS)[number];

const BUDDY_CALL_UNITS = {
  bash: "command",
  write: "edit",
  edit: "edit",
  [BUDDY_ASK_TOOL]: "tool",
} as const satisfies Record<BuddyToolName, DenActivityUnit>;

function isBuddyTool(name: string): name is BuddyToolName {
  return (BUDDY_TOOL_NAMES as readonly string[]).includes(name);
}

function callUnit(name: string): DenActivityUnit {
  return isBuddyTool(name) ? BUDDY_CALL_UNITS[name] : "tool";
}

// The status word for each unit, so a live line names the work and never the tool id. Total over the units: a new unit
// fails `tsc` here until it has a word.
const RUNNING_WORD: Readonly<Record<DenActivityUnit, string>> = {
  command: DEN_RUNNING_COMMAND,
  edit: DEN_RUNNING_EDIT,
  thought: DEN_RUNNING_THOUGHT,
  tool: DEN_RUNNING_TOOL,
};

function isWaiting(item: DenActivityItem): boolean {
  return item.kind === "call" && item.waiting;
}

function isRunning(item: DenActivityItem): boolean {
  switch (item.kind) {
    case "thought":
      return item.running;
    case "call":
      return item.ended === null && !item.waiting;
    case "line":
      return false;
  }
}

// The status word for the item a run is waiting on.
function runningLabel(item: DenActivityItem): string {
  if (item.kind === "thought") {
    return RUNNING_WORD.thought;
  }
  if (item.kind !== "call") {
    return "";
  }
  // A question is not a tool at work: the row says who it waits on.
  if (item.waiting) {
    return DEN_WAITING_ANSWER;
  }
  // Code mode is preparing the commands it will run, not running one.
  if (item.name === "execute" || item.name === "code") {
    return DEN_RUNNING_CODE;
  }
  return RUNNING_WORD[callUnit(item.name)];
}

/** The collapsed line of an activity row: the finished work counted in one fixed order, or — while nothing in the run
 *  has finished — the first item still owed (a running call or thought, or the question the user must answer), so a
 *  turn with no message yet still says what it is doing or waiting on. */
export function denActivityLabel(items: readonly DenActivityItem[]): string {
  const counted: Record<DenActivityUnit, number> = { command: 0, edit: 0, thought: 0, tool: 0 };
  let owed: DenActivityItem | undefined;
  for (const item of items) {
    switch (item.kind) {
      case "thought":
        if (item.running) {
          owed ??= item;
        } else {
          counted.thought += 1;
        }
        break;
      // A call counts only once its own entry answers it; an unanswered ask is the wait, never finished work.
      case "call":
        if (item.ended === null) {
          owed ??= item;
        } else {
          counted[callUnit(item.name)] += 1;
        }
        break;
      case "line":
        break;
    }
  }
  const parts = DEN_ACTIVITY_UNITS.filter((unit) => counted[unit] > 0).map((unit) => `${String(counted[unit])} ${unit}${counted[unit] === 1 ? "" : "s"}`);
  if (parts.length > 0) {
    return parts.join(", ");
  }
  return owed === undefined ? "" : runningLabel(owed);
}

// A value out of a call's stored JSON, as one readable line: its own text when it is a string, else its JSON form (a
// scalar or a short list), which is a FIELD of the answer, never the answer dumped whole.
function valueText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

// A JSON object's fields as named parts; text that is not an object stays one part under the caller's name for it.
function partsOf(text: string, name: string): readonly DenCallPart[] {
  const object = jsonObjectOf(parseJsonText(text));
  if (object === null) {
    return text.trim() === "" ? [] : [{ label: name, text }];
  }
  return Object.entries(object).map(([label, value]) => ({ label, text: valueText(value) }));
}

// A call's arguments as the expanded row shows them: the shell's script IS the command, under the name the Den prints a
// command under; any other tool's arguments print under their own names.
function callArguments(argumentsJson: string): readonly DenCallPart[] {
  const args = jsonObjectOf(parseJsonText(argumentsJson));
  if (args === null) {
    return [];
  }
  const script = args["script"];
  if (typeof script === "string") {
    return [{ label: DEN_CALL_SCRIPT, text: script }];
  }
  return Object.entries(args).map(([label, value]) => ({ label, text: valueText(value) }));
}

// What a call stored as its answer, as the row shows it. A bash answer is the tool's own record of one run, so its
// streams print under their names in full, and its exit code only when it did not pass; anything else is a JSON object's
// fields or the tool's own words.
function callResult(entry: ToolEntry): readonly DenCallPart[] {
  const bash = buddyBashResultSchema.safeParse(parseJsonText(entry.result));
  if (!bash.success) {
    return partsOf(entry.result, DEN_CALL_RESULT);
  }
  const { exitCode, stdout, stderr } = bash.data;
  return [
    ...(exitCode === 0 ? [] : [{ label: DEN_CALL_EXIT, text: String(exitCode) }]),
    ...(stdout.trim() === "" ? [] : [{ label: DEN_STDOUT_SOURCE, text: stdout.trimEnd() }]),
    ...(stderr.trim() === "" ? [] : [{ label: DEN_STDERR_SOURCE, text: stderr.trimEnd() }]),
  ];
}

// A bash call that exited non-zero ran and failed, and so did a tool that answered its own refusal; the loop's own
// answer to a call it would not run is the registry's `{ error }` shape.
function callStatus(entry: ToolEntry): DenCallStatus {
  const bash = buddyBashResultSchema.safeParse(parseJsonText(entry.result));
  if (bash.success) {
    return !entry.isError && bash.data.exitCode === 0 ? "ok" : "failed";
  }
  if (!entry.isError) {
    return "ok";
  }
  return jsonObjectOf(parseJsonText(entry.result))?.["error"] === undefined ? "failed" : "refused";
}

// The console's closing notes for each build state: a build stopped on failing checks prints the checker's last output
// folded under the line, one stopped at the workspace limit says the limit stopped it (and on what estimate when it
// stopped inside a step), one that used its whole step ceiling says the ceiling stopped it, one whose model was out of
// reach says so, and one that broke says so with the reason the server gave under Details in Changes. Every other state
// closes on its own lines.
function endingNotes({ state, end, failedCheck, limitEstimate, error }: DenEnding): readonly DenNoteRow[] {
  switch (state) {
    case "failed-checks":
      return failedCheck === null
        ? [{ kind: "note", key: "end-failed-checks", text: DEN_FAILED_CHECKS_LINE, level: "error" }]
        : [{ kind: "note", key: "end-failed-checks", text: DEN_FAILED_CHECKS_LINE, level: "error", detail: failedCheck.output }];
    case "capped":
      return limitEstimate === null
        ? [{ kind: "note", key: "end-capped", text: WORKSHOP_CAPPED_LINE, level: "warn" }]
        : [
            { kind: "note", key: "end-capped", text: WORKSHOP_CAPPED_LINE, level: "warn" },
            { kind: "note", key: "end-capped-estimate", text: workshopLimitEstimateLine(limitEstimate), level: "warn" },
          ];
    case "step-limit":
      return [{ kind: "note", key: "end-step-limit", text: WORKSHOP_STEP_LIMIT_LINE, level: "warn" }];
    case "provider-failed":
      return [{ kind: "note", key: "end-provider-failed", text: WORKSHOP_UNREACHABLE_LINE, level: "warn" }];
    // A cut-off reply is `stopped` (the chip's own word) and closes on the cut, never on an empty line.
    case "stopped":
      return end === "truncated" ? [{ kind: "note", key: "end-truncated", text: WORKSHOP_TRUNCATED_LINE, level: "warn" }] : [];
    case "failed":
      return error === null
        ? [{ kind: "note", key: "end-failed", text: DEN_BUILD_FAILED_LINE, level: "error" }]
        : [
            { kind: "note", key: "end-failed", text: DEN_BUILD_FAILED_LINE, level: "error" },
            { kind: "note", key: "end-failed-hint", text: DEN_BUILD_FAILED_DETAIL_HINT, level: "error" },
          ];
    case "idle":
    case "queued":
    case "building":
    case "proposal":
    case "finished":
    case "asking":
      return [];
  }
}

// The rows as they are built, and the run still open: only ever the last row, and the run a later entry finishes a call
// in. `question` is the session's one wait (4508); `printedAsks` are the questions already printed, so a question is one
// message whether it prints with its step or with its answer; `refusedAsks` are the ask calls the loop refused, keyed to
// the seq of the refusal so a reused call id from an earlier step cannot refuse a later ask — a refused ask asked
// nothing and prints as an ordinary call.
interface DenDraft {
  readonly rows: DenTranscriptRow[];
  run: DenActivityItem[] | null;
  readonly question: DenQuestion;
  readonly printedAsks: Set<string>;
  readonly refusedAsks: ReadonlyMap<string, number>;
}

function openRun(draft: DenDraft): DenActivityItem[] {
  const items = draft.run ?? [];
  draft.run = items;
  return items;
}

function closeRun(draft: DenDraft): void {
  const items = draft.run;
  if (items === null) {
    return;
  }
  draft.run = null;
  draft.rows.push({
    kind: "activity",
    // The row's own index: an arriving entry only ever appends rows, so an earlier run keeps its key.
    key: `run${String(draft.rows.length)}`,
    label: denActivityLabel(items),
    live: items.some(isRunning),
    waiting: items.some(isWaiting),
    items,
  });
}

// A message or a host row: it closes the run it interrupted.
function pushRow(draft: DenDraft, row: DenMessageRow | DenNoteRow): void {
  closeRun(draft);
  draft.rows.push(row);
}

// Finish the call the tool entry answers: in the run still open, else in the row the question's own message closed
// (4463). The row is handed back so the call's checks land beside it, and `commit` republishes a row the caller already
// wrote — a closed row carries the label and markers it had then, and finishing its waiting call changes both. `null`
// when the call is not in the transcript the pane read (a pruned or compacted session).
interface FinishedCall {
  readonly items: DenActivityItem[];
  commit: () => void;
}

function finishCall(draft: DenDraft, toolCallId: string, ended: DenCallEnding): FinishedCall | null {
  const items = draft.run;
  const waiting = items?.findIndex((item) => item.kind === "call" && item.toolCallId === toolCallId && item.ended === null) ?? -1;
  if (items !== null && waiting >= 0) {
    items[waiting] = { ...(items[waiting] as CallItem), ended, waiting: false };
    return { items, commit: () => undefined };
  }
  for (let index = draft.rows.length - 1; index >= 0; index -= 1) {
    const row = draft.rows[index];
    if (row?.kind !== "activity") {
      continue;
    }
    const at = row.items.findIndex((item) => item.kind === "call" && item.toolCallId === toolCallId && item.ended === null);
    if (at < 0) {
      continue;
    }
    const finished = [...row.items];
    finished[at] = { ...(finished[at] as CallItem), ended, waiting: false };
    return {
      items: finished,
      commit: (): void => {
        draft.rows[index] = { ...row, items: finished, label: denActivityLabel(finished), live: finished.some(isRunning), waiting: finished.some(isWaiting) };
      },
    };
  }
  return null;
}

function absorbAssistant(draft: DenDraft, entry: Extract<BuddyTranscriptEntry, { readonly kind: "assistant" }>): void {
  if (entry.restatement) {
    // The step after a compaction restates the model's own notes; the console says the host's line instead.
    pushRow(draft, { kind: "note", key: `n${String(entry.seq)}`, text: DEN_RESTATEMENT_LINE, level: "info", source: DEN_RESTATEMENT_SOURCE });
    return;
  }
  const thinking = entry.reasoning.trim();
  if (thinking !== "") {
    openRun(draft).push({ kind: "thought", text: thinking, running: false });
  }
  if (entry.text !== "") {
    // The reply ends the thinking that led to it; the calls it asks for open a run of their own after it.
    pushRow(draft, { kind: "message", key: `m${String(entry.seq)}`, speaker: "familiar", text: entry.text, prose: true, live: false });
  }
  // The loop runs a step's calls in the order the model wrote them, and an ask holds its turn open where it stands: the
  // calls after it have not run, so each prints when its own entry lands (loop.ts:634; 4512).
  for (const call of entry.calls) {
    // Only this step's refusal answers this step's call: an earlier step may have reused the id (D370).
    const refused = draft.refusedAsks.get(call.toolCallId);
    const ask = refused !== undefined && refused > entry.seq ? undefined : callAsk(call);
    if (ask === undefined) {
      openRun(draft).push({
        kind: "call",
        toolCallId: call.toolCallId,
        name: call.name,
        arguments: callArguments(call.arguments),
        ended: null,
        waiting: false,
      });
      continue;
    }
    // The question prints where the model asked it. A live build's wait also shows the call, as waiting on the person; a
    // lapsed ask shows no call, because nothing is coming to finish it and a running tool would be a lie (4463, 4508).
    const waiting = draft.question.kind === "open" && draft.question.toolCallId === call.toolCallId;
    const lapsed = draft.question.kind === "lapsed" && draft.question.toolCallId === call.toolCallId;
    if (!lapsed) {
      openRun(draft).push({ kind: "call", toolCallId: call.toolCallId, name: call.name, arguments: callArguments(call.arguments), ended: null, waiting });
    }
    draft.printedAsks.add(call.toolCallId);
    pushRow(draft, { kind: "message", key: `ask-${call.toolCallId}`, speaker: "familiar", text: ask.question, prose: true, live: false });
    // An ask stops its step: its later calls run only once the user answers.
    return;
  }
}

function absorbTool(draft: DenDraft, entry: ToolEntry): void {
  const ended: DenCallEnding = { status: callStatus(entry), result: callResult(entry) };
  // The answer finishes the ask's call where it sits, before the question closes the run: the row never stays live. A
  // call whose step is not in the transcript the pane read opens the run it belongs to.
  const landed = finishCall(draft, entry.toolCallId, ended);
  const items = landed?.items ?? openRun(draft);
  if (landed === null) {
    items.push({ kind: "call", toolCallId: entry.toolCallId, name: entry.name, arguments: callArguments(entry.arguments), ended, waiting: false });
  }
  const question = askedQuestion(entry);
  if (question !== undefined) {
    // A question the familiar asked is its own message, never a call folded into the run — and one the step already
    // printed stays one message.
    if (!draft.printedAsks.has(entry.toolCallId)) {
      pushRow(draft, { kind: "message", key: `ask-${entry.toolCallId}`, speaker: "familiar", text: question, prose: true, live: false });
    }
    landed?.commit();
    return;
  }
  // A check the call ran prints beside it, whether the call sits in the open run or in the row the question closed.
  for (const check of entry.checks) {
    items.push({
      kind: "line",
      text: check.exitCode === 0 ? DEN_CHECK_PASSED_LINE : denCheckFailedLine(check.exitCode),
      level: check.exitCode === 0 ? "info" : "warn",
    });
  }
  landed?.commit();
}

function absorbEntry(draft: DenDraft, entry: BuddyTranscriptEntry): void {
  switch (entry.kind) {
    case "user":
      pushRow(draft, { kind: "message", key: `m${String(entry.seq)}`, speaker: "you", text: entry.text, prose: false, live: false });
      return;
    case "assistant":
      absorbAssistant(draft, entry);
      return;
    case "tool":
      absorbTool(draft, entry);
      return;
    case "compaction":
      pushRow(draft, { kind: "note", key: `n${String(entry.seq)}`, text: DEN_COMPACTED_LINE, level: "info", source: DEN_COMPACTION_SOURCE });
      return;
  }
}

// The step being generated, under everything stored: its reasoning is a thought still arriving, and once its text has
// started the thought has finished and the reply prints below it.
function absorbLive(draft: DenDraft, live: DenLiveTail): void {
  const reasoning = live.reasoning.trim();
  if (reasoning !== "") {
    openRun(draft).push({ kind: "thought", text: reasoning, running: live.text === "" });
  }
  if (live.text !== "") {
    pushRow(draft, { kind: "message", key: "m-live", speaker: "familiar", text: live.text, prose: true, live: true });
  }
}

/** The Den console's transcript: every message the session holds, each run of work between two of them as one activity
 *  row, the host's own marks where they happened, the live tail of the step being generated, and how the newest build
 *  ended. `question` is the session's one derivation (4508); a caller with no build's facts gets the record's read alone,
 *  where a stored ask is still open. */
export function denTranscript(
  entries: readonly BuddyTranscriptEntry[],
  ending: DenEnding,
  live: DenLiveTail = NO_LIVE_TAIL,
  question: DenQuestion = denQuestion(entries, { asking: false, held: true }),
): readonly DenTranscriptRow[] {
  const draft: DenDraft = {
    rows: [],
    run: null,
    question,
    printedAsks: new Set(),
    refusedAsks: new Map(
      entries.flatMap((entry) => (entry.kind === "tool" && entry.name === BUDDY_ASK_TOOL && entry.isError ? [[entry.toolCallId, entry.seq] as const] : [])),
    ),
  };
  for (const entry of entries) {
    absorbEntry(draft, entry);
  }
  absorbLive(draft, live);
  closeRun(draft);
  return [...draft.rows, ...endingNotes(ending)];
}
