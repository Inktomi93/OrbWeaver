// One workbench run: a fresh bash child process over a seeded /work, its host commands, and the files it changed.
//
// SECURITY: the host trusts nothing the child sends. Each message is parsed, each returned path passes the one
// workspace path check, and the returned bytes stay under the /work cap. Each host command re-checks the agent
// principal's grant for its action before it does anything, and a refusal runs nothing. A finished run keeps its /work
// changes only under the `workspace-write` grant. The deadline kills the child, which ends anything still running in
// it; a run stopped that way returns no files, so nothing it half-wrote can be committed. Every end of a run aborts
// its open host command before the run returns, a `js` guest and a `git commit` included.
//
// The model's copy of a finished run's output is compressed here, once, on the run's final stdout and stderr; a host
// command's answer reaches the script raw, so a pipe such as `check | grep` sees the checker's own text (D366). The
// full output goes to the session's output log first. A log that faults costs the log, never the run: the run reports
// the fault and still hands back what it finished, because the caller's closing commit runs on this result. A run that
// read a /work file or ran `logs` is shown in full and says so through `verbatim`, because the model may edit against
// what it read: a caller with its own prompt room must refuse such a read rather than clip it.

import { BUDDY_PROPOSAL_DEFS, BUDDY_PROPOSAL_KINDS, buddyProposalKindOf, isBuddyProposalPath, parseBuddyProposals } from "@orb/contracts/buddy";
import type { AgentAction } from "@orb/contracts/identity";
import type { PluginTrialCall } from "@orb/contracts/plugin";
import { PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import type { BuddyBuildLogId } from "@orb/kit/ids";
import type { CommandOutput } from "@orb/kit/output-compression";
import { compressCommandOutput } from "@orb/kit/output-compression";
import { checkAnswer, compileWork } from "./check-command.ts";
import { HOST_COMMAND_ACTION, LOGS_PLUGIN_ARG, RUN_CHANGES } from "./commands.ts";
import type {
  GitAnswer,
  HostCommand,
  WorkbenchCheckRun,
  WorkbenchCrash,
  WorkbenchOutputLog,
  WorkbenchRefusal,
  WorkbenchRunInput,
  WorkbenchRunResult,
  WorkspaceFiles,
} from "./contract/index.ts";
import { isCommitMessage } from "./contract/index.ts";
import type { HostRefusal, HostResult } from "./host-result.ts";
import { hostRefusalText, refusedAnswer } from "./host-result.ts";
import { runJsCommand } from "./js-command.ts";
import { WORK_BYTES_MAX, WORK_FILES_MAX, WORKBENCH_DEADLINE_MS, WORKBENCH_HEAP_MB } from "./limits.ts";
import { workspaceFilesRefusal, workspacePath } from "./paths.ts";
import { builtBundle } from "./plugin-build.ts";
import type { BashSeed, ChildMessage, FileEntry, HostCommandReply, HostCommandRequest } from "./protocol.ts";
import { childMessageSchema } from "./protocol.ts";
import type { MalformedPart } from "./refusal-line.ts";
import { HOST_REFUSED_EXIT } from "./refusal-line.ts";
import type { Sandbox } from "./sandbox.ts";
import { startSandbox } from "./sandbox.ts";
import { SandboxGrantError } from "./sandbox-grants.ts";

// just-bash's own wall limit sits this far past the host's, so the host's kill is the one deadline a run meets.
const INTERPRETER_TIME_SLACK_MS = 60_000;

/** The line the model's copy ends with when it differs from the full output: where `logs` reads the rest. */
export function fullOutputFooter(logId: BuddyBuildLogId): string {
  return `[full output: logs ${logId}]\n`;
}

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

// A finished run's changes, or `undefined` when they or the /work they leave over `seed` break the workspace rules. A
// finished frame bounds only the changes, so the host checks the tree they leave too. An honest child's own admission
// keeps it within the caps; a forged frame past them would commit a session no later run could seed.
function finishedChanges(seed: readonly FileEntry[], written: readonly FileEntry[], removed: readonly string[]): WorkspaceFiles | undefined {
  const changes = checkedChanges(written, removed);
  if (changes === undefined) {
    return undefined;
  }
  const tree = new Map(seed);
  for (const path of removed) {
    tree.delete(path);
  }
  for (const [path, bytes] of changes) {
    tree.set(path, bytes);
  }
  return workspaceFilesRefusal(tree) === undefined ? changes : undefined;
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
      const end: StoppedRun = { kind: "stopped", limit: "unprotected", detail: error.message };
      recordStop(input, end);
      return end;
    }
    throw error;
  }
  return await superviseBashChild(sandbox, seed, input, deadlineMs);
}

