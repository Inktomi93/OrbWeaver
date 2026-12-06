// The Den's pet and meters read the companion the server works out: sleep outranks any build, a session at rest shows the
// companion's own pose, the bond bar spans only the current tier, and the stat meters share a scale the top stat grows.
// A build whose model could not be reached waits to continue, as a step-limit stop does, and never shows the hurt pose.

import { BUDDY_ASK_TOOL, BUDDY_BOND_TIER_XP } from "@orb/contracts/buddy";
import { mintToolCallId } from "@orb/contracts/chat";
import type { BuddyBranchId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { DEN_RESTATEMENT_LINE, DEN_RESULT_PREVIEW_MAX, DEN_STDERR_SOURCE, DEN_THINKING_SOURCE } from "#client/features/buddy/lib/buddy-copy.ts";
import type { BuddyTranscriptEntry, BuildState } from "#client/features/buddy/lib/den-model.ts";
import {
  BUILD_STATE_POSE,
  buildWaitsToContinue,
  denAwayNews,
  denBondProgress,
  denLines,
  denPose,
  denQuestion,
  denStatScale,
  openAskOf,
} from "#client/features/buddy/lib/den-model.ts";

const AWAKE = { mood: "curious", pose: "thinking", asleep: false } as const;
const STATS = { lore: 1, wit: 2, warmth: 3, mischief: 4, focus: 5 };
// Every build state, so a new one fails tsc here until the sleep case covers it.
const EVERY_STATE: Readonly<Record<BuildState, BuildState>> = {
  idle: "idle",
  queued: "queued",
  building: "building",
  proposal: "proposal",
  asking: "asking",
  finished: "finished",
  capped: "capped",
  "failed-checks": "failed-checks",
  "step-limit": "step-limit",
  truncated: "truncated",
  "provider-failed": "provider-failed",
  failed: "failed",
  stopped: "stopped",
};

test("a sleeping buddy sleeps through every build state", () => {
  for (const state of Object.values(EVERY_STATE)) {
    expect(denPose(state, { ...AWAKE, asleep: true })).toBe("sleeping");
  }
});

test("a session at rest shows the companion's pose, and a running build shows the state's", () => {
  expect(denPose("idle", AWAKE)).toBe(AWAKE.pose);
  expect(denPose("stopped", AWAKE)).toBe(AWAKE.pose);
  expect(denPose("building", AWAKE)).toBe(BUILD_STATE_POSE.building);
  expect(denPose("capped", AWAKE)).toBe(BUILD_STATE_POSE.capped);
});

test("a build whose model could not be reached waits to continue, and is not hurt", () => {
  expect(buildWaitsToContinue("provider-failed")).toBe(true);
  expect(BUILD_STATE_POSE["provider-failed"]).not.toBe(BUILD_STATE_POSE.failed);
  // The control: failed checks are the user's code failing, which hurts and does not offer Continue.
  expect(BUILD_STATE_POSE["failed-checks"]).toBe(BUILD_STATE_POSE.failed);
  expect(buildWaitsToContinue("failed-checks")).toBe(false);
});

test("the bond bar spans the current tier only, and the last tier is a full bar", () => {
  const floor = BUDDY_BOND_TIER_XP.acquaintance;
  const next = BUDDY_BOND_TIER_XP.friend;
  expect(denBondProgress({ tier: "acquaintance", xp: floor + 3, nextTierXp: next })).toEqual({ value: 3, max: next - floor });
  expect(denBondProgress({ tier: "bestie", xp: BUDDY_BOND_TIER_XP.bestie + 999, nextTierXp: null })).toEqual({ value: 1, max: 1 });
});

test("the stat scale holds its floor while the stats are small, then follows the top stat past it", () => {
  const floor = denStatScale({ lore: 0, wit: 0, warmth: 0, mischief: 0, focus: 0 });
  expect(floor).toBeGreaterThan(STATS.focus);
  expect(denStatScale(STATS)).toBe(floor);
  expect(denStatScale({ ...STATS, wit: floor + 7 })).toBe(floor + 7);
});

test("the console says the familiar reoriented after a compaction instead of printing the model's own notes", () => {
  const restated: BuddyTranscriptEntry = {
    kind: "assistant",
    seq: 1,
    text: "Goal: build a plugin.\nOpen state: nothing written yet.\nNext step: write main.ts.",
    reasoning: "",
    calls: [],
    usage: { tokensIn: null, tokensOut: null, costUsd: null, costProvenance: "unrecorded" },
    restatement: true,
  };
  expect(denLines([restated]).map((line) => (typeof line === "string" ? line : line.text))).toEqual([DEN_RESTATEMENT_LINE]);
  // The control: an ordinary reply still prints its own words.
  const reply: BuddyTranscriptEntry = { ...restated, restatement: false, text: "Ready." };
  expect(denLines([reply]).map((line) => (typeof line === "string" ? line : line.text))).toEqual(["Ready."]);
});

// A transcript entry as the pane reads it, for the console's stream cases.
function assistantEntry(seq: number, text: string, reasoning = ""): BuddyTranscriptEntry {
  return {
    kind: "assistant",
    seq,
    text,
    reasoning,
    calls: [],
    usage: { tokensIn: null, tokensOut: null, costUsd: null, costProvenance: "unrecorded" },
    restatement: false,
  };
}

function toolEntry(
  seq: number,
  call: {
    readonly name: string;
    readonly args: Record<string, unknown>;
    readonly result: string;
    readonly isError?: boolean;
    readonly checks?: readonly { readonly exitCode: number; readonly output: string }[];
  },
): BuddyTranscriptEntry {
  return {
    kind: "tool",
    seq,
    toolCallId: mintToolCallId(`call-${String(seq)}`),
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

const TEXT_OF = (entries: readonly BuddyTranscriptEntry[]): readonly string[] => denLines(entries).map((line) => (typeof line === "string" ? line : line.text));

test("the console prints each tool call as the host ran it and the first line it printed, never the JSON the answer arrived in", () => {
  const entries: readonly BuddyTranscriptEntry[] = [
    { kind: "user", seq: 0, text: "Build it" },
    assistantEntry(1, "Writing it."),
    toolEntry(2, { name: "write", args: { path: "src/a.ts", content: "// a\n" }, result: JSON.stringify({ path: "/work/src/a.ts", characters: 5 }) }),
    toolEntry(3, { name: "bash", args: { script: "printf 'one\\ntwo\\n'" }, result: JSON.stringify({ exitCode: 0, stdout: "one\ntwo\n", stderr: "" }) }),
    toolEntry(4, {
      name: "bash",
      args: { script: "check" },
      result: JSON.stringify({ exitCode: 1, stdout: "noise", stderr: "src/a.ts:1: bad" }),
      checks: [{ exitCode: 0, output: "Checks passed." }],
    }),
  ];
  // A write's answer is the host's bookkeeping, so only its call prints; a passing command's line is its stdout, a failing
  // one's its stderr; the check run prints once, and no line is the raw answer text.
  expect(TEXT_OF(entries)).toEqual([
    "Build it",
    "Writing it.",
    "write src/a.ts",
    "$ printf 'one\\ntwo\\n'",
    "one",
    "$ check",
    "src/a.ts:1: bad",
    "Checks passed.",
  ]);
  expect(nonEmpty(denLines(entries)).some((line) => typeof line !== "string" && line.text.includes('"characters"'))).toBe(false);
});

test("a failed command's own complaint is its console line, and a refused call prints the registry's reason", () => {
  const failed = denLines([toolEntry(1, { name: "bash", args: { script: "run" }, result: JSON.stringify({ exitCode: 2, stdout: "noise", stderr: "boom" }) })]);
  expect(failed.map((line) => (typeof line === "string" ? line : line.text))).toEqual(["$ run", "boom"]);
  expect(failed[1]).toMatchObject({ level: "warn", source: DEN_STDERR_SOURCE });

  const refused = denLines([
    toolEntry(1, { name: "bash", args: { script: "run" }, result: JSON.stringify({ error: "refused: the workspace limit" }), isError: true }),
  ]);
  expect(refused.map((line) => (typeof line === "string" ? line : line.text))).toEqual(["$ run", "refused: the workspace limit"]);
  expect(refused[1]).toMatchObject({ level: "warn" });
});

test("the model's thinking prints folded above its reply, and a tool answer's first line is capped", () => {
  const thinking = denLines([assistantEntry(1, "Done.", "Read the manifest.\nThen write.")]);
  expect(thinking[0]).toMatchObject({ text: "Read the manifest.\nThen write.", source: DEN_THINKING_SOURCE, level: "info", fold: true });
  expect(thinking[1]).toMatchObject({ text: "Done." });

  const long = "x".repeat(DEN_RESULT_PREVIEW_MAX + 50);
  const capped = denLines([toolEntry(1, { name: "bash", args: { script: "run" }, result: JSON.stringify({ exitCode: 2, stdout: "", stderr: long }) })]);
  expect(capped[1]).toMatchObject({ text: `${"x".repeat(DEN_RESULT_PREVIEW_MAX)}…` });
});

// A step that asked, as the pane reads it: the call's id is fixed so its answer can name it.
function askStep(
  seq: number,
  toolCallId: string,
  question: string,
  choices?: readonly { readonly label: string; readonly recommended?: boolean }[],
): BuddyTranscriptEntry {
  return {
    kind: "assistant",
    seq,
    text: "",
    reasoning: "",
    calls: [
      { toolCallId: mintToolCallId(toolCallId), name: BUDDY_ASK_TOOL, arguments: JSON.stringify({ question, ...(choices === undefined ? {} : { choices }) }) },
    ],
    usage: { tokensIn: null, tokensOut: null, costUsd: null, costProvenance: "unrecorded" },
    restatement: false,
  };
}

function answeredAsk(seq: number, toolCallId: string, answer: string): BuddyTranscriptEntry {
  return {
    kind: "tool",
    seq,
    toolCallId: mintToolCallId(toolCallId),
    name: BUDDY_ASK_TOOL,
    arguments: JSON.stringify({ question: "Which die?" }),
    result: JSON.stringify({ answer }),
    isError: false,
    seen: [],
    asked: [],
    ran: [],
    checks: [],
  };
}

test("a session's open question is its newest step's unanswered ask, and the answer or a new message closes it", () => {
  const open = askStep(1, "call-open", "Which die?", [{ label: "One", recommended: true }, { label: "Two" }]);
  expect(openAskOf([open])?.ask.question).toBe("Which die?");
  expect(denQuestion([open], { asking: true, held: true })).toStrictEqual({
    kind: "open",
    toolCallId: mintToolCallId("call-open"),
    choices: [
      { label: "One", recommended: true },
      { label: "Two", recommended: false },
    ],
  });

  // The answer's own entry closes the question, and the choices go with it.
  expect(openAskOf([open, answeredAsk(2, "call-open", "One")])).toBeUndefined();
  expect(denQuestion([open, answeredAsk(2, "call-open", "One")], { asking: false, held: true })).toStrictEqual({ kind: "none" });
  // An earlier step's call that reused the id answered THAT step, not this one: only an entry after the step closes it.
  const reusedId = {
    kind: "tool" as const,
    seq: 0,
    toolCallId: mintToolCallId("call-open"),
    name: "write",
    arguments: "{}",
    result: "{}",
    isError: false,
    seen: [],
    asked: [],
    ran: [],
    checks: [],
  };
  expect(openAskOf([reusedId, open])?.ask.question).toBe("Which die?");
  // A user's message newer than the step is a build that moved on, which closes a question nothing answered.
  expect(openAskOf([open, { kind: "user", seq: 2, text: "Never mind." }])).toBeUndefined();
  // The control: an ordinary step with no ask holds no question.
  expect(openAskOf([assistantEntry(1, "Done.")])).toBeUndefined();
});

test("the console's question is open only while a running build holds it, and a server waiting without a stored step is waiting", () => {
  const open = askStep(1, "call-open", "Which die?", [{ label: "One", recommended: true }, { label: "Two" }]);
  expect(denQuestion([open], { asking: true, held: true })).toStrictEqual({
    kind: "open",
    toolCallId: mintToolCallId("call-open"),
    choices: [
      { label: "One", recommended: true },
      { label: "Two", recommended: false },
    ],
  });
  // A build the user stopped holds nothing, though the server still reads its stored ask: the question stays in the log,
  // and its choices do not come back to be sent as a bare label.
  expect(denQuestion([open], { asking: true, held: false })).toStrictEqual({ kind: "lapsed", toolCallId: mintToolCallId("call-open") });
  // The agent-sdk wire stores a step at its turn's end (D370), so it reads asking with no question to print.
  expect(denQuestion([], { asking: true, held: false })).toStrictEqual({ kind: "waiting" });
  expect(denQuestion([], { asking: false, held: true })).toStrictEqual({ kind: "none" });
});

test("a question still open is the greeting's news; answered, the build it abandoned reads stopped", () => {
  const ids = createSeededIds();
  const endedSince = [
    { sessionId: ids.typeId(ID_PREFIX.buddyBranch), outcome: "asked" },
    { sessionId: ids.typeId(ID_PREFIX.buddyBranch), outcome: "asked" },
    { sessionId: ids.typeId(ID_PREFIX.buddyBranch), outcome: "replied" },
  ] as const;
  const [asking, , landed] = endedSince;

  // One question still waits on the user: its build is that question, never stopped news.
  expect(denAwayNews({ endedSince, proposalsWaiting: 0 }, new Set([asking.sessionId]))).toStrictEqual({ finished: 1, stopped: 1, asking: 1, waiting: 0 });
  // Once nothing waits, both abandoned builds are stopped news and the landed one is finished.
  expect(denAwayNews({ endedSince, proposalsWaiting: 2 }, new Set<BuddyBranchId>())).toStrictEqual({ finished: 1, stopped: 2, asking: 0, waiting: 2 });
  // A reply whose session reads as asking is not finished news yet.
  expect(denAwayNews({ endedSince, proposalsWaiting: 0 }, new Set([landed.sessionId]))).toStrictEqual({ finished: 0, stopped: 2, asking: 1, waiting: 0 });
});
