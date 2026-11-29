// The Den's view model: the session transcript as the Den's console and the Workshop's build log, a build's state from
// its workload row, and the pose the buddy's sprite plays for that state. Pure, so a spec feeds it real transcript rows.
//
// THE CONSOLE NEVER READS THE MODEL'S PROSE FOR MEANING. A reply prints as text; a tool line prints the tool name and the
// path or script from the call's structured arguments; a failed check prints the checker's own output verbatim (D364).

import type { BuddyPose } from "@orb/contracts/buddy";
import type { WorkloadStatus } from "@orb/contracts/workloads";
import { jsonObjectOf, parseJsonText } from "@orb/kit/json";
import type { LogLine } from "@orb/ui/log-viewer";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { BUDDY_HOST, BUDDY_NAME, BUDDY_YOU, BUILD_STATE_WORDS, DEN_COMPACTED_LINE, DEN_COMPACTION_SOURCE, workshopSpend } from "./buddy-copy.ts";

export type BuddyTranscriptEntry = inferOutput<Trpc["buddy"]["transcript"]>[number];
type WorkloadRow = inferOutput<Trpc["workloads"]["list"]>[number];
type TurnSpend = NonNullable<inferOutput<Trpc["buddy"]["budget"]>["build"]>["turns"][number];
export type BuddyBuildRow = Extract<WorkloadRow, { readonly kind: "buddy-build"; readonly poison: false }>;

const YOU = { label: BUDDY_YOU, tone: "primary" } as const;
const BUDDY = { label: BUDDY_NAME, tone: "neutral" } as const;
const HOST = { label: BUDDY_HOST, tone: "info" } as const;

// A turn the user or the buddy spoke, or the host's compaction mark; a tool entry has no console line.
function spokenLine(entry: BuddyTranscriptEntry): LogLine[] {
  switch (entry.kind) {
    case "user":
      return [{ text: entry.text, speaker: YOU }];
    case "assistant":
      return entry.text === "" ? [] : [{ text: entry.text, speaker: BUDDY }];
    case "compaction":
      return [{ text: DEN_COMPACTED_LINE, speaker: HOST, source: DEN_COMPACTION_SOURCE, level: "info" }];
    case "tool":
      return [];
  }
}

/** The Den's console: what the user said, what the buddy replied, and where the host compacted the session. */
export function denLines(entries: readonly BuddyTranscriptEntry[]): readonly LogLine[] {
  return entries.flatMap(spokenLine);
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
    return `$ ${script.split("\n", 1)[0] ?? ""}`;
  }
  return name;
}

// One transcript entry in the build log: a tool call, its result, and each failed check's output verbatim.
function buildLine(entry: BuddyTranscriptEntry): LogLine[] {
  if (entry.kind !== "tool") {
    return spokenLine(entry);
  }
  const tool = { label: entry.name, tone: "info" } as const;
  const failedChecks = entry.checks.filter((check) => check.exitCode !== 0).map((check): LogLine => ({ text: check.output, speaker: tool, level: "error" }));
  return [{ text: callSummary(entry.name, entry.arguments), speaker: tool }, { text: entry.result, level: entry.isError ? "error" : "info" }, ...failedChecks];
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

/** The state the Den shows for the session's newest build and whether a proposal waits on it. */
export function buildState(build: BuddyBuildRow | null, proposalWaiting: boolean): BuildState {
  if (build === null) {
    return proposalWaiting ? "proposal" : "idle";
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
      if (proposalWaiting) {
        return "proposal";
      }
      switch (build.result?.end) {
        case "capped":
          return "capped";
        case "failed-checks":
          return "failed-checks";
        case "step-limit":
          return "step-limit";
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
  finished: "cheering",
  capped: "sulking",
  "failed-checks": "hurt",
  "step-limit": "thinking",
  failed: "hurt",
  stopped: "idle",
};

/** The status chip's tone and word for each build state. */
export const BUILD_STATE_VOCABULARY = {
  idle: { label: BUILD_STATE_WORDS.idle, tone: "neutral", expected: true },
  queued: { label: BUILD_STATE_WORDS.queued, tone: "neutral" },
  building: { label: BUILD_STATE_WORDS.building, tone: "info" },
  proposal: { label: BUILD_STATE_WORDS.proposal, tone: "warning" },
  finished: { label: BUILD_STATE_WORDS.finished, tone: "success" },
  capped: { label: BUILD_STATE_WORDS.capped, tone: "warning" },
  "failed-checks": { label: BUILD_STATE_WORDS["failed-checks"], tone: "destructive" },
  "step-limit": { label: BUILD_STATE_WORDS["step-limit"], tone: "warning" },
  failed: { label: BUILD_STATE_WORDS.failed, tone: "destructive" },
  stopped: { label: BUILD_STATE_WORDS.stopped, tone: "neutral" },
} as const;

/** A build that stopped at the step limit: the Workshop offers Continue. A build stopped at the project limit continues
 *  when the user raises the limit instead. */
export function buildWaitsToContinue(state: BuildState): boolean {
  return state === "step-limit";
}

/** The newest build of one session among the caller's buddy builds, newest first by creation. */
export function sessionBuild(rows: readonly WorkloadRow[], sessionId: string): BuddyBuildRow | null {
  const builds = rows.filter((row): row is BuddyBuildRow => row.kind === "buddy-build" && !row.poison && row.params.sessionId === sessionId);
  return builds.toSorted((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}
