// The compile behind `check`, `build`, `run` and the install check: /work against the SDK in a checker child process,
// bounded by its own heap and deadline. A failed compile answers the compiler's diagnostics as they are.
//
// SECURITY: the verdict comes from a child that compiled model-written text, so every output path it names must be a
// workspace path under the build output directory; any other path refuses the whole compile as malformed.
import type { CheckVerdict } from "./check-protocol.ts";
import { checkVerdictSchema } from "./check-protocol.ts";
import { BUILD_OUTPUT_DIRECTORY } from "./commands.ts";
import type { WorkspaceFiles } from "./contract/index.ts";
import type { HostResult } from "./host-result.ts";
import { CHECK_DEADLINE_MS, CHECK_HEAP_MB } from "./limits.ts";
import { workspacePath } from "./paths.ts";
import type { FileEntry } from "./protocol.ts";
import type { Sandbox } from "./sandbox.ts";
import { startSandbox } from "./sandbox.ts";
import { SandboxGrantError } from "./sandbox-grants.ts";

const CHECK_FAILED_EXIT = 1;
const CHECK_STOPPED_EXIT = 124;

/** One compile of /work: its build output by workspace path and the outputs it makes stale, or the answer that says why
 *  there is none. */
export type CompileOutcome =
  | {
      readonly kind: "compiled";
      readonly outputs: WorkspaceFiles;
      readonly obsolete: readonly string[];
      readonly runtimes: readonly string[];
    }
  | { readonly kind: "failed"; readonly answer: HostResult };

const stopped = (reason: string): CompileOutcome => ({
  kind: "failed",
  answer: { stdout: "", stderr: `check: ${reason}\n`, exitCode: CHECK_STOPPED_EXIT },
});

function underOutput(path: string): boolean {
  return workspacePath(path) === path && path.startsWith(`${BUILD_OUTPUT_DIRECTORY}/`);
}

function outcomeOf(verdict: CheckVerdict): CompileOutcome {
  const { diagnostics, artifacts, obsolete } = verdict;
  if (diagnostics.length > 0) {
    return { kind: "failed", answer: { stdout: "", stderr: `${diagnostics.join("\n")}\n`, exitCode: CHECK_FAILED_EXIT } };
  }
  if (![...artifacts.map(({ path }) => path), ...obsolete].every(underOutput)) {
    return stopped("the checker named an output outside the build directory");
  }
  return {
    kind: "compiled",
    outputs: new Map(artifacts.map(({ path, bytes }) => [path, bytes])),
    obsolete,
    runtimes: artifacts.map(({ runtime }) => runtime),
  };
}

/**
 * Compile `work` against `sdk` in a fresh checker child.
 * @param signal - ends the checker when whoever asked for the compile stops waiting
 */
export async function compileWork(work: readonly FileEntry[], sdk: WorkspaceFiles, signal: AbortSignal): Promise<CompileOutcome> {
  let sandbox: Sandbox;
  try {
    sandbox = startSandbox("check");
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
