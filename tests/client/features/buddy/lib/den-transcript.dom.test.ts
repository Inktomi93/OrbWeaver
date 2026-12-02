// The Den console's transcript (4439): the user's line and the familiar's reply are messages, and EVERY run of reasoning
// and tool calls between two messages is ONE activity row. Its collapsed line counts only finished work, in one fixed
// order; while nothing has finished it names the first running item; expanding it shows each thought, each call with its
// status, its exact arguments and the full stored answer, never the JSON the answer arrived in.

import { BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import { mintToolCallId } from "@orb/contracts/chat";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  DEN_COMPACTED_LINE,
  DEN_STDERR_SOURCE,
  DEN_STDOUT_SOURCE,
  DEN_WAITING_ANSWER,
  WORKSHOP_STEP_LIMIT_LINE,
  WORKSHOP_TRUNCATED_LINE,
} from "#client/features/buddy/lib/buddy-copy.ts";
import type { BuddyTranscriptEntry, DenEnding } from "#client/features/buddy/lib/den-model.ts";
import type { DenActivityItem, DenActivityRow, DenTranscriptRow } from "#client/features/buddy/lib/den-transcript.ts";
import { denActivityLabel, denTranscript, NO_LIVE_TAIL } from "#client/features/buddy/lib/den-transcript.ts";

const ENDED: DenEnding = { state: "finished", end: "replied", failedCheck: null, limitEstimate: null, error: null };

function assistant(seq: number, text: string, reasoning = "", calls: readonly { name: string; args: Record<string, unknown> }[] = []): BuddyTranscriptEntry {
  return {
    kind: "assistant",
    seq,
    text,
    reasoning,
    calls: calls.map((call) => ({ toolCallId: mintToolCallId(`call-${String(seq)}-${call.name}`), name: call.name, arguments: JSON.stringify(call.args) })),
    usage: { tokensIn: null, tokensOut: null, costUsd: null },
    restatement: false,
  };
}

function tool(
  seq: number,
  toolCallId: string,
  call: { name: string; args: Record<string, unknown>; result: string; isError?: boolean; checks?: readonly { exitCode: number; output: string }[] },
): BuddyTranscriptEntry {
  return {
    kind: "tool",
    seq,
    toolCallId: mintToolCallId(toolCallId),
    name: call.name,
    arguments: JSON.stringify(call.args),
    result: call.result,
    isError: call.isError ?? false,
    seen: [],
    asked: [],
    ran: [],
    checks: call.checks ?? [],
  };
}

function rowsOf(entries: readonly BuddyTranscriptEntry[]): readonly DenTranscriptRow[] {
  return denTranscript(entries, ENDED);
}

function activity(row: DenTranscriptRow | undefined): DenActivityRow {
  if (row?.kind !== "activity") {
    throw new Error(`expected an activity row, found ${row?.kind ?? "no row"}`);
  }
  return row;
}

type CallItem = Extract<DenActivityItem, { readonly kind: "call" }>;

function callOf(item: DenActivityItem | undefined): CallItem {
  if (item?.kind !== "call") {
    throw new Error(`expected a call item, found ${item?.kind ?? "no item"}`);
  }
  return item;
}

