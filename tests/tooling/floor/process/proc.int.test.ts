// THE DEADLINE PINS for the two async spawn doors. `proc.test.ts` mocks `node:child_process` to
// pin signal OWNERSHIP; this file spawns REAL children with REAL descendants, because the two defects
// here are only visible in the process tree:
//
//   1. `spawnNicedTranscript` had NO timeout at all — the promise settled only on `error`/`close`, so one
//      wedged stage hung its whole caller forever, with no verdict and no artifact.
//   2. `spawnNiced`'s timeout called `child.kill("SIGKILL")` on the DIRECT child of a non-detached spawn,
//      so a command that forks descendants left them RUNNING after the caller had already seen
//      `timedOut: true` — orphans that go on to pollute a later run's measurements.
//
// SINCE IT ALSO HOLDS THE SYNC DOORS' CAPTURE PINS (bottom of the file) — `execNicedSync` /
// `execNicedSyncBuffer`. Same reason those live here rather than in `proc.test.ts`: that file MOCKS
// `node:child_process` wholesale to pin signal ownership, so `execFileSync` there is a `vi.fn()` returning
// undefined and no capture behaviour is observable through it. A real child that writes to stderr and exits
// non-zero is the only subject these properties have.
//
// Every child here is a `node -e` hang or a one-line write in its own group, torn down in `finally` where
// one is left behind; nothing touches the dev stack, a port, or the engines.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { errnoCode } from "@orb/kit/guards";
import { expect, test } from "@orb/testkit/tooling";
import { processInfo } from "@orb/tooling/floor/host/platform";
import { execNicedSync, execNicedSyncBuffer, platformSpawn, runNicedSync, spawnNiced, spawnNicedTranscript } from "@orb/tooling/floor/process/proc";
import { z } from "zod";
import { scaledBudget } from "../../_load-budget.ts";

test("the synchronous door forwards stdin byte-for-byte while retaining captured streams and exit status", () => {
  const input = "space name\0colon:tab\tname\0";
  const result = runNicedSync(
    process.execPath,
    ["-e", "process.stdout.write(require('node:fs').readFileSync(0)); process.stderr.write('diagnostic'); process.exit(7);"],
    { input },
  );
  expect(result).toEqual({ status: 7, stdout: input, stderr: "diagnostic" });
});

test("every door spawns through cross-spawn on win32 and through node's own spawn everywhere else", () => {
  expect(platformSpawn("linux")).toEqual({ spawn, spawnSync });
  expect(platformSpawn("darwin")).toEqual({ spawn, spawnSync });
  const win32 = platformSpawn("win32");
  expect(win32.spawn, "the win32 door is cross-spawn's, not node's").not.toBe(spawn);
  expect(win32.spawnSync).not.toBe(spawnSync);
  // cross-spawn is a working door on every platform, so the win32 choice can be exercised here.
  expect(win32.spawnSync(process.execPath, ["-e", "0"]).status).toBe(0);
});

// The arms below measure how long a real deadline took to settle against a hung child, which no injected clock
// can drive; a duration reads the monotonic clock.
const elapsedNowMs = (): number => performance.now();

/** The child body: fork a DESCENDANT, publish both pids, then hang forever. The descendant is spawned
 *  WITHOUT `detached`, so it inherits the child's process group — which is exactly the tree a
 *  direct-child-only kill leaves behind. */
function hangWithDescendant(outFile: string): string {
  return [
    "const { spawn } = require('node:child_process');",
    "const { writeFileSync } = require('node:fs');",
    "const kid = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1e9)'], { stdio: 'ignore' });",
    `writeFileSync(${JSON.stringify(outFile)}, JSON.stringify({ parent: process.pid, kid: kid.pid }));`,
    "setInterval(() => undefined, 1e9);",
  ].join("\n");
}

/** The child gets a resolvable PATH and NOTHING else — the CAPTURE_OPTS spelling from
 *  the retired verify run test, with `fromEntries` so the SCREAMING key is not a literal. */
// biome-ignore lint/style/noProcessEnv: the child needs a resolvable PATH and nothing else — reading the parent's PATH here IS the point, not app config.
const CAPTURE_ENV = Object.fromEntries([["PATH", process.env["PATH"] ?? ""]]);

