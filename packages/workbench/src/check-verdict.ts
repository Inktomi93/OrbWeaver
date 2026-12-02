// The checker child's verdict as the compile's outcome: its diagnostics refuse the compile as the compiler wrote them,
// and its build output lands under the build directory. The host reads every field here; the child chose all of them.
//
// SECURITY: the verdict comes from a child that compiled model-written text, so every output path it names must be a
// workspace path under the build output directory, and the output's total bytes must fit the /work cap the child itself
// enforces; any other verdict refuses the whole compile as malformed.
import type { CheckVerdict } from "./check-protocol.ts";
import { BUILD_OUTPUT_DIRECTORY } from "./commands.ts";
import type { WorkspaceFiles } from "./contract/index.ts";
import type { HostResult } from "./host-result.ts";
import { WORK_BYTES_MAX } from "./limits.ts";
import { workspacePath } from "./paths.ts";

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

/** The stopped answer for `reason`: one `check: ` line on stderr and {@link CHECK_STOPPED_EXIT}. */
export const stopped = (reason: string): CompileOutcome => ({
  kind: "failed",
  answer: { stdout: "", stderr: `check: ${reason}\n`, exitCode: CHECK_STOPPED_EXIT },
});

function underOutput(path: string): boolean {
  return workspacePath(path) === path && path.startsWith(`${BUILD_OUTPUT_DIRECTORY}/`);
}

/** Turn the checker's `verdict` into the compile's answer. A path it names that is not under the build directory
 *  refuses the whole compile, so a child that lies about where it wrote cannot reach a later command's file map. */
export function outcomeOf(verdict: CheckVerdict): CompileOutcome {
  const { diagnostics, artifacts, obsolete } = verdict;
  if (diagnostics.length > 0) {
    return { kind: "failed", answer: { stdout: "", stderr: `${diagnostics.join("\n")}\n`, exitCode: CHECK_FAILED_EXIT } };
  }
  if (![...artifacts.map(({ path }) => path), ...obsolete].every(underOutput)) {
    return stopped("the checker named an output outside the build directory");
  }
  // The output lands in /work, whose byte cap the child enforces when it writes it (`bash-child.ts`). Summing here
  // refuses an over-cap verdict at the host, with the workbench's own reason, before the build's files reach the child.
  if (artifacts.reduce((sum, { bytes }) => sum + bytes.byteLength, 0) > WORK_BYTES_MAX) {
    return stopped("the checker named more output than /work holds");
  }
  return {
    kind: "compiled",
    outputs: new Map(artifacts.map(({ path, bytes }) => [path, bytes])),
    obsolete,
    runtimes: artifacts.map(({ runtime }) => runtime),
  };
}