test("one run of thoughts and calls between two messages is one activity row, and the reply is its own message", () => {
  const step = assistant(1, "Wrote both parts.", "First the header, then the body.", [
    { name: "write", args: { path: "src/a.js", content: "// a\n" } },
    { name: "bash", args: { script: "check" } },
  ]);
  const write = tool(2, "call-1-write", {
    name: "write",
    args: { path: "src/a.js", content: "// a\n" },
    result: JSON.stringify({ path: "/work/src/a.js", characters: 5 }),
  });
  const bash = tool(3, "call-1-bash", { name: "bash", args: { script: "check" }, result: JSON.stringify({ exitCode: 0, stdout: "ok", stderr: "" }) });
  const rows = rowsOf([{ kind: "user", seq: 0, text: "Build it" }, step, write, bash, assistant(4, "Done.")]);

  expect(rows.map((row) => row.kind)).toEqual(["message", "activity", "message", "activity", "message"]);
  // The step's thinking is a finished thought INSIDE the first run, never a top-level line of its own.
  expect(activity(rows[1]).items).toMatchObject([{ kind: "thought", text: "First the header, then the body.", running: false }]);
  expect(activity(rows[1]).label).toBe("1 thought");
  // Both calls of the step are finished inside ONE row, and that row counts them.
  const calls = activity(rows[3]);
  expect(calls.items.filter((entry) => entry.kind === "call")).toHaveLength(2);
  expect(calls.label).toBe("1 command, 1 edit");
  expect(calls.live).toBe(false);
});

test("the collapsed line counts only finished work, in one fixed order, singular at one", () => {
  const finished = (name: string): DenActivityItem => ({
    kind: "call",
    toolCallId: name,
    name,
    arguments: [],
    ended: { status: "ok", result: [] },
    waiting: false,
  });
  expect(denActivityLabel([finished("bash"), finished("bash"), finished("bash"), finished("write")])).toBe("3 commands, 1 edit");
  // The order is the owner's, whatever order the work landed in.
  expect(denActivityLabel([finished("edit"), finished("bash")])).toBe("1 command, 1 edit");
  expect(
    denActivityLabel([
      { kind: "thought", text: "a", running: false },
      { kind: "thought", text: "b", running: false },
    ]),
  ).toBe("2 thoughts");
  expect(denActivityLabel([{ kind: "line", text: "Checks passed.", level: "info" }])).toBe("");
});

test("each tool the familiar is offered counts as its own unit", () => {
  const finished = (name: string): DenActivityItem => ({
    kind: "call",
    toolCallId: name,
    name,
    arguments: [],
    ended: { status: "ok", result: [] },
    waiting: false,
  });
  // The offered set (D363): the shell is a command, both file writers are an edit, and the ask is a tool.
  expect(denActivityLabel([finished("bash")])).toBe("1 command");
  expect(denActivityLabel([finished("write")])).toBe("1 edit");
  expect(denActivityLabel([finished("edit")])).toBe("1 edit");
  expect(denActivityLabel([finished("ask_user")])).toBe("1 tool");
});

test("while nothing has finished the line names the first running item, and a finished count outranks it", () => {
  const runningThought: DenActivityItem = { kind: "thought", text: "thinking", running: true };
  const runningCommand: DenActivityItem = { kind: "call", toolCallId: "a", name: "bash", arguments: [], ended: null, waiting: false };
  const runningCode: DenActivityItem = { kind: "call", toolCallId: "c", name: "execute", arguments: [], ended: null, waiting: false };
  const runningEdit: DenActivityItem = { kind: "call", toolCallId: "d", name: "edit", arguments: [], ended: null, waiting: false };
  const runningOther: DenActivityItem = { kind: "call", toolCallId: "f", name: "ask_user", arguments: [], ended: null, waiting: false };

  expect(denActivityLabel([runningThought])).toBe("Thinking…");
  expect(denActivityLabel([runningCommand])).toBe("Running command…");
  expect(denActivityLabel([runningCode])).toBe("Preparing code…");
  expect(denActivityLabel([runningEdit])).toBe("Writing a file…");
  // The running line names the work, never the raw tool id.
  expect(denActivityLabel([runningOther])).toBe("Running a tool…");
  // A finished count is the label even while something after it still runs; the row says it is live another way.
  expect(denActivityLabel([{ kind: "thought", text: "a", running: false }, runningCommand])).toBe("1 thought");
});

