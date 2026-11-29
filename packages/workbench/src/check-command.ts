// The `check` command's host half: compile /work against the SDK in a checker child process, bounded by its own heap
// and deadline, and print the compiler's diagnostics as they are.
import { checkVerdictSchema } from "./check-protocol.ts";
import type { WorkspaceFiles } from "./contract/index.ts";
import type { HostResult } from "./host-result.ts";
import { CHECK_DEADLINE_MS, CHECK_HEAP_MB } from "./limits.ts";
import type { FileEntry } from "./protocol.ts";
import type { Sandbox } from "./sandbox.ts";
import { startSandbox } from "./sandbox.ts";
import { SandboxGrantError } from "./sandbox-grants.ts";

const CHECK_FAILED_EXIT = 1;
const CHECK_STOPPED_EXIT = 124;

const stopped = (reason: string): HostResult => ({ stdout: "", stderr: `check: ${reason}\n`, exitCode: CHECK_STOPPED_EXIT });

/** Compile `work` against `sdk`; `signal` ends the checker when the run that asked for it ends. */
export async function runCheckCommand(work: readonly FileEntry[], sdk: WorkspaceFiles, signal: AbortSignal): Promise<HostResult> {
  let sandbox: Sandbox;
  try {
    sandbox = startSandbox("check");
  } catch (error) {
    if (error instanceof SandboxGrantError) {
      return stopped(`refused: ${error.message}`);
    }
    throw error;
  }
  let answer: HostResult | undefined;
  const stop = (result: HostResult): void => {
    answer ??= result;
    sandbox.kill();
  };
  const deadline = setTimeout(() => stop(stopped(`stopped at its ${String(CHECK_DEADLINE_MS)} ms deadline`)), CHECK_DEADLINE_MS);
  const onAbort = (): void => stop(stopped("stopped with its run"));
  signal.addEventListener("abort", onAbort, { once: true });
  sandbox.listen(
    (value) => {
      const verdict = checkVerdictSchema.safeParse(value);
      if (!verdict.success || answer !== undefined) {
        stop(stopped("the checker sent a malformed verdict"));
        return;
      }
      const { diagnostics, artifacts } = verdict.data;
      answer =
        diagnostics.length === 0
          ? { stdout: `check: passed (${artifacts.join(", ")})\n`, stderr: "", exitCode: 0 }
          : { stdout: "", stderr: `${diagnostics.join("\n")}\n`, exitCode: CHECK_FAILED_EXIT };
    },
    (reason) => stop(stopped(`the checker broke the message framing: ${reason}`)),
  );
  sandbox.send({ work, sdk: [...sdk] });
  await sandbox.closed;
  clearTimeout(deadline);
  signal.removeEventListener("abort", onAbort);
  return (
    answer ?? (sandbox.ranOutOfHeap() ? stopped(`stopped at its ${String(CHECK_HEAP_MB)} MiB heap limit`) : stopped("the checker stopped before it answered"))
  );
}