const PID_WAIT_TICK_MS = 50;
const PID_WAIT_TICKS = 100;
const DEADLINE_MS = 1500;
/** How long we allow the door to settle PAST its own deadline before calling it a hang. */
const SETTLE_SLACK_MS = scaledBudget(20_000);

const childPidsSchema = z.object({ parent: z.number(), kid: z.number() });
type ChildPids = z.output<typeof childPidsSchema>;

async function readPids(file: string): Promise<ChildPids> {
  for (let i = 0; i < PID_WAIT_TICKS; i += 1) {
    if (existsSync(file)) {
      return childPidsSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    }
    await sleep(PID_WAIT_TICK_MS);
  }
  throw new Error("the planted child never published its pids — the fixture, not the door, is broken");
}

/** The process table is the honest answer to "is it gone": `process.kill(pid, 0)` would answer
 *  EPERM-vs-ESRCH, and a zombie is still listed. */
function alive(pid: number): boolean {
  return processInfo(pid) !== null;
}

async function waitGone(pid: number): Promise<boolean> {
  for (let i = 0; i < PID_WAIT_TICKS; i += 1) {
    if (!alive(pid)) {
      return true;
    }
    await sleep(PID_WAIT_TICK_MS);
  }
  return false;
}

function killTree(pids: ChildPids | null): void {
  for (const pid of pids === null ? [] : [pids.parent, pids.kid]) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // The test owns these disposable pids and the door under test may already have reaped them — the
      // same cleanup posture as the stack fixtures.
    }
  }
}

test("spawnNicedTranscript: a wedged child settles AT the deadline, says so, and its whole group dies (#1508)", async () => {
  const home = mkdtempSync(path.join(tmpdir(), "orb-proc-transcript-"));
  const pidFile = path.join(home, "pids.json");
  let pids: ChildPids | null = null;
  try {
    const started = elapsedNowMs();
    const result = await spawnNicedTranscript(process.execPath, ["-e", hangWithDescendant(pidFile)], {
      cwd: home,
      env: CAPTURE_ENV,
      timeoutMs: DEADLINE_MS,
    });
    const elapsed = elapsedNowMs() - started;
    pids = childPidsSchema.parse(JSON.parse(readFileSync(pidFile, "utf8")));

    // It SETTLED — the whole point. Before the fix this promise never resolved at all.
    expect(elapsed, "the door must settle at its own deadline, not run forever").toBeLessThan(DEADLINE_MS + SETTLE_SLACK_MS);
    // …and it is LOUD about why, so a stage log names the hang instead of ending mid-sentence.
    expect(result.transcript).toContain("TIMED OUT");
    // `code: null` is the file's own contract for "killed by signal" — ALWAYS a tool error, never a verdict.
    expect(result.code).toBeNull();
    // THE GROUP, not just the child: the descendant is the process a direct-child kill leaves running.
    expect(await waitGone(pids.parent), "the timed-out child must be gone").toBe(true);
    expect(await waitGone(pids.kid), "…and so must its DESCENDANT — the kill is a group kill").toBe(true);
  } finally {
    killTree(pids);
    rmSync(home, { recursive: true, force: true });
  }
});

test("spawnNicedTranscript: a post-timeout sweep that rejects before the child closes is reported, not an unhandled rejection", async () => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", record);
  try {
    const result = await spawnNicedTranscript(process.execPath, ["-e", "setInterval(() => undefined, 1e9)"], {
      cwd: process.cwd(),
      env: CAPTURE_ENV,
      timeoutMs: 200,
      teardown: {
        arm: () => ({ dispose: () => undefined }),
        afterTimeoutKill: () => Promise.reject(new Error("process completion metadata unavailable: /proc/42/environ")),
      },
    });
    await sleep(100);
    expect(unhandled, "a rejected sweep must be carried to the transcript, never escape as an unhandled rejection").toEqual([]);
    expect(result.code).toBeNull();
    expect(result.transcript).toContain("metadata unavailable: /proc/42/environ");
  } finally {
    process.off("unhandledRejection", record);
  }
});