test("an ask's call finishes when its answer lands, so its row stops being live", () => {
  const ask = assistant(1, "", "", [{ name: "ask_user", args: { question: "Which die?" } }]);
  const answered = tool(2, "call-1-ask_user", { name: "ask_user", args: { question: "Which die?" }, result: JSON.stringify({ answer: "One die" }) });
  const next = assistant(3, "", "Picking one up.", [{ name: "read", args: { path: "src/die.ts" } }]);
  const rows = rowsOf([ask, answered, next]);

  expect(rows.map((row) => row.kind)).toEqual(["activity", "message", "activity"]);
  const asked = activity(rows[0]);
  expect(asked.live).toBe(false);
  const call = callOf(asked.items[0]);
  expect(call.ended).not.toBeNull();
  expect(call.ended?.status).toBe("ok");
  // The ask is finished work, counted as a tool, and the later step is the only live row.
  expect(asked.label).toBe("1 tool");
  expect(rows[1]).toMatchObject({ kind: "message", speaker: "familiar", text: "Which die?" });
  expect(activity(rows[2]).live).toBe(true);
});

test("an unanswered ask is the session's wait, never a running tool, and the answer finishes it in the row the question closed", () => {
  const ask = assistant(1, "", "", [
    { name: "bash", args: { script: "check" } },
    { name: "ask_user", args: { question: "Which die?" } },
  ]);
  // The bash entry carries a check, so the closed row must still take what belongs to the call that ran before the ask.
  const bash = tool(2, "call-1-bash", {
    name: "bash",
    args: { script: "check" },
    result: JSON.stringify({ exitCode: 0, stdout: "ok", stderr: "" }),
    checks: [{ exitCode: 0, output: "Checks passed." }],
  });
  const rows = rowsOf([ask, bash]);

  // The question prints after the step's calls and closes the run; nothing in it is still arriving.
  expect(rows.map((row) => row.kind)).toEqual(["activity", "message"]);
  const run = activity(rows[0]);
  expect(run).toMatchObject({ waiting: true, live: false });
  const calls = run.items.filter((item) => item.kind === "call");
  expect(calls.map((item) => item.name)).toEqual(["bash", "ask_user"]);
  expect(callOf(calls[1])).toMatchObject({ name: "ask_user", ended: null, waiting: true });
  // The bash finished before the question, so its count and its check sit in the same row.
  expect(run.label).toBe("1 command");
  expect(run.items.at(-1)).toEqual({ kind: "line", text: "Checks passed.", level: "info" });
  expect(rows[1]).toMatchObject({ kind: "message", speaker: "familiar", text: "Which die?" });

  // The answer lands in that closed row: the call finishes there, the wait ends, and the question stays one message.
  const answer = tool(3, "call-1-ask_user", { name: "ask_user", args: { question: "Which die?" }, result: JSON.stringify({ answer: "One die" }) });
  const settled = rowsOf([ask, bash, answer]);
  expect(settled).toHaveLength(2);
  const finished = activity(settled[0]);
  expect(finished).toMatchObject({ waiting: false, live: false, label: "1 command, 1 tool" });
  expect(callOf(finished.items.at(-2)).ended?.result).toStrictEqual([{ label: "answer", text: "One die" }]);
});

