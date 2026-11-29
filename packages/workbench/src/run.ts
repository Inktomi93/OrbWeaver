// One workbench run: a fresh bash child process over a seeded /work, its host commands, and the files it changed.
//
// SECURITY: the host trusts nothing the child sends. Each message is parsed, each returned path passes the one
// workspace path check, and the returned bytes stay under the /work cap. Each host command re-checks the agent
// principal's grant for its action before it does anything, and a refusal runs nothing. The deadline kills the child,
// which ends anything still running in it; a run stopped that way returns no files, so nothing it half-wrote can be
// committed.
import { agentRefusalLabel } from "@orb/contracts/identity";
import { runCheckCommand } from "./check-command.ts";
import { HOST_COMMAND_ACTION } from "./commands.ts";
import type { GitAnswer, WorkbenchGit, WorkbenchRunInput, WorkbenchRunResult, WorkbenchStop, WorkspaceFiles } from "./contract/index.ts";
import type { HostResult } from "./host-result.ts";
import { HOST_REFUSED_EXIT } from "./host-result.ts";
import { runJsCommand } from "./js-command.ts";
import { WORK_BYTES_MAX, WORK_FILES_MAX, WORKBENCH_DEADLINE_MS, WORKBENCH_HEAP_MB } from "./limits.ts";
import { workspacePath } from "./paths.ts";
import type { BashSeed, FileEntry, HostCommandReply, HostCommandRequest } from "./protocol.ts";
import { childMessageSchema } from "./protocol.ts";
import type { Sandbox } from "./sandbox.ts";
import { startSandbox } from "./sandbox.ts";
import { SandboxGrantError } from "./sandbox-grants.ts";

// just-bash's own wall limit sits this far past the host's, so the host's kill is the one deadline a run meets.
const INTERPRETER_TIME_SLACK_MS = 60_000;

/** Why the host refused a run before it started a child. */
export class WorkbenchInputError extends Error {
  override readonly name = "WorkbenchInputError";
}

function checkedEntries(files: WorkspaceFiles, where: string): FileEntry[] {
  if (files.size > WORK_FILES_MAX) {
    throw new WorkbenchInputError(`${where} holds ${String(files.size)} files, over the ${String(WORK_FILES_MAX)} file limit`);
  }
  return [...files].map(([raw, bytes]) => {
    const path = workspacePath(raw);
    if (path === undefined || path !== raw) {
      throw new WorkbenchInputError(`${where} holds a path outside the workspace: ${JSON.stringify(raw)}`);
    }
    return [path, bytes] as const;
  });
}

function totalBytes(entries: readonly FileEntry[]): number {
  return entries.reduce((sum, [, bytes]) => sum + bytes.byteLength, 0);
}

/** The child's changes, or `undefined` when one breaks the workspace rules; only a forged message can. */
function checkedChanges(written: readonly FileEntry[], removed: readonly string[]): WorkspaceFiles | undefined {
  if (totalBytes(written) > WORK_BYTES_MAX || [...written.map(([path]) => path), ...removed].some((path) => workspacePath(path) !== path)) {
    return undefined;
  }
  return new Map(written);
}

/**
 * Run `input.script` over `input.work` in a fresh bash child process.
 * @throws {@link WorkbenchInputError} before any child starts, when the seed breaks the workspace rules
 */
export async function runWorkbench(input: WorkbenchRunInput): Promise<WorkbenchRunResult> {
  const work = checkedEntries(input.work, "/work");
  if (totalBytes(work) > WORK_BYTES_MAX) {
    throw new WorkbenchInputError(`/work holds more than its ${String(WORK_BYTES_MAX)} byte limit`);
  }
  const deadlineMs = input.deadlineMs ?? WORKBENCH_DEADLINE_MS;
  const seed: BashSeed = {
    kind: "seed",
    work,
    mounts: {
      sdk: checkedEntries(input.mounts.sdk, "/sdk"),
      skills: checkedEntries(input.mounts.skills, "/skills"),
      examples: checkedEntries(input.mounts.examples, "/examples"),
    },
    script: input.script,
    interpreterTimeMs: deadlineMs + INTERPRETER_TIME_SLACK_MS,
  };
  let sandbox: Sandbox;
  try {
    sandbox = startSandbox("bash");
  } catch (error) {
    if (error instanceof SandboxGrantError) {
      return { kind: "stopped", limit: "unprotected", detail: error.message };
    }
    throw error;
  }
  return await superviseBashChild(sandbox, seed, input, deadlineMs);
}