test("spawnNicedTranscript: a child that finishes inside its deadline is untouched (#1508 planted control)", async () => {
  // The other direction — the deadline must not truncate honest work, or every stage becomes a false red.
  const result = await spawnNicedTranscript(process.execPath, ["-e", "process.stdout.write('DONE'); process.exit(7);"], {
    cwd: process.cwd(),
    env: CAPTURE_ENV,
    timeoutMs: scaledBudget(30_000),
  });
  expect(result.code, "the child's real exit code must survive").toBe(7);
  expect(result.transcript).toContain("DONE");
  expect(result.transcript, "an untimed-out run must not carry the timeout marker").not.toContain("TIMED OUT");
});

test("spawnNiced: the timeout kills the process GROUP, so no descendant outlives `timedOut` (#1508)", async () => {
  const home = mkdtempSync(path.join(tmpdir(), "orb-proc-niced-"));
  const pidFile = path.join(home, "pids.json");
  let pids: ChildPids | null = null;
  try {
    const result = await spawnNiced(process.execPath, ["-e", hangWithDescendant(pidFile)], { cwd: home, timeoutMs: DEADLINE_MS });
    pids = await readPids(pidFile);
    expect(result.timedOut).toBe(true);
    expect(await waitGone(pids.parent), "the timed-out child must be gone").toBe(true);
    // THE DEFECT, exactly: `child.kill("SIGKILL")` on a non-detached spawn left this one running while the
    // caller was already told `timedOut: true`.
    expect(await waitGone(pids.kid), "the descendant must die with it — the timeout is a GROUP kill").toBe(true);
  } finally {
    killTree(pids);
    rmSync(home, { recursive: true, force: true });
  }
});

test("spawnNiced: a child that beats its timeout keeps its own exit code (#1508 planted control)", async () => {
  const result = await spawnNiced(process.execPath, ["-e", "process.stdout.write('ok'); process.exit(3);"], { timeoutMs: scaledBudget(30_000) });
  expect(result.timedOut).toBe(false);
  expect(result.code).toBe(3);
  expect(result.stdout).toBe("ok");
});

// ── THE SYNC DOORS' CAPTURE CONTRACT ──────────────────────────────────────────────────
//
// WHAT NODE ALREADY DOES, MEASURED BEFORE ANYTHING WAS WRITTEN HERE — because the row that sent this work
// asserted the opposite and a pin built on its letter would have been a fence wearing a defect proof's
// clothes. Three shapes, `withCapturedStderr` live vs. deleted, counting how many times the child's own
// stderr text appears in the THROWN MESSAGE:
//
//   shape helper deleted unconditional append TODAY
//   execNicedSync,       plain exit 2            1                   2                   1
//   execNicedSyncBuffer, plain exit 2            1                   2                   1
//   execNicedSync,       ENOBUFS kill            0                   1                   1
//
// So on an ordinary non-zero exit node's own `checkExecSyncError` already builds
// `Command failed: <argv>\n<stderr>` — for a Buffer stderr too — and the UNCONDITIONAL append duplicated
// it. On an **ENOBUFS kill** node throws a different error whose message carries no stderr at all, and the
// helper is the only reason the diagnosis is in the text. That kill is exactly the incident
// shape (the ceiling that made the whole-repo lint tier unobtainable), so the helper is right to exist and
// its GENERAL application was the redundancy. **The third column is the fix (2026-09-13):** the
// helper appends only where node has not, so every shape now carries the reason exactly once. Both halves
// are pinned below, each labelled for what it is.
//
// WHY THE MESSAGE AND NOT `err.stderr`: node populates the PROPERTY in every shape (`execFileSync`'s
// default stdio is `['pipe','pipe','pipe']`; only an explicit `stdio: "inherit"` nulls it). What an
// assertion, a log line and a thrown-error report all print is the MESSAGE — so a diagnosis that lives only
// on a property nobody reads has been discarded in every way that matters.
//
// WHY THESE LIVE HERE AND NOT IN `proc.test.ts`: that file mocks `node:child_process` wholesale, so
// `execFileSync` there is a `vi.fn()` and no capture behaviour is observable through it.