test("an ask holds the step where the model wrote it, so the call after it prints only once its own entry lands", () => {
  const step = assistant(1, "", "", [
    { name: BUDDY_ASK_TOOL, args: { question: "Which die?" } },
    { name: "bash", args: { script: "check" } },
  ]);
  const rows = rowsOf([step]);

  // The ask is the record's first call, so it prints first and its question closes the run there. The bash call has not
  // run: the ask holds the turn until the user answers (4512).
  expect(rows.map((row) => row.kind)).toEqual(["activity", "message"]);
  const run = activity(rows[0]);
  expect(run).toMatchObject({ waiting: true, live: false });
  expect(run.items).toHaveLength(1);
  expect(callOf(run.items[0])).toMatchObject({ name: BUDDY_ASK_TOOL, ended: null, waiting: true });
  expect(run.label).toBe(DEN_WAITING_ANSWER);
  expect(rows[1]).toMatchObject({ kind: "message", speaker: "familiar", text: "Which die?" });

  // The answer lands, and then the call after it runs: each prints in its own record position, after the question.
  const answer = tool(2, "call-1-ask_user", { name: BUDDY_ASK_TOOL, args: { question: "Which die?" }, result: JSON.stringify({ answer: "One die" }) });
  const bash = tool(3, "call-1-bash", { name: "bash", args: { script: "check" }, result: JSON.stringify({ exitCode: 0, stdout: "ok", stderr: "" }) });
  const settled = rowsOf([step, answer, bash]);
  expect(settled.map((row) => row.kind)).toEqual(["activity", "message", "activity"]);
  expect(activity(settled[2]).items.map((item) => (item.kind === "call" ? item.name : item.kind))).toEqual(["bash"]);
});

test("a lapsed ask keeps its question and prints no call, because no build holds it any more", () => {
  const step = assistant(1, "", "", [
    { name: "bash", args: { script: "check" } },
    { name: BUDDY_ASK_TOOL, args: { question: "Which die?" } },
  ]);
  const bash = tool(2, "call-1-bash", { name: "bash", args: { script: "check" }, result: JSON.stringify({ exitCode: 0, stdout: "ok", stderr: "" }) });
  const rows = denTranscript([step, bash], ENDED, NO_LIVE_TAIL, { kind: "lapsed", toolCallId: mintToolCallId("call-1-ask_user") });

  // The bash ran before the question. The ask never runs as work, so it is no call and no wait — only its question, which
  // the person still needs to read. Nothing in the row reads as live or waiting (4508).
  expect(rows.map((row) => row.kind)).toEqual(["activity", "message"]);
  const run = activity(rows[0]);
  expect(run).toMatchObject({ waiting: false, live: false, label: "1 command" });
  expect(run.items.map((item) => (item.kind === "call" ? item.name : item.kind))).toEqual(["bash"]);
  expect(rows[1]).toMatchObject({ kind: "message", speaker: "familiar", text: "Which die?" });
});

test("a refused ask asked nothing, and its reused id does not swallow a later step's question", () => {
  const refusedStep = assistant(1, "", "", [{ name: BUDDY_ASK_TOOL, args: { question: "Which die?" } }]);
  const refusal = tool(2, "call-1-ask_user", {
    name: BUDDY_ASK_TOOL,
    args: { question: "Which die?" },
    result: JSON.stringify({ error: "refused" }),
    isError: true,
  });
  // A stateless provider reuses a call id across steps (D370): this later ask must still print, though an earlier step's
  // refusal wore the same id.
  const reused = assistant(3, "", "", [{ name: BUDDY_ASK_TOOL, args: { question: "Roll it?" } }]);
  const reusedId = {
    ...reused,
    calls: [{ toolCallId: mintToolCallId("call-1-ask_user"), name: BUDDY_ASK_TOOL, arguments: JSON.stringify({ question: "Roll it?" }) }],
  };

  const refused = rowsOf([refusedStep, refusal]);
  // The loop refused the ask, so it asked nothing: its call prints as ordinary work, with no question and no wait.
  expect(refused.map((row) => row.kind)).toEqual(["activity"]);
  expect(callOf(activity(refused[0]).items[0])).toMatchObject({ name: BUDDY_ASK_TOOL, waiting: false, ended: { status: "refused" } });

  const later = rowsOf([refusedStep, refusal, reusedId]);
  // The later step's ask is unanswered, so it is the session's wait and its own question prints at its position, in the
  // run the refused call already opened.
  expect(later.at(-1)).toMatchObject({ kind: "message", speaker: "familiar", text: "Roll it?" });
  const run = activity(later.at(-2));
  expect(callOf(run.items[0])).toMatchObject({ name: BUDDY_ASK_TOOL, ended: { status: "refused" } });
  expect(callOf(run.items.at(-1))).toMatchObject({ name: BUDDY_ASK_TOOL, waiting: true, ended: null });
});