/** The host half of one run: seed `sandbox`, answer its host commands, and take back its changes or stop it. */
export async function superviseBashChild(
  sandbox: Sandbox,
  seed: BashSeed,
  input: Pick<WorkbenchRunInput, "principal" | "grants" | "runGuestScript" | "git" | "mounts">,
  deadlineMs: number,
): Promise<WorkbenchRunResult> {
  const ended = new AbortController();
  let settled: WorkbenchRunResult | undefined;
  const stop = (limit: WorkbenchStop, detail: string): void => {
    settled ??= { kind: "stopped", limit, detail };
    sandbox.kill();
  };
  const hostCommand = async (request: HostCommandRequest): Promise<HostAnswer> => {
    const action = HOST_COMMAND_ACTION[request.command];
    const verdict = await input.grants(input.principal, action);
    if (!verdict.allowed) {
      return { stdout: "", stderr: `${request.command}: refused: ${agentRefusalLabel(verdict.refusal, action)}\n`, exitCode: HOST_REFUSED_EXIT };
    }
    if (request.command === "js") {
      return request.source === undefined ? malformed(request.command) : await runJsCommand(input.runGuestScript, request.source);
    }
    if (request.command === "git") {
      return await runGitHostCommand(input.git, request);
    }
    const files = request.files === undefined ? undefined : checkedChanges(request.files, []);
    return files === undefined ? malformed(request.command) : await runCheckCommand([...files], input.mounts.sdk, ended.signal);
  };
  // One host command at a time: an honest child waits for each answer, so a second request while one is open can
  // only come from a script that escaped the interpreter, and it would otherwise start one checker per request.
  let open = false;
  // A grant check or a command that throws refuses the command, as a missing grant does.
  const answer = async (request: HostCommandRequest): Promise<void> => {
    let result: HostAnswer;
    try {
      result = await hostCommand(request);
    } catch {
      result = { stdout: "", stderr: `${request.command}: refused: the command failed on the host\n`, exitCode: HOST_REFUSED_EXIT };
    }
    open = false;
    if (settled === undefined) {
      sandbox.send({ kind: "host-result", id: request.id, ...result } satisfies HostCommandReply);
    }
  };

  const deadline = setTimeout(() => stop("deadline", `the run passed its ${String(deadlineMs)} ms deadline`), deadlineMs);
  sandbox.listen(
    (value) => {
      // `finished` is the last frame an honest child sends. Anything after it is refused unrun, and the run's changes
      // are dropped, because only a child a script took over can send it.
      if (settled?.kind === "finished") {
        settled = { kind: "stopped", limit: "crashed", detail: "the bash child sent a message after it finished" };
        sandbox.kill();
        return;
      }
      if (settled !== undefined) {
        return;
      }
      const message = childMessageSchema.safeParse(value);
      if (!message.success) {
        stop("crashed", "the bash child sent a malformed message");
        return;
      }
      if (message.data.kind === "host-command") {
        if (open) {
          stop("crashed", "the bash child sent a host command while another was open");
          return;
        }
        open = true;
        const request = message.data;
        answer(request).catch(() => stop("crashed", "the host could not answer the bash child"));
        return;
      }
      if (message.data.kind === "unprotected") {
        stop("unprotected", message.data.detail);
        return;
      }
      const { stdout, stderr, exitCode, written, removed } = message.data;
      const changes = checkedChanges(written, removed);
      if (changes === undefined) {
        stop("crashed", "the bash child returned files outside the workspace rules");
        return;
      }
      settled ??= { kind: "finished", stdout, stderr, exitCode, changes: { written: changes, removed } };
    },
    (reason) => stop("crashed", `the bash child broke the message framing: ${reason}`),
  );
  sandbox.send(seed);
  await sandbox.closed;
  clearTimeout(deadline);
  ended.abort();
  return (
    settled ??
    (sandbox.ranOutOfHeap()
      ? { kind: "stopped", limit: "heap", detail: `the run passed its ${String(WORKBENCH_HEAP_MB)} MiB heap limit` }
      : { kind: "stopped", limit: "crashed", detail: "the bash child exited before it finished" })
  );
}

// A host command's answer; only a checkout carries files back to the child.
type HostAnswer = HostResult & { readonly files?: readonly FileEntry[] };

/**
 * One host-side `git` subcommand. A commit's staged files meet the same path, count and byte rules as the run's
 * returned files, so a forged commit can store nothing the end of the run would refuse.
 */
async function runGitHostCommand(git: WorkbenchGit, request: HostCommandRequest): Promise<HostAnswer> {
  const [subcommand, ...rest] = request.args;
  const toAnswer = async (pending: Promise<GitAnswer>): Promise<HostAnswer> => {
    const { files, ...printed } = await pending;
    return files === undefined ? printed : { ...printed, files: checkedEntries(files, "the checkout") };
  };
  switch (subcommand ?? "") {
    case "commit": {
      const files = request.files === undefined ? undefined : checkedChanges(request.files, []);
      const message = rest[0];
      return files === undefined || message === undefined || rest.length !== 1 ? malformed(request.command) : await toAnswer(git.commit(files, message));
    }
    case "log":
      return rest.length === 0 ? await toAnswer(git.log()) : malformed(request.command);
    case "branch":
      return rest.length <= 1 ? await toAnswer(git.branch(rest[0])) : malformed(request.command);
    case "checkout": {
      const ref = rest[0];
      return ref === undefined || rest.length !== 1 ? malformed(request.command) : await toAnswer(git.checkout(ref));
    }
    default:
      return malformed(request.command);
  }
}

function malformed(command: string): HostResult {
  return { stdout: "", stderr: `${command}: refused: malformed request\n`, exitCode: HOST_REFUSED_EXIT };
}