/** THE MARKERS ARE SPLIT ACROSS A CONCATENATION, and that is load-bearing rather than decoration.
 *
 *  Node's failure message is `Command failed: <the whole argv>` — and for a `node -e` child the argv IS the
 *  source text, so a marker spelled contiguously inside it appears in the message NO MATTER WHAT the door
 *  does with the streams. The first draft of these arms did exactly that and passed against a deliberately
 *  neutered helper: they were matching the argv echo, not the capture. Assembling the marker only at
 *  RUNTIME (`"orb-probe-" + "diagnosis-2197"`) keeps it out of the command line, so a match is the capture
 *  and nothing else. The negative control below is what caught this. */
const DIAGNOSIS = "orb-probe-diagnosis-2197";
const ON_STDOUT = "orb-probe-stdout-2197";
const SPLIT_DIAGNOSIS = '"orb-probe-" + "diagnosis-2197"';
const SPLIT_ON_STDOUT = '"orb-probe-" + "stdout-2197"';
/** A child that writes to BOTH streams and exits non-zero. */
const FAILING_CHILD = `process.stdout.write(${SPLIT_ON_STDOUT}); process.stderr.write(${SPLIT_DIAGNOSIS}); process.exit(2);`;
/** The same exit with NOTHING on stderr — the negative control for the append. */
const SILENT_FAILING_CHILD = `process.stdout.write(${SPLIT_ON_STDOUT}); process.exit(2);`;

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("the failing child did not throw — these doors THROW on a non-zero status by contract");
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

// A payload comfortably past a planted tiny ceiling and comfortably under node's own ~1MiB default, so the
// arms differ ONLY by the ceiling the caller named.
const TINY_CEILING = 1024;
const PAYLOAD_BYTES = 64 * 1024;
const LOUD_FAILING_CHILD = `process.stderr.write(${SPLIT_DIAGNOSIS}); process.stdout.write("x".repeat(${PAYLOAD_BYTES}));`;
const LOUD_CHILD = `process.stdout.write("x".repeat(${PAYLOAD_BYTES}));`;

test("#2211 THE DEFECT PROOF — on an ENOBUFS kill the diagnosis reaches the MESSAGE, which node alone never does", () => {
  // THE ONE SHAPE `withCapturedStderr` IS LOAD-BEARING ON, and it is the shape the incident had: the child
  // is TERMINATED at the ceiling, node throws `ENOBUFS` rather than a completed non-zero exit, and its
  // message carries the argv and nothing else. Deleting the append takes this arm from 1 to 0 — measured.
  let thrown: unknown;
  try {
    execNicedSync(process.execPath, ["-e", LOUD_FAILING_CHILD], { maxBuffer: TINY_CEILING });
  } catch (error) {
    thrown = error;
  }

  expect(errnoCode(thrown), "the tiny ceiling must KILL rather than truncate").toBe("ENOBUFS");
  expect(thrown instanceof Error ? occurrences(thrown.message, DIAGNOSIS) : null).toBe(1);
});

test("#2211 — the caller's maxBuffer is FORWARDED: without it the ceiling is node's, not the caller's", () => {
  // `execFileSync` does not truncate at `maxBuffer`, it TERMINATES the child — so a door that silently
  // drops the caller's ceiling turns a large-payload verdict into a kill, and one that drops it the other
  // way lets a payload the caller fenced sail through. Under a dropped forwarding this call succeeds.
  let thrown: unknown;
  try {
    execNicedSync(process.execPath, ["-e", LOUD_CHILD], { maxBuffer: TINY_CEILING });
  } catch (error) {
    thrown = error;
  }

  expect(thrown, "a 64KiB payload under a 1KiB ceiling must not come back as a value").toBeInstanceOf(Error);
  expect(errnoCode(thrown)).toBe("ENOBUFS");
});

test("#2211 NEGATIVE CONTROL — the SAME payload under a generous ceiling comes back WHOLE", () => {
  // The arm above would pass against a door that always threw. This proves the ceiling is the variable and
  // that raising it delivers the bytes rather than truncating them.
  const out = execNicedSync(process.execPath, ["-e", LOUD_CHILD], { maxBuffer: PAYLOAD_BYTES * 2 });

  expect(out).toHaveLength(PAYLOAD_BYTES);
});

