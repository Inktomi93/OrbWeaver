// The contributor proof's Home capture, bounded.
//
// It runs the exact Snap invocation the workflow used to run directly, against the dev server
// `ci:contributor-ready` started, and it ends the step itself when the capture passes its ceiling. Why:
// on the macOS runner a cold Vite graph served one module per two minutes (`vite:load 132629.58ms [fs]`,
// which is event-loop queue time, not a disk read) and the capture step sat there until the job cap. A
// bound that fires must NAME what spent the time — the slowest modules from the dev server's own Vite
// debug log — because a bare "timed out" after six hours tells the next author nothing.
//
// Readiness is not re-measured here: Snap's `--cold-start` waits on `html[data-app-ready]`, the app's own
// readiness signal, and `ci:contributor-ready` already proved the dev server answers only after its
// authenticated transform graph is drained. This door adds the ceiling and the evidence, never a sleep.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { slowestModuleLines } from "@orb/tooling/dev";
import { EXIT } from "@orb/tooling/floor/cli/exit-contract";
import { budget, loadKillMessage } from "@orb/tooling/floor/host/load-budget";
import { observeProcessGroup, spawnFullPriorityChild } from "@orb/tooling/floor/process/proc";
import { inheritedProcessEnv } from "@orb/tooling/floor/process/process-env";

// The quiet-box base. Measured 2026-12-03 against a prepared dev server on a loaded 24-core Linux box:
// the whole capture is 8.2s, so this is ~29x that and only a starved runner or a wedged browser reaches it.
// `budget` stretches it by the box's contention, never above the 10-minute house ceiling.
const CAPTURE_BASE_MS = 240_000;
const KILL_GRACE_MS = 5000;
const SNAP_TAIL_LINES = 5;
const MODULE_EVIDENCE_COUNT = 5;
const OVERRAN = Symbol("overran");
const { RUNNER_TEMP, DEV_ORIGIN } = inheritedProcessEnv();
if (RUNNER_TEMP === undefined || DEV_ORIGIN === undefined) {
  throw new Error("Contributor CI requires RUNNER_TEMP and DEV_ORIGIN");
}
const SNAP_LOG = join(RUNNER_TEMP, "contributor-snap.log");
const DEV_LOG = join(RUNNER_TEMP, "contributor-dev.log");

/** The last readable lines of a log: what the child was doing when its bound fired. */
function tail(path: string, count: number): readonly string[] {
  if (!existsSync(path)) {
    return [`no log at ${path}`];
  }
  const lines = stripVTControlCharacters(readFileSync(path, "utf8")).trimEnd().split("\n");
  return lines.slice(-count);
}

/** The evidence block a reader needs to act: which modules spent the time, and where Snap had got to. */
function overrunEvidence(elapsedMs: number, budgetMs: number): string {
  const rows = [
    loadKillMessage({ what: "the contributor Home capture", budgetMs, baseMs: CAPTURE_BASE_MS }),
    `CAPTURE_OVERRUN wall=${String(elapsedMs)}ms ceiling=${String(budgetMs)}ms base=${String(CAPTURE_BASE_MS)}ms`,
  ];
  const slowest = slowestModuleLines(existsSync(DEV_LOG) ? readFileSync(DEV_LOG, "utf8") : "", MODULE_EVIDENCE_COUNT);
  if (slowest.length === 0) {
    rows.push(`MODULE_EVIDENCE none: no vite:load/vite:transform lines in ${DEV_LOG}`);
  } else {
    rows.push("MODULE_EVIDENCE the dev server's slowest modules (load times are queue time behind its one transform thread):");
    for (const line of slowest) {
      rows.push(`MODULE_EVIDENCE ${line}`);
    }
  }
  rows.push("SNAP_TAIL the capture's last lines:");
  for (const line of tail(SNAP_LOG, SNAP_TAIL_LINES)) {
    rows.push(`SNAP_TAIL ${line}`);
  }
  return rows.join("\n");
}

const ceilingMs = budget(CAPTURE_BASE_MS);
const startedAt = Date.now();
const child = spawnFullPriorityChild(
  "pnpm",
  ["snap", "--cold-start", "--base", DEV_ORIGIN, "--map", "--aria", "--json", "--out", "contributor-home"],
  // Its own group on POSIX so the ceiling takes Chromium with it; win32 attaches a console instead.
  { detached: process.platform !== "win32", logPath: SNAP_LOG },
);
if (child.pid === undefined) {
  throw new Error("the contributor capture could not spawn");
}
// Captured before the wait: a tree observation taken after its root exits cannot find the descendants.
const tree = observeProcessGroup(child.pid);
const timer = new AbortController();
const ended = await Promise.race([child.wait(), sleep(ceilingMs, OVERRAN, { signal: timer.signal })]);
timer.abort();
const wallMs = Date.now() - startedAt;
if (ended === OVERRAN) {
  tree?.signal("SIGTERM");
  await sleep(KILL_GRACE_MS);
  tree?.signal("SIGKILL");
  await Promise.race([child.wait(), sleep(KILL_GRACE_MS)]);
  const evidence = overrunEvidence(wallMs, ceilingMs);
  console.error(evidence);
  // The step summary and the uploaded artifact both read this file, so the failure carries its own reason.
  appendFileSync(SNAP_LOG, `\n${evidence}\n`);
  child.unref();
  process.exitCode = EXIT.toolError;
} else {
  process.exitCode = ended.error === undefined ? (ended.code ?? EXIT.toolError) : EXIT.toolError;
  console.log(`CAPTURE wall=${String(wallMs)}ms ceiling=${String(ceilingMs)}ms exit=${String(process.exitCode)}`);
}