test("a call's status is ok, failed or refused from what its entry stored", () => {
  const confirmed = "call-1-bash";
  const entry = (result: string, isError = false): BuddyTranscriptEntry => tool(2, confirmed, { name: "bash", args: { script: "run" }, result, isError });
  const runOf = (steps: readonly BuddyTranscriptEntry[]): readonly DenActivityItem[] =>
    activity(rowsOf([assistant(1, "", "", [{ name: "bash", args: { script: "run" } }]), ...steps])[0]).items;
  const statusOf = (steps: readonly BuddyTranscriptEntry[]): string | undefined => {
    const found = runOf(steps)[0];
    return found?.kind === "call" ? found.ended?.status : undefined;
  };

  expect(statusOf([entry(JSON.stringify({ exitCode: 0, stdout: "", stderr: "" }))])).toBe("ok");
  expect(statusOf([entry(JSON.stringify({ exitCode: 1, stdout: "", stderr: "boom" }))])).toBe("failed");
  // A tool that ran and refused its own work answered its own words: it failed.
  expect(statusOf([entry("write: /etc/passwd is not a path inside /work", true)])).toBe("failed");
  // The loop's own answer to a call it would not run is the registry's `{ error }` shape.
  expect(statusOf([entry(JSON.stringify({ error: "refused: the workspace limit" }), true)])).toBe("refused");
  // A call whose entry has not landed yet is still at work, with no status at all.
  expect(runOf([])[0]).toMatchObject({ kind: "call", ended: null });
});

test("expanding a call shows its exact command, its full stored output and never the JSON it arrived in", () => {
  const script = "printf 'one\\ntwo\\n'";
  const result = JSON.stringify({ exitCode: 2, stdout: "one\ntwo\n", stderr: "src/a.ts:1: bad" });
  const rows = rowsOf([assistant(1, "", "", [{ name: "bash", args: { script } }]), tool(2, "call-1-bash", { name: "bash", args: { script }, result })]);
  const call = callOf(activity(rows[0]).items[0]);

  expect(call.arguments).toEqual([{ label: "command", text: script }]);
  expect(call.ended?.result).toEqual([
    { label: "exit", text: "2" },
    { label: DEN_STDOUT_SOURCE, text: "one\ntwo" },
    { label: DEN_STDERR_SOURCE, text: "src/a.ts:1: bad" },
  ]);
  const printed = [...call.arguments, ...(call.ended?.result ?? [])].map((part) => part.text);
  expect(printed).not.toContain(result);
  expect(nonEmpty(printed).some((text) => text.includes('"exitCode"'))).toBe(false);
});

test("an edit's arguments print under their own names, and its stored answer is not a JSON dump", () => {
  const args = { path: "src/a.ts", oldText: "one", newText: "two" };
  const result = JSON.stringify({ path: "/work/src/a.ts" });
  const rows = rowsOf([assistant(1, "", "", [{ name: "edit", args }]), tool(2, "call-1-edit", { name: "edit", args, result })]);
  const call = callOf(activity(rows[0]).items[0]);
  expect(call.arguments).toEqual([
    { label: "path", text: "src/a.ts" },
    { label: "oldText", text: "one" },
    { label: "newText", text: "two" },
  ]);
  expect(call.ended?.result).toEqual([{ label: "path", text: "/work/src/a.ts" }]);
});