test("#2197 FENCE (not a defect proof) — a plain non-zero exit carries its stderr in the message, string door", () => {
  // HONEST LABEL: this passes with `withCapturedStderr` DELETED, because node builds the text itself. It is
  // a fence on the PROPERTY — "the reason is in the message" — not evidence for the helper, and the table
  // in the section header is why it says so out loud rather than reading as a repair's receipt.
  const message = messageOf(() => execNicedSync(process.execPath, ["-e", FAILING_CHILD]));

  expect(message).toContain(DIAGNOSIS);
  expect(message).toContain("Command failed");
  // WAS `>= 1`, NOW EXACTLY 1. The loose bound was chosen deliberately while the helper appended
  // unconditionally and therefore DOUBLED this — pinning the 2 would have made the de-duplication read as
  // a regression. The de-duplication has landed (`withCapturedStderr` appends only where node has not), so
  // the honest bound is the one the property always wanted: the reason appears ONCE.
  expect(occurrences(message, DIAGNOSIS), "node built this text itself; the helper must not append a second copy").toBe(1);
});

test("#2197 FENCE — the BUFFER door carries the same property; a Buffer stderr is not the quiet one", () => {
  // Same honest label. Worth a fence anyway: the twin exists for callers that need raw bytes, and node's
  // own append works on a Buffer stderr too — which is itself a fact nothing else on the tree records.
  const message = messageOf(() => execNicedSyncBuffer(process.execPath, ["-e", FAILING_CHILD]));

  expect(message).toContain(DIAGNOSIS);
});

test("#2197 NEGATIVE CONTROL — a child that fails SILENTLY gets no appended noise", () => {
  // Without this the arms above would pass against an implementation that appended something
  // unconditionally — a placeholder, a bare newline, the stdout. The append is the child's OWN words or
  // nothing. It is also the arm that caught the first draft matching the argv echo.
  const message = messageOf(() => execNicedSync(process.execPath, ["-e", SILENT_FAILING_CHILD]));

  expect(message).toContain("Command failed");
  expect(message).not.toContain(DIAGNOSIS);
  // stdout is NOT the diagnosis channel: a door that swept it in would make every gate verdict's report
  // body part of its own error text. (The marker is absent from the argv by construction — see above.)
  expect(message).not.toContain(ON_STDOUT);
});

// ── ONE DIAGNOSIS, ONE COPY — and the helper still repairs the shape node cannot ────────────────
//
// TWO APPENDERS ON ONE MESSAGE. Node's `checkExecSyncError` composes `Command failed: <argv>\n<stderr>`
// for every COMPLETED non-zero exit; `withCapturedStderr` appended the same text again, so every
// `execNicedSync` failure in the repo printed its reason twice. Cosmetic, and filed anyway, because a
// duplicated diagnosis is how a reader learns to skim the one place the diagnosis lives.
//
// THE FIX IS NARROW BY CONSTRUCTION — append only when the message does not already carry the text — and
// the arms below are its two directions. The de-duplication must NOT cost the ENOBUFS repair, which is the
// only shape the helper was ever load-bearing on, so that arm is re-asserted here against the SAME
// predicate rather than left to the section above.

test("#2272 — the ordinary non-zero exit carries its stderr EXACTLY ONCE, through BOTH sync doors", () => {
  // The string door and the RAW BYTES door are separate `execFileSync` calls with separate stdio shapes,
  // and node's own append works on a Buffer stderr too — so the duplication existed on both and the
  // de-duplication has to be proved on both. One arm here would leave the twin free to drift back.
  expect(
    occurrences(
      messageOf(() => execNicedSync(process.execPath, ["-e", FAILING_CHILD])),
      DIAGNOSIS,
    ),
  ).toBe(1);
  expect(
    occurrences(
      messageOf(() => execNicedSyncBuffer(process.execPath, ["-e", FAILING_CHILD])),
      DIAGNOSIS,
    ),
  ).toBe(1);
});