/** The host half of one run: seed `sandbox`, answer its host commands, and take back its changes or stop it. */
export async function superviseBashChild(
  sandbox: Sandbox,
  seed: BashSeed,
  input: HostCommandInput & Pick<WorkbenchRunInput, "signal" | "logFault">,
  deadlineMs: number,
): Promise<WorkbenchRunResult> {
  const ended = new AbortController();
  let settled: RunEnd | undefined;
  const seen: HostCommandsSeen = { ranLogs: false, asked: new Set(), ran: new Set(), checks: [] };
  // A stop also ends the open host command, so a checker or a dev install it started goes with the run.
  const stop = (end: StoppedRun): void => {
    // The first stop is the run's end, so it is the one the trace keeps; a later one (a cancel racing the deadline) says
    // nothing about a run already over.
    if (settled === undefined) {
      recordStop(input, end);
    }
    settled ??= end;
    ended.abort();
    sandbox.kill();
  };
  const hostCommand = (request: HostCommandRequest): Promise<HostAnswer> => runHostCommand(input, request, ended.signal, seen);
  // One host command at a time: an honest child waits for each answer, so a second request while one is open can
  // only come from a script that escaped the interpreter, and it would otherwise start one checker per request. A
  // command stays open until its reply has drained into the child's stdin, so a child that stops reading cannot make
  // the host buffer one reply after another. A run that finished had no command open at its `finished` frame and takes
  // none after it, so the caller's closing commit never races a `git commit`; any other end aborts the open command
  // before the run returns.
  let open: Promise<void> | undefined;
  // A grant check or a command that throws refuses the command, as a missing grant does; the fault goes to the host log.
  // A command the run's own end aborted is no fault: the run already recorded the end that stopped it, and a second
  // record after it would read as a host fault.
  const answer = async (request: HostCommandRequest): Promise<void> => {
    let result: HostAnswer;
    try {
      result = await hostCommand(request);
    } catch (error) {
      if (ended.signal.aborted) {
        result = refusedAnswer(request.command, { cause: "host-fault" });
      } else {
        input.logFault(error, "command");
        result = refusalAnswer(input, request.command, { cause: "host-fault" });
      }
    }
    if (settled === undefined) {
      await sandbox.send({ kind: "host-result", id: request.id, ...result } satisfies HostCommandReply);
    }
  };
  const onHostCommand = (request: HostCommandRequest): void => {
    if (open !== undefined) {
      stop(crashed("overlapping-command", "the bash child sent a host command while another was open"));
      return;
    }
    open = answer(request)
      .catch(() => stop(crashed("host-fault", "the host could not answer the bash child")))
      .finally(() => {
        open = undefined;
      });
  };
  const onFinished = (frame: Extract<ChildMessage, { readonly kind: "finished" }>): void => {
    // An honest child finishes only after its last answer arrived, so `finished` over an open command is forged.
    if (open !== undefined) {
      stop(crashed("finished-while-open", "the bash child finished while a host command was open"));
      return;
    }
    const { written, removed, ...output } = frame;
    const changes = finishedChanges(seed.work, written, removed);
    if (changes === undefined) {
      stop(crashed("workspace-rules", "the bash child returned files outside the workspace rules"));
      return;
    }
    settled ??= { ...output, changes: { written: changes, removed } };
  };

  const deadline = setTimeout(() => stop({ kind: "stopped", limit: "deadline", detail: `the run passed its ${String(deadlineMs)} ms deadline` }), deadlineMs);
  const onCancel = (): void => stop({ kind: "stopped", limit: "cancelled", detail: "the run was cancelled" });
  input.signal.addEventListener("abort", onCancel, { once: true });
  if (input.signal.aborted) {
    onCancel();
  }
  sandbox.listen(
    (value) => {
      // `finished` is the last frame an honest child sends. Anything after it is refused unrun, and the run's changes
      // are dropped, because only a child a script took over can send it. This end still counts: the port hears it as
      // the run's own stop, like every other crash.
      if (settled?.kind === "finished") {
        const end = crashed("message-after-finish", "the bash child sent a message after it finished");
        recordStop(input, end);
        settled = end;
        sandbox.kill();
        return;
      }
      if (settled !== undefined) {
        return;
      }
      const message = childMessageSchema.safeParse(value);
      if (!message.success) {
        stop(crashed("malformed-message", "the bash child sent a malformed message"));
        return;
      }
      switch (message.data.kind) {
        case "host-command":
          onHostCommand(message.data);
          return;
        case "unprotected":
          stop({ kind: "stopped", limit: "unprotected", detail: message.data.detail });
          return;
        case "finished":
          onFinished(message.data);
          return;
      }
    },
    (reason) => stop(crashed("broken-framing", `the bash child broke the message framing: ${reason}`)),
  );
  // The deadline is armed, so a child that never reads its seed ends there.
  await sandbox.send(seed);
  await sandbox.closed;
  clearTimeout(deadline);
  input.signal.removeEventListener("abort", onCancel);
  ended.abort();
  if (settled === undefined) {
    const end: StoppedRun = sandbox.ranOutOfHeap()
      ? { kind: "stopped", limit: "heap", detail: `the run passed its ${String(WORKBENCH_HEAP_MB)} MiB heap limit` }
      : crashed("exited", "the bash child exited before it finished");
    recordStop(input, end);
    return end;
  }
  if (settled.kind === "stopped") {
    return settled;
  }
  const { readWork, ...finished } = settled;
  const run = await keptChanges(input, finished);
  const verbatim = readWork || seen.ranLogs;
  return {
    ...run,
    asked: [...seen.asked],
    ran: [...seen.ran],
    checks: seen.checks,
    verbatim,
    ...(await loggedOutput(input, seed.script, run, verbatim)),
  };
}

