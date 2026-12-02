// The compile behind `check`, `build`, `run` and the install check: /work against the SDK in a checker child process,
// bounded by its own heap and deadline. A failed compile answers the compiler's diagnostics as they are; the verdict's
// output paths are checked in `check-verdict.ts`.
import { checkVerdictSchema } from "./check-protocol.ts";
import type { CompileOutcome } from "./check-verdict.ts";
import { outcomeOf, stopped } from "./check-verdict.ts";
import type { WorkspaceFiles } from "./contract/index.ts";
import type { HostResult } from "./host-result.ts";
import { CHECK_DEADLINE_MS, CHECK_HEAP_MB } from "./limits.ts";
import type { FileEntry } from "./protocol.ts";
import type { Sandbox } from "./sandbox.ts";
import type { SandboxKind } from "./sandbox-grants.ts";
import { SandboxGrantError } from "./sandbox-grants.ts";

/**
 * Compile `work` against `sdk` in a fresh checker child.
 * @param signal - ends the checker when whoever asked for the compile stops waiting
 * @param start - starts the child; production passes {@link startSandbox}, so a test can script the launch and the
 *   frames a real child cannot be made to send
 */
export async function compileWork(
  work: readonly FileEntry[],
  sdk: WorkspaceFiles,
  signal: AbortSignal,
  start: (kind: SandboxKind) => Sandbox,
): Promise<CompileOutcome> {
  let sandbox: Sandbox;
  try {
    sandbox = start("check");
  } catch (error) {
    if (error instanceof SandboxGrantError) {
      return stopped(`refused: ${error.message}`);
    }
    throw error;
  }
  let outcome: CompileOutcome | undefined;
  const stop = (result: CompileOutcome): void => {
    outcome ??= result;
    sandbox.kill();
  };
  const deadline = setTimeout(() => stop(stopped(`stopped at its ${String(CHECK_DEADLINE_MS)} ms deadline`)), CHECK_DEADLINE_MS);
  const onAbort = (): void => stop(stopped("stopped with its run"));
  signal.addEventListener("abort", onAbort, { once: true });
  sandbox.listen(
    (value) => {
      const verdict = checkVerdictSchema.safeParse(value);
      if (!verdict.success || outcome !== undefined) {
        stop(stopped("the checker sent a malformed verdict"));
        return;
      }
      outcome = outcomeOf(verdict.data);
    },
    (reason) => stop(stopped(`the checker broke the message framing: ${reason}`)),
  );
  if (signal.aborted) {
    onAbort();
  }
  // The deadline and the abort are armed, so a checker that never reads this frame ends there.
  await sandbox.send({ work, sdk: [...sdk] });
  await sandbox.closed;
  clearTimeout(deadline);
  signal.removeEventListener("abort", onAbort);
  return (
    outcome ?? (sandbox.ranOutOfHeap() ? stopped(`stopped at its ${String(CHECK_HEAP_MB)} MiB heap limit`) : stopped("the checker stopped before it answered"))
  );
}

/** The `check` command's answer for one compile. */
export function checkAnswer(outcome: CompileOutcome): HostResult {
  return outcome.kind === "failed" ? outcome.answer : { stdout: `check: passed (${outcome.runtimes.join(", ")})\n`, stderr: "", exitCode: 0 };
}
