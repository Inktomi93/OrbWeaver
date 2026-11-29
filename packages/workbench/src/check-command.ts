// The `check` command's host half: compile /work against the SDK in a checker Worker, bounded by its own heap and
// deadline, and print the compiler's diagnostics as they are.
import { Worker } from "node:worker_threads";
import { checkWorkerVerdictSchema } from "./check-protocol.ts";
import type { WorkspaceFiles } from "./contract/index.ts";
import type { HostResult } from "./host-result.ts";
import { CHECK_DEADLINE_MS, CHECK_HEAP_MB } from "./limits.ts";
import type { FileEntry } from "./protocol.ts";

const CHECK_FAILED_EXIT = 1;
const CHECK_STOPPED_EXIT = 124;

/** Compile `work` against `sdk`; `signal` ends the checker when the run that asked for it ends. */
export function runCheckCommand(work: readonly FileEntry[], sdk: WorkspaceFiles, signal: AbortSignal): Promise<HostResult> {
  const { promise, resolve } = Promise.withResolvers<HostResult>();
  let answer: HostResult = { stdout: "", stderr: "check: the checker stopped before it answered\n", exitCode: CHECK_STOPPED_EXIT };
  const worker = new Worker(new URL("./check-worker.ts", import.meta.url), {
    workerData: { work, sdk: [...sdk] },
    env: {},
    name: "orb-workbench-check",
    resourceLimits: { maxOldGenerationSizeMb: CHECK_HEAP_MB },
  });
  const stop = (reason: string): void => {
    answer = { stdout: "", stderr: `check: ${reason}\n`, exitCode: CHECK_STOPPED_EXIT };
    // Node's terminate settles once the thread is gone; the exit handler answers either way.
    worker.terminate().catch(() => undefined);
  };
  const deadline = setTimeout(() => stop(`stopped at its ${String(CHECK_DEADLINE_MS)} ms deadline`), CHECK_DEADLINE_MS);
  const onAbort = (): void => stop("stopped with its run");
  signal.addEventListener("abort", onAbort, { once: true });
  worker.on("message", (value: unknown) => {
    const verdict = checkWorkerVerdictSchema.safeParse(value);
    if (!verdict.success) {
      answer = { stdout: "", stderr: "check: the checker sent a malformed verdict\n", exitCode: CHECK_STOPPED_EXIT };
      return;
    }
    const { diagnostics, artifacts } = verdict.data;
    answer =
      diagnostics.length === 0
        ? { stdout: `check: passed (${artifacts.join(", ")})\n`, stderr: "", exitCode: 0 }
        : { stdout: "", stderr: `${diagnostics.join("\n")}\n`, exitCode: CHECK_FAILED_EXIT };
  });
  worker.on("error", (error: Error & { readonly code?: string }) => {
    answer = {
      stdout: "",
      stderr: error.code === "ERR_WORKER_OUT_OF_MEMORY" ? `check: stopped at its ${String(CHECK_HEAP_MB)} MiB heap limit\n` : "check: the checker failed\n",
      exitCode: CHECK_STOPPED_EXIT,
    };
  });
  worker.once("exit", () => {
    clearTimeout(deadline);
    signal.removeEventListener("abort", onAbort);
    resolve(answer);
  });
  return promise;
}