test("a check a call ran prints inside the run, and a compaction is its own host row", () => {
  const rows = rowsOf([
    assistant(1, "", "", [{ name: "bash", args: { script: "check" } }]),
    tool(2, "call-1-bash", {
      name: "bash",
      args: { script: "check" },
      result: JSON.stringify({ exitCode: 0, stdout: "", stderr: "" }),
      checks: [{ exitCode: 1, output: "bad" }],
    }),
    {
      kind: "compaction",
      seq: 3,
      summary: "notes",
      openState: "",
      throughSeq: 2,
      manual: false,
      usage: { tokensIn: null, tokensOut: null, costUsd: null },
    },
  ]);
  expect(rows.map((row) => row.kind)).toEqual(["activity", "note"]);
  expect(activity(rows[0]).items.at(-1)).toEqual({ kind: "line", text: "Checks failed (exit 1).", level: "warn" });
  expect(rows[1]).toMatchObject({ kind: "note", text: DEN_COMPACTED_LINE });
});

test("a live step's reasoning opens the run and its text a message, and neither outlives the stored entry", () => {
  const live = denTranscript([{ kind: "user", seq: 0, text: "Build it" }], ENDED, { reasoning: "Reading the manifest.", text: "" });
  expect(live.map((row) => row.kind)).toEqual(["message", "activity"]);
  expect(activity(live[1]).label).toBe("Thinking…");
  expect(activity(live[1]).live).toBe(true);

  const speaking = denTranscript([], ENDED, { reasoning: "Reading.", text: "Writing it" });
  expect(speaking.map((row) => row.kind)).toEqual(["activity", "message"]);
  // The thought finished before the text began, so the run counts it while the reply is still arriving.
  expect(activity(speaking[0]).label).toBe("1 thought");
  expect(speaking[1]).toMatchObject({ kind: "message", speaker: "familiar", text: "Writing it", live: true });

  // The stored step replaces both: the tail is empty once its entry lands.
  const settled = denTranscript([assistant(1, "Writing it", "Reading.")], ENDED);
  expect(settled.map((row) => row.kind)).toEqual(["activity", "message"]);
  expect(settled).toMatchObject([
    { kind: "activity", live: false },
    { kind: "message", live: false },
  ]);
});

test("how the build ended closes the transcript after the last run", () => {
  const rows = denTranscript([assistant(1, "", "thinking")], {
    state: "failed-checks",
    end: "failed-checks",
    failedCheck: { exitCode: 1, output: "src/a.ts:1: bad" },
    limitEstimate: null,
    error: null,
  });
  expect(rows.map((row) => row.kind)).toEqual(["activity", "note"]);
  expect(rows[1]).toMatchObject({ kind: "note", level: "error", detail: "src/a.ts:1: bad" });
  expect(activity(rows[0]).items[0]?.kind).toBe("thought");
});

test("a build stopped at the step ceiling closes the console on the ceiling it reached", () => {
  const rows = denTranscript([assistant(1, "", "thinking")], {
    state: "step-limit",
    end: "step-limit",
    failedCheck: null,
    limitEstimate: null,
    error: null,
  });
  expect(rows.map((row) => row.kind)).toEqual(["activity", "note"]);
  expect(rows[1]).toMatchObject({ kind: "note", level: "warn", text: WORKSHOP_STEP_LIMIT_LINE });
  expect(WORKSHOP_STEP_LIMIT_LINE).not.toMatch(/\b(error|failed)\b/iu);
});

test("a cut-off reply closes the console on the cut, and a stop with no cut invents no line", () => {
  const ending = { state: "stopped", failedCheck: null, limitEstimate: null, error: null } as const;
  const cut = denTranscript([assistant(1, "", "thinking")], { ...ending, end: "truncated" });
  expect(cut.map((row) => row.kind)).toEqual(["activity", "note"]);
  expect(cut[1]).toMatchObject({ kind: "note", level: "warn", text: WORKSHOP_TRUNCATED_LINE });
  // `stopped` is also where a cancel and an abandoned ask land; neither made the model stop writing, so neither gets an
  // ending line the record does not support.
  expect(denTranscript([assistant(1, "", "thinking")], { ...ending, end: "asked" }).map((row) => row.kind)).toEqual(["activity"]);
});