type FinishedRun = Omit<Extract<RunEnd, { readonly kind: "finished" }>, "readWork">;

// SECURITY: a finished run's /work changes are a write, so they need the agent principal's `workspace-write` grant read
// at the end of the run, as the `git` host command and the loop's `write` and `edit` tools need it. The host decides
// here, not the child: the changes arrive in the finished frame, which an escaped script can forge, so a refusal in
// the child would hold only for an honest one. Without the grant the run keeps no change, ends with the host's refusal
// exit, and its stderr ends with the standard refusal line, so the model reads why. A run that changed nothing asks
// nothing.
async function keptChanges(input: Pick<HostCommandInput, "principal" | "grants" | "onRefusal">, run: FinishedRun): Promise<FinishedRun> {
  if (run.changes.written.size === 0 && run.changes.removed.length === 0) {
    return run;
  }
  const verdict = await input.grants(input.principal, RUN_CHANGES.action);
  if (verdict.allowed) {
    return run;
  }
  const refusal: HostRefusal = { cause: "agent", refusal: verdict.refusal, action: RUN_CHANGES.action };
  input.onRefusal?.({ command: null, ...refusalRecord(RUN_CHANGES.name, refusal) });
  return {
    ...run,
    stderr: `${run.stderr}${hostRefusalText(RUN_CHANGES.name, refusal)}`,
    exitCode: HOST_REFUSED_EXIT,
    changes: { written: new Map(), removed: [] },
  };
}

// What a run's host commands did that changes how its result is shown.
interface HostCommandsSeen {
  ranLogs: boolean;
  readonly asked: Set<HostCommand>;
  readonly ran: Set<HostCommand>;
  readonly checks: WorkbenchCheckRun[];
}

// The run input a host command reads.
type HostCommandInput = Pick<
  WorkbenchRunInput,
  "principal" | "grants" | "reach" | "runGuestScript" | "git" | "mounts" | "output" | "plugin" | "loaded" | "onRefusal"
>;

/** The refusal's stable code, composed from the same vocabulary the line the model reads uses. */
function refusalCode(refusal: HostRefusal): string {
  switch (refusal.cause) {
    case "agent":
      return `agent:${refusal.refusal}`;
    case "not-loaded":
      return "not-loaded";
    case "host-fault":
      return "host-fault";
    case "malformed":
      return `malformed:${refusal.part}`;
  }
}

/** One refusal's trace record: the code and the line, both derived from the same cause so they cannot drift. */
function refusalRecord(label: string, refusal: HostRefusal): Pick<WorkbenchRefusal, "code" | "detail"> {
  return { code: refusalCode(refusal), detail: hostRefusalText(label, refusal) };
}

