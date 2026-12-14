// CompilerWatch tells a compiler its world closed from one that died first. An outside SIGTERM (an out-of-memory guard's)
// ends a compiler by the same signal the API's own close sends, and the close's kill reaches a dead compiler that is not
// yet reaped, so the watch reads the world's close mark: whether the compiler still answered as its world closed it.
// A plain Node child stands in for the compiler, so the test owns every step's order: the start the world publishes, the
// signal, the close (its ending announcement, then the API's kill), and the run's failure report.
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { once } from "node:events";
import process from "node:process";
import { expect, test } from "@orb/testkit/tooling";
import { CompilerWatch } from "../../../tooling/src/unwired/engine/compiler-watch.ts";
import type { CompilerEnding, CompilerStart } from "../../../tooling/src/unwired/engine/native.ts";
import { COMPILER_CHANNEL, COMPILER_ENDING_CHANNEL } from "../../../tooling/src/unwired/engine/native.ts";

const CONFIG = "packages/a/tsconfig.json";
const STEP = "work";
const FAILED_AT = new Date("2026-01-01T00:00:00.000Z");
// Runs until it is signalled, and does nothing that could race the test.
const IDLE = "setInterval(() => {}, 60_000);";

// A compiler's process, its start published as a world publishes it.
function startedCompiler(): ChildProcess {
  const child = spawn(process.execPath, ["-e", IDLE], { stdio: "ignore" });
  channel(COMPILER_CHANNEL).publish({ process: child, config: CONFIG } satisfies CompilerStart);
  return child;
}

// The API's close, in its order: the ending announcement with what its liveness request found, then the kill.
function closeAsTheWorldDoes(child: ChildProcess, answering: boolean): void {
  channel(COMPILER_ENDING_CHANNEL).publish({ process: child, config: CONFIG, answering } satisfies CompilerEnding);
  child.kill();
}

async function reportedEnds(child: ChildProcess, watch: CompilerWatch): Promise<readonly string[]> {
  await once(child, "exit");
  const lines: string[] = [];
  await watch.noteEnds(FAILED_AT, STEP, (line) => lines.push(line));
  return lines;
}

// The run's `using` closes the dead compiler in the same synchronous unwind the signal landed in, before Node reaps it,
// so the close's kill still reaches it and both ends read SIGTERM.
test("a compiler an outside SIGTERM ends before its world closes it is named with the signal", { timeout: 30_000 }, async () => {
  using watch = new CompilerWatch(() => STEP);
  const child = startedCompiler();
  try {
    if (child.pid === undefined) {
      throw new Error("test: the stand-in compiler did not start");
    }
    process.kill(child.pid, "SIGTERM");
    closeAsTheWorldDoes(child, false);
    expect(await reportedEnds(child, watch)).toEqual([
      `the compiler for ${CONFIG} (pid ${String(child.pid)}, started in ${STEP}) ended by signal SIGTERM; the run failed at ${FAILED_AT.toISOString()} in ${STEP}`,
    ]);
  } finally {
    child.kill("SIGKILL");
  }
});

test("a compiler its world closes while it still answers is no news", { timeout: 30_000 }, async () => {
  using watch = new CompilerWatch(() => STEP);
  const child = startedCompiler();
  try {
    closeAsTheWorldDoes(child, true);
    expect(await reportedEnds(child, watch)).toEqual([]);
    expect(child.signalCode).toBe("SIGTERM");
  } finally {
    child.kill("SIGKILL");
  }
});
