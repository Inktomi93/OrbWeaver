// Ends a compiler as an outside guard does, and returns only once it is dead. The compiler is a Go binary whose runtime
// acts on a SIGTERM a moment after delivery, and a small planted run can finish its remaining requests in that moment,
// so a kill that returns at once leaves the run's outcome to the scheduler. Waiting for the death makes the run's next
// request the first to meet it, for every signal.
//
// Linux only: the wait reads `/proc/<pid>/stat`, where a dead child Node has not reaped yet reads as a zombie. The sink
// that calls this runs synchronously inside the run, so no event can say the child exited.
import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import process from "node:process";

const POLL_MS = 5;
const POLLS = 2000;
// The process states `/proc/<pid>/stat` reports for a process that no longer runs: zombie, and dead.
const DEAD_STATES: ReadonlySet<string> = new Set(["Z", "X"]);
const SLEEP = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));

function dead(pid: number): boolean {
  const stat = `/proc/${String(pid)}/stat`;
  if (!existsSync(stat)) {
    return true;
  }
  // The command name sits in parentheses and may hold spaces; the state is the first field after it.
  const text = readFileSync(stat, "utf8");
  return DEAD_STATES.has(text.charAt(text.lastIndexOf(") ") + 2));
}

/** Signals the compiler by pid and blocks until the kernel reports it dead. */
export function stopCompiler(compiler: ChildProcess, signal: NodeJS.Signals): void {
  const { pid } = compiler;
  if (pid === undefined) {
    throw new Error("test: a compiler the run started has no pid to signal");
  }
  if (!existsSync(`/proc/${String(process.pid)}/stat`)) {
    throw new Error("test: waiting for a compiler's death reads /proc, which this platform does not have");
  }
  process.kill(pid, signal);
  for (let poll = 0; poll < POLLS; poll += 1) {
    if (dead(pid)) {
      return;
    }
    Atomics.wait(SLEEP, 0, 0, POLL_MS);
  }
  throw new Error(`test: the compiler (pid ${String(pid)}) was still running ${String(POLLS * POLL_MS)} ms after ${signal}`);
}