/** A refused host command's answer and its trace record, from ONE cause. */
function refusalAnswer(input: Pick<WorkbenchRunInput, "onRefusal">, command: HostCommand, refusal: HostRefusal): HostResult {
  input.onRefusal?.({ command, ...refusalRecord(command, refusal) });
  return refusedAnswer(command, refusal);
}

/** A run's own end that no command asked for: the limit it met or the crash that ended it. */
function recordStop(input: Pick<WorkbenchRunInput, "onRefusal">, end: StoppedRun): void {
  input.onRefusal?.({
    command: null,
    code: end.limit === "crashed" ? `crashed:${end.cause}` : `stopped:${end.limit}`,
    detail: end.detail,
  });
}

// One host command: loaded, then granted, then run. A command that is not loaded or not granted runs nothing.
async function runHostCommand(input: HostCommandInput, request: HostCommandRequest, signal: AbortSignal, seen: HostCommandsSeen): Promise<HostAnswer> {
  if (input.loaded !== undefined && !input.loaded.has(request.command)) {
    seen.asked.add(request.command);
    return refusalAnswer(input, request.command, { cause: "not-loaded" });
  }
  const action = HOST_COMMAND_ACTION[request.command];
  const verdict = await input.grants(input.principal, action);
  if (!verdict.allowed) {
    return refusalAnswer(input, request.command, { cause: "agent", refusal: verdict.refusal, action });
  }
  switch (request.command) {
    case "js":
      return request.source === undefined
        ? malformed(input, request.command, "request")
        : await runJsCommand(input.runGuestScript, request.source, signal, (refusal) => {
            input.onRefusal?.({ command: "js", ...refusal });
          });
    case "git":
      return await runGitHostCommand(input, request, signal);
    case "logs":
      seen.ranLogs = true;
      return await runLogsCommand(input, request);
    case "check":
    case "build":
    case "run":
      return await runCompileCommand(input, { ...request, command: request.command }, signal, seen);
  }
}

/**
 * `check`, `build` and `run`: one compile of the /work the child sent, then what the command does with it. `build`
 * answers the build output for the child to lay over `.orb-plugin/build`, and `run` hands the bundle it makes to the
 * plugin host. Only `check` and `build` ask the source for its verdict, so only their compile is a check the
 * failed-rounds stop counts; a `run` compiles as a dev trial's precondition, and a refusal there is what the model
 * probed for, never the build's red.
 */
async function runCompileCommand(
  input: HostCommandInput,
  request: HostCommandRequest & { readonly command: "check" | "build" | "run" },
  signal: AbortSignal,
  seen: HostCommandsSeen,
): Promise<HostAnswer> {
  const files = request.files === undefined ? undefined : checkedChanges(request.files, []);
  const call = request.command === "run" ? trialCall(request.args) : undefined;
  if (files === undefined) {
    return malformed(input, request.command, "request");
  }
  if (request.command === "run" ? call === undefined : request.args.length > 0) {
    return malformed(input, request.command, "args");
  }
  const proposals = request.command === "check" ? await proposalAnswer(input, files) : undefined;
  if (proposals !== undefined && !files.has(PLUGIN_MANIFEST_ENTRY)) {
    seen.checks.push({ exitCode: proposals.exitCode, output: `${proposals.stdout}${proposals.stderr}` });
    return proposals;
  }
  const compiled = await compileWork([...files], input.mounts.sdk, signal, startSandbox);
  const compileAnswer = checkAnswer(compiled);
  const checked = proposals === undefined ? compileAnswer : joinAnswers(compileAnswer, proposals);
  if (request.command !== "run") {
    seen.checks.push({ exitCode: checked.exitCode, output: `${checked.stdout}${checked.stderr}` });
  }
  if (compiled.kind === "failed" || request.command === "check") {
    return checked;
  }
  if (call === undefined) {
    const written = [...compiled.outputs.keys()].map((path) => `${path}\n`).join("");
    return { stdout: `build: wrote\n${written}`, stderr: "", exitCode: 0, files: [...compiled.outputs] };
  }
  seen.ran.add("run");
  return await input.plugin.trial(builtBundle(files, compiled.outputs), call, signal);
}

const PROPOSAL_TEXT = new TextDecoder();
const PROPOSAL_FAILED_EXIT = 1;