test("#2272 CONTROL — the de-duplication does NOT cost the ENOBUFS repair: still exactly one, where node gives zero", () => {
  // THE DIRECTION THAT MAKES THE ARM ABOVE MEAN SOMETHING. A "fix" that simply deleted the append would
  // also satisfy `toBe(1)` on a completed exit — and would take this shape from 1 back to 0, silently
  // restoring the incident in which the ceiling kill's diagnosis was unreadable. The child is
  // TERMINATED at a 1KiB ceiling, node throws an ENOBUFS error whose message carries the argv and nothing
  // else, and the helper is the entire reason the reason is in the text.
  let thrown: unknown;
  try {
    execNicedSync(process.execPath, ["-e", LOUD_FAILING_CHILD], { maxBuffer: TINY_CEILING });
  } catch (error) {
    thrown = error;
  }

  expect(errnoCode(thrown), "the tiny ceiling must KILL rather than truncate").toBe("ENOBUFS");
  expect(thrown instanceof Error ? occurrences(thrown.message, DIAGNOSIS) : null, "node appended nothing here — the helper is the whole repair").toBe(1);
});

// A child process outlives its parent by default, and no exit handler runs on a fatal abort or an unhandled signal: a
// guarded child dies with its parent however the parent ends, and an unguarded one, the control, lives on. The child
// never reads its input, as a compiler busy on a long request does not.
const PROC_SOURCE = path.resolve(import.meta.dirname, "../../../../tooling/src/floor/process/proc.ts");
const PARENT_ENDS = ["abort", "term"] as const;
const GUARD_WAIT_MS = 10_000;
const GUARD_POLL_MS = 100;

function orphanParent(end: (typeof PARENT_ENDS)[number], guarded: boolean): string {
  return [
    `const { killWithParent } = await import(${JSON.stringify(PROC_SOURCE)});`,
    'const { spawn } = await import("node:child_process");',
    'const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });',
    guarded ? "killWithParent(child);" : "",
    'process.stdout.write(String(child.pid) + "\\n");',
    end === "abort" ? "process.abort();" : "setInterval(() => {}, 1000);",
  ].join("\n");
}

// The orphan's pid once its parent has ended one way, and the signal the parent ended by.
async function orphanOf(end: (typeof PARENT_ENDS)[number], guarded: boolean): Promise<{ readonly pid: number; readonly ended: NodeJS.Signals | null }> {
  const script = orphanParent(end, guarded);
  if (end === "abort") {
    const ran = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
    return { pid: Number(ran.stdout.trim()), ended: ran.signal };
  }
  const parent = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  const pid = await new Promise<number>((done) => parent.stdout.once("data", (chunk: Buffer) => done(Number(chunk.toString().trim()))));
  const exited = new Promise<NodeJS.Signals | null>((done) => parent.on("exit", (_code, signal) => done(signal)));
  parent.kill("SIGTERM");
  return { pid, ended: await exited };
}

const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const ENDED_BY = { abort: "SIGABRT", term: "SIGTERM" } as const satisfies Record<(typeof PARENT_ENDS)[number], NodeJS.Signals>;

test.for(PARENT_ENDS)(
  "a guarded child dies when its parent ends by %s (a fatal abort or a SIGTERM), and an unguarded one outlives it",
  { timeout: 60_000 },
  async (end) => {
    const guarded = await orphanOf(end, true);
    const unguarded = await orphanOf(end, false);
    try {
      expect([guarded.ended, unguarded.ended]).toEqual([ENDED_BY[end], ENDED_BY[end]]);
      for (let waited = 0; waited < GUARD_WAIT_MS && running(guarded.pid); waited += GUARD_POLL_MS) {
        await sleep(GUARD_POLL_MS);
      }
      expect(running(guarded.pid), "the guard killed the orphan").toBe(false);
      expect(running(unguarded.pid), "the control: an unguarded orphan lives on").toBe(true);
    } finally {
      for (const pid of [guarded.pid, unguarded.pid].filter(running)) {
        process.kill(pid, "SIGKILL");
      }
    }
  },
);
