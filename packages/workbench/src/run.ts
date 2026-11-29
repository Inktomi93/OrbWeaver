// One workbench run: a fresh bash Worker over a seeded /work, its host commands, and the files it changed.
//
// SECURITY: the host trusts nothing the Worker sends. Each message is parsed, each returned path passes the one
// workspace path check, and the returned bytes stay under the /work cap. Each host command re-checks the agent
// principal's grant for its action before it does anything, and a refusal runs nothing. The deadline terminates the
// Worker, which ends anything still running in it; a run stopped that way returns no files, so nothing it half-wrote
// can be committed.
import { Worker } from "node:worker_threads";
import { agentRefusalLabel } from "@orb/contracts/identity";
import { runCheckCommand } from "./check-command.ts";
import { HOST_COMMAND_ACTION } from "./commands.ts";
import type { WorkbenchRunInput, WorkbenchRunResult, WorkbenchStop, WorkspaceFiles } from "./contract/index.ts";
import type { HostResult } from "./host-result.ts";
import { HOST_REFUSED_EXIT } from "./host-result.ts";
import { runJsCommand } from "./js-command.ts";
import { WORK_BYTES_MAX, WORK_FILES_MAX, WORKBENCH_DEADLINE_MS, WORKBENCH_HEAP_MB } from "./limits.ts";
import { workspacePath } from "./paths.ts";
import type { BashWorkerSeed, FileEntry, HostCommandReply, HostCommandRequest } from "./protocol.ts";
import { workerMessageSchema } from "./protocol.ts";

// just-bash's own wall limit sits this far past the host's, so the host's terminate is the one deadline a run meets.
const INTERPRETER_TIME_SLACK_MS = 60_000;

/** Why the host refused a run before it started a Worker. */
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

/** The Worker's changes, or `undefined` when one breaks the workspace rules; only a forged message can. */
function checkedChanges(written: readonly FileEntry[], removed: readonly string[]): WorkspaceFiles | undefined {
  if (totalBytes(written) > WORK_BYTES_MAX || [...written.map(([path]) => path), ...removed].some((path) => workspacePath(path) !== path)) {
    return undefined;
  }
  return new Map(written);
}

/**
 * Run `input.script` over `input.work` in a fresh bash Worker.
 * @throws {@link WorkbenchInputError} before any Worker starts, when the seed breaks the workspace rules
 */
export async function runWorkbench(input: WorkbenchRunInput): Promise<WorkbenchRunResult> {
  const work = checkedEntries(input.work, "/work");
  if (totalBytes(work) > WORK_BYTES_MAX) {
    throw new WorkbenchInputError(`/work holds more than its ${String(WORK_BYTES_MAX)} byte limit`);
  }
  const deadlineMs = input.deadlineMs ?? WORKBENCH_DEADLINE_MS;
  const seed: BashWorkerSeed = {
    work,
    mounts: {
      sdk: checkedEntries(input.mounts.sdk, "/sdk"),
      skills: checkedEntries(input.mounts.skills, "/skills"),
      examples: checkedEntries(input.mounts.examples, "/examples"),
    },
    script: input.script,
    interpreterTimeMs: deadlineMs + INTERPRETER_TIME_SLACK_MS,
  };
  const ended = new AbortController();
  const { promise, resolve } = Promise.withResolvers<WorkbenchRunResult>();
  let settled: WorkbenchRunResult | undefined;
  const settle = (result: WorkbenchRunResult): void => {
    settled ??= result;
  };
  const hostCommand = async (request: HostCommandRequest): Promise<HostResult> => {
    const action = HOST_COMMAND_ACTION[request.command];
    const verdict = await input.grants(input.principal, action);
    if (!verdict.allowed) {
      return { stdout: "", stderr: `${request.command}: refused: ${agentRefusalLabel(verdict.refusal, action)}\n`, exitCode: HOST_REFUSED_EXIT };
    }
    if (request.command === "js") {
      return request.source === undefined ? malformed(request.command) : await runJsCommand(input.runGuestScript, request.source);
    }
    const files = request.files === undefined ? undefined : checkedChanges(request.files, []);
    return files === undefined ? malformed(request.command) : await runCheckCommand([...files], input.mounts.sdk, ended.signal);
  };

  // A grant check or a command that throws refuses the command, as a missing grant does.
  const answer = async (request: HostCommandRequest): Promise<void> => {
    let result: HostResult;
    try {
      result = await hostCommand(request);
    } catch {
      result = { stdout: "", stderr: `${request.command}: refused: the command failed on the host\n`, exitCode: HOST_REFUSED_EXIT };
    }
    if (settled === undefined) {
      worker.postMessage({ kind: "host-result", id: request.id, ...result } satisfies HostCommandReply);
    }
  };

  const worker = new Worker(new URL("./bash-worker.ts", import.meta.url), {
    workerData: seed,
    env: {},
    name: "orb-workbench-bash",
    resourceLimits: { maxOldGenerationSizeMb: WORKBENCH_HEAP_MB },
  });
  const stop = (limit: WorkbenchStop, detail: string): void => {
    settle({ kind: "stopped", limit, detail });
    // Node's terminate settles once the thread is gone; the exit handler below resolves the run either way.
    worker.terminate().catch(() => undefined);
  };
  const deadline = setTimeout(() => stop("deadline", `the run passed its ${String(deadlineMs)} ms deadline`), deadlineMs);
  worker.on("message", (value: unknown) => {
    const message = workerMessageSchema.safeParse(value);
    if (!message.success) {
      stop("crashed", "the bash Worker sent a malformed message");
      return;
    }
    if (message.data.kind === "host-command") {
      const request = message.data;
      answer(request).catch(() => stop("crashed", "the host could not answer the bash Worker"));
      return;
    }
    const { stdout, stderr, exitCode, written, removed } = message.data;
    const changes = checkedChanges(written, removed);
    if (changes === undefined) {
      stop("crashed", "the bash Worker returned files outside the workspace rules");
      return;
    }
    settle({ kind: "finished", stdout, stderr, exitCode, changes: { written: changes, removed } });
  });
  worker.on("error", (error: Error & { readonly code?: string }) => {
    settle(
      error.code === "ERR_WORKER_OUT_OF_MEMORY"
        ? { kind: "stopped", limit: "heap", detail: `the run passed its ${String(WORKBENCH_HEAP_MB)} MiB heap limit` }
        : { kind: "stopped", limit: "crashed", detail: "the bash Worker failed" },
    );
  });
  worker.once("exit", () => {
    clearTimeout(deadline);
    ended.abort();
    resolve(settled ?? { kind: "stopped", limit: "crashed", detail: "the bash Worker exited before it finished" });
  });
  return await promise;
}

function malformed(command: string): HostResult {
  return { stdout: "", stderr: `${command}: refused: malformed request\n`, exitCode: HOST_REFUSED_EXIT };
}