const joinAnswers = (first: HostResult, second: HostResult): HostResult => ({
  stdout: `${first.stdout}${second.stdout}`,
  stderr: `${first.stderr}${second.stderr}`,
  exitCode: first.exitCode === 0 ? second.exitCode : first.exitCode,
});

// `check`'s proposal half: the session's proposal files, parsed with the approval screen's own schemas, each kind under
// its own grant, re-read now as every host command re-reads its standing. Undefined when the session proposes nothing.
async function proposalAnswer(input: HostCommandInput, files: WorkspaceFiles): Promise<HostResult | undefined> {
  const texts = new Map([...files].filter(([path]) => isBuddyProposalPath(path)).map(([path, bytes]) => [path, PROPOSAL_TEXT.decode(bytes)]));
  if (texts.size === 0) {
    return undefined;
  }
  const present = new Set([...texts.keys()].map((path) => buddyProposalKindOf(path)));
  const asks = new Set<AgentAction>(BUDDY_PROPOSAL_KINDS.filter((kind) => present.has(kind)).map((kind) => BUDDY_PROPOSAL_DEFS[kind].action));
  const refusals: string[] = [];
  for (const action of asks) {
    const verdict = await input.grants(input.principal, action);
    if (!verdict.allowed) {
      const refusal: HostRefusal = { cause: "agent", refusal: verdict.refusal, action };
      input.onRefusal?.({ command: "check", ...refusalRecord("check", refusal) });
      refusals.push(hostRefusalText("check", refusal));
    }
  }
  if (refusals.length > 0) {
    return { stdout: "", stderr: refusals.join(""), exitCode: HOST_REFUSED_EXIT };
  }
  const { items, issues } = parseBuddyProposals(texts, await input.reach());
  return issues.length > 0
    ? { stdout: "", stderr: issues.map((issue) => `${issue}\n`).join(""), exitCode: PROPOSAL_FAILED_EXIT }
    : { stdout: `check: proposals passed (${items.map((item) => item.path).join(", ")})\n`, stderr: "", exitCode: 0 };
}

const TRIAL_ARGS_DEFAULT = "{}";

// `run`, `run tool <name> [json-args]` or `run command <name>`.
function trialCall(args: readonly string[]): PluginTrialCall | undefined {
  const [kind, name, json, ...rest] = args;
  if (kind === undefined) {
    return { kind: "activate" };
  }
  if (name === undefined || rest.length > 0) {
    return undefined;
  }
  if (kind === "tool") {
    return { kind, name, args: json ?? TRIAL_ARGS_DEFAULT };
  }
  return kind === "command" && json === undefined ? { kind, name } : undefined;
}

// How the run ended, before its output is logged and shown. `verbatim` is the host's read of the child's work, so a
// child frame never carries it.
type RunEnd =
  | (Omit<Extract<WorkbenchRunResult, { readonly kind: "finished" }>, "shown" | "logId" | "asked" | "ran" | "checks" | "verbatim"> & {
      readonly readWork: boolean;
    })
  | StoppedRun;

type StoppedRun = Extract<WorkbenchRunResult, { readonly kind: "stopped" }>;

const crashed = (cause: WorkbenchCrash, detail: string): StoppedRun => ({ kind: "stopped", limit: "crashed", cause, detail });

// The output log is observability: a fault in it costs the log, never a finished run's work. The caller's closing
// commit runs on this result, so a throw here would lose a run whose changes are already authorized. The fault goes to
// the host log and to the run's own record, and the model's copy is the full output: no stored log exists to compress
// against or to point `logs` at.
const LOG_FAULT_DETAIL = "the run's full output was not logged";

async function loggedOutput(
  input: Pick<WorkbenchRunInput, "output" | "logFault" | "onRefusal">,
  script: string,
  full: CommandOutput,
  verbatim: boolean,
): Promise<Pick<Extract<WorkbenchRunResult, { readonly kind: "finished" }>, "shown" | "logId">> {
  try {
    return await shownOutput(input.output, script, full, verbatim);
  } catch (error) {
    input.logFault(error, "log");
    input.onRefusal?.({ command: null, code: "host-fault", detail: LOG_FAULT_DETAIL });
    return { shown: { stdout: full.stdout, stderr: full.stderr } };
  }
}

