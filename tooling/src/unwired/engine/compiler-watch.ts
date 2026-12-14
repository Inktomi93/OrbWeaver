// A watch over the compiler processes a run starts (./native.ts COMPILER_CHANNEL): each with the step it started in, so
// a run that fails can name how a compiler ended on its own, never closed by its world, and the step the failure came
// on. A compiler's death is otherwise only a dead pipe.
import type { ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import type { CompilerStart } from "./native.ts";
import { COMPILER_CHANNEL, COMPILER_ENDING_CHANNEL, compilerEndingOf, compilerStartOf } from "./native.ts";

// How long a failed run waits for a compiler it did not close to report its exit: a dead compiler's pipe fails at once,
// and Node delivers the exit on the next turns of its loop.
const EXIT_WAIT_MS = 2000;

// A compiler the watch saw start, and the step it started in.
interface StartedCompiler {
  readonly start: CompilerStart;
  readonly step: string;
}

// How a compiler process ended, or null while it runs. The compiler traps no signal, so an out-of-memory guard's
// SIGTERM (earlyoom's) ends it by that signal.
const endOf = (child: ChildProcess): string | null => {
  if (child.signalCode !== null) {
    return `ended by signal ${child.signalCode}`;
  }
  return child.exitCode === null ? null : `exited with code ${String(child.exitCode)}`;
};

// The API's close ends the compiler's input and then sends it SIGTERM, so a compiler its world closed is gone by
// whichever lands first: exit code 0 at the end of its input, or the signal.
const endedByClose = (child: ChildProcess): boolean => child.exitCode === 0 || child.signalCode === "SIGTERM";

export class CompilerWatch implements Disposable {
  readonly #started: StartedCompiler[] = [];
  // The compilers a world closed while they still answered. An outside SIGTERM ends a compiler the same way the close
  // does, and the close's own kill reaches a dead compiler that is not yet reaped, so neither `killed` nor the signal
  // tells the two apart: only whether the compiler answered as its world closed it.
  readonly #closedLive = new WeakSet<ChildProcess>();
  readonly #step: () => string;
  readonly #onCompiler = (message: unknown): void => {
    const start = compilerStartOf(message);
    if (start !== undefined) {
      this.#started.push({ start, step: this.#step() });
      this.#onStart(start);
    }
  };
  readonly #onCompilerEnding = (message: unknown): void => {
    const ending = compilerEndingOf(message);
    if (ending?.answering === true) {
      this.#closedLive.add(ending.process);
    }
    this.#onEnding();
  };
  readonly #onStart: (start: CompilerStart) => void;
  readonly #onEnding: () => void;

  /** Watch every compiler started from now on; `step` names the step running at each start, `onStart` hears each one,
   *  and `onEnding` hears each one just before its world closes it, while it still runs. */
  constructor(step: () => string, onStart: (start: CompilerStart) => void = (): void => undefined, onEnding: () => void = (): void => undefined) {
    this.#step = step;
    this.#onStart = onStart;
    this.#onEnding = onEnding;
    subscribe(COMPILER_CHANNEL, this.#onCompiler);
    subscribe(COMPILER_ENDING_CHANNEL, this.#onCompilerEnding);
  }

  /** Log each compiler that ended on its own before the run failed, with its exit code or signal, when the run failed
   *  and the step it was in. A compiler its world closed while it still answered is no news; one that died first and
   *  was closed after it still ended by its own signal or code. */
  async noteEnds(failedAt: Date, step: string, log: (line: string) => void): Promise<void> {
    const open = this.#started;
    const pending = open.filter(({ start }) => endOf(start.process) === null).map(({ start }) => once(start.process, "exit"));
    if (pending.length > 0) {
      const waited = new AbortController();
      await Promise.race([Promise.all(pending), delay(EXIT_WAIT_MS, undefined, { signal: waited.signal }).catch(() => undefined)]);
      waited.abort();
    }
    for (const { start, step: started } of open) {
      const end = endOf(start.process);
      if (end !== null && !(this.#closedLive.has(start.process) && endedByClose(start.process))) {
        log(
          `the compiler for ${start.config} (pid ${String(start.process.pid)}, started in ${started}) ${end}; the run failed at ${failedAt.toISOString()} in ${step}`,
        );
      }
    }
  }

  /** Wait for every compiler the watch saw start to be reaped, once its world closed it: Node reaps a child only on a
   *  turn of its loop, and a synchronous run gives it none, so each closed compiler stays a defunct child until then. A
   *  compiler still running after {@link EXIT_WAIT_MS} was never closed, and is logged. */
  async reaped(log: (line: string) => void): Promise<void> {
    // a compiler's guard is stopped as its world closes it, and is reaped the same way
    const open = this.#started
      .flatMap(({ start }) => [start.process, ...(start.guard === undefined ? [] : [start.guard])])
      .filter((child) => endOf(child) === null);
    if (open.length > 0) {
      const waited = new AbortController();
      await Promise.race([
        Promise.all(open.map((child) => once(child, "exit"))),
        delay(EXIT_WAIT_MS, undefined, { signal: waited.signal }).catch(() => undefined),
      ]);
      waited.abort();
    }
    for (const { start, step } of this.#started.filter(({ start: { process } }) => endOf(process) === null)) {
      log(`the compiler for ${start.config} (pid ${String(start.process.pid)}, started in ${step}) still runs after its session closed`);
    }
  }

  [Symbol.dispose](): void {
    unsubscribe(COMPILER_CHANNEL, this.#onCompiler);
    unsubscribe(COMPILER_ENDING_CHANNEL, this.#onCompilerEnding);
  }
}