// The previous run is read before this one is recorded, so a run never repeats itself.
async function shownOutput(
  log: WorkbenchOutputLog,
  script: string,
  full: CommandOutput,
  verbatim: boolean,
): Promise<Pick<Extract<WorkbenchRunResult, { readonly kind: "finished" }>, "shown" | "logId">> {
  const previous = verbatim ? undefined : await log.previous(script);
  const output = { stdout: full.stdout, stderr: full.stderr, exitCode: full.exitCode };
  const logId = await log.record(script, output);
  if (verbatim) {
    return { shown: { stdout: full.stdout, stderr: full.stderr }, logId };
  }
  const shown = compressCommandOutput(output, previous);
  const same = shown.stdout === full.stdout && shown.stderr === full.stderr;
  return { shown: same ? shown : { stdout: `${shown.stdout}${fullOutputFooter(logId)}`, stderr: shown.stderr }, logId };
}

// `logs <id>` prints a stored run's full output as it was, on the streams it came from. `logs plugin` prints the
// bounded log of the user's installed plugin that /work's manifest names. Every absent answer prints one line, so an
// unknown id, an uninstalled slug and another user's plugin read alike.
async function runLogsCommand(input: Pick<WorkbenchRunInput, "output" | "plugin" | "onRefusal">, request: HostCommandRequest): Promise<HostResult> {
  const [id, ...rest] = request.args;
  if (id === undefined || rest.length > 0) {
    return malformed(input, request.command, "args");
  }
  const absent: HostResult = { stdout: "", stderr: `logs: this session holds no run output ${JSON.stringify(id)}\n`, exitCode: 1 };
  if (id === LOGS_PLUGIN_ARG) {
    const manifest = request.files?.find(([path]) => path === PLUGIN_MANIFEST_ENTRY)?.[1];
    const lines = await input.plugin.log(manifest);
    return lines === undefined ? absent : { stdout: lines.map((line) => `${line}\n`).join(""), stderr: "", exitCode: 0 };
  }
  const stored = await input.output.read(id);
  return stored === undefined ? absent : { stdout: stored.stdout, stderr: stored.stderr, exitCode: 0 };
}

// A host command's answer; only a checkout carries files back to the child.
type HostAnswer = HostResult & { readonly files?: readonly FileEntry[] };

/**
 * One host-side `git` subcommand. A commit's staged files meet the same path, count and byte rules as the run's
 * returned files, so a forged commit can store nothing the end of the run would refuse.
 */
async function runGitHostCommand(input: HostCommandInput, request: HostCommandRequest, signal: AbortSignal): Promise<HostAnswer> {
  const { git } = input;
  const [subcommand, ...rest] = request.args;
  const toAnswer = async (pending: Promise<GitAnswer>): Promise<HostAnswer> => {
    const { files, ...printed } = await pending;
    return files === undefined ? printed : { ...printed, files: checkedEntries(files, "the checkout") };
  };
  switch (subcommand ?? "") {
    case "commit":
      return await gitCommit(input, { request, rest, signal }, toAnswer);
    case "log":
      return rest.length === 0 ? await toAnswer(git.log()) : malformed(input, request.command, "args");
    case "branch":
      return rest.length <= 1 ? await toAnswer(git.branch(rest[0])) : malformed(input, request.command, "args");
    case "checkout": {
      const ref = rest[0];
      return ref === undefined || rest.length !== 1 ? malformed(input, request.command, "args") : await toAnswer(git.checkout(ref));
    }
    default:
      return malformed(input, request.command, "args");
  }
}

// `git commit <message>`: the staged files are the child's to send, and the message is the script's. The run's signal
// goes to the port, which writes nothing once the run has ended.
async function gitCommit(
  input: HostCommandInput,
  { request, rest, signal }: { readonly request: HostCommandRequest; readonly rest: readonly string[]; readonly signal: AbortSignal },
  toAnswer: (pending: Promise<GitAnswer>) => Promise<HostAnswer>,
): Promise<HostAnswer> {
  const files = request.files === undefined ? undefined : checkedChanges(request.files, []);
  if (files === undefined) {
    return malformed(input, request.command, "request");
  }
  const message = rest[0];
  return isCommitMessage(message) && rest.length === 1 ? await toAnswer(input.git.commit(files, message, signal)) : malformed(input, request.command, "args");
}

function malformed(input: Pick<WorkbenchRunInput, "onRefusal">, command: HostCommand, part: MalformedPart): HostResult {
  return refusalAnswer(input, command, { cause: "malformed", part });
}
