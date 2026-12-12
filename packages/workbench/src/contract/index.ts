// The workbench's public shapes: what a run takes, what it returns, and the ports the host injects.
import type { BuddyHumanReach } from "@orb/contracts/buddy";
import type { AgentAction, AgentVerdict } from "@orb/contracts/identity";
import type { PluginTrialCall, SnippetResult } from "@orb/contracts/plugin";
import type { BuddyBuildLogId, UserId } from "@orb/kit/ids";
import type { CommandOutput } from "@orb/kit/output-compression";

/** Workspace files by normalized POSIX path relative to the mount root, such as `src/main.ts`. */
export type WorkspaceFiles = ReadonlyMap<string, Uint8Array>;

/** The read-only mounts beside `/work`. */
export const READ_ONLY_MOUNTS = ["sdk", "skills", "examples"] as const;
type ReadOnlyMount = (typeof READ_ONLY_MOUNTS)[number];

/** The files of each read-only mount, keyed like {@link WorkspaceFiles} relative to the mount root. */
export type WorkbenchMounts = Readonly<Record<ReadOnlyMount, WorkspaceFiles>>;

/** The host-side commands a bash script reaches through the child's framed channel to the host. */
export const HOST_COMMANDS = ["js", "check", "build", "run", "git", "logs"] as const;
export type HostCommand = (typeof HOST_COMMANDS)[number];

/** What a host command prints and the exit code it returns. */
export interface WorkbenchAnswer {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

/** One refusal a run met, as a caller's trace keeps it: the command the host or the plugin's guest sandbox
 *  refused, the reason's stable code, and the line the model read. `command` is null when no command asked for it — the
 *  run's own stop, the closing write its workspace caps refused, or the output log that faulted. */
export interface WorkbenchRefusal {
  readonly command: HostCommand | null;
  /** Composed from the vocabulary the refusal line already uses, so the record and the line agree: `agent:<refusal>`,
   *  `not-loaded`, `host-fault`, `malformed:<part>`, `guest:<host error name>`, `stopped:<limit>`, `crashed:<cause>`.
   *  `host-fault` covers the output log a finished run could not write, and `guest:` only a refusal the host sandbox
   *  marked, never a name the guest chose. */
  readonly code: string;
  /** The refusal line, without its newline. It names a grant or a part of the request, never a value the request
   *  carried. */
  readonly detail: string;
}

/**
 * The plugin host as `run` and `logs plugin` reach it (D363, D364). The host owns the install funnel and the broker.
 * @remarks `trial` loads the bundle as a dev install for the buddy's user that nothing else sees, answers what it
 * printed, and disposes it on every path. `log` reads the bounded log of the user's own installed plugin that the
 * manifest names; `undefined` when the user holds none, so an absent plugin and a foreign slug answer alike.
 */
export interface WorkbenchPlugin {
  readonly trial: (bundle: WorkspaceFiles, call: PluginTrialCall, signal: AbortSignal) => Promise<WorkbenchAnswer>;
  readonly log: (manifest: Uint8Array | undefined) => Promise<readonly string[] | undefined>;
}

/** The `git` subcommands. commit, log, branch and checkout reach the host through {@link WorkbenchGit}; the rest run in the child. */
export const GIT_SUBCOMMANDS = ["status", "diff", "add", "restore", "commit", "log", "branch", "checkout"] as const;
export type GitSubcommand = (typeof GIT_SUBCOMMANDS)[number];

/** Flags `git` takes and ignores, because its output already has their form: a model reaches for them by habit, and a
 *  refusal there reads as if the command before it failed. Every other flag is refused by its usage. */
export const GIT_NO_OP_FLAGS = {
  status: ["-s", "--short"],
  diff: [],
  add: [],
  restore: [],
  commit: [],
  log: ["--oneline"],
  branch: [],
  checkout: [],
} as const satisfies Readonly<Record<GitSubcommand, readonly string[]>>;

/** Whether `message` can label a snapshot: present, and not blank once trimmed. The child's `git commit` and the host's
 *  request check both read this one rule, so the two ends cannot disagree about what a legal label is. */
export function isCommitMessage(message: string | undefined): message is string {
  return message !== undefined && message.trim() !== "";
}

/** What the host's history answers for one `git` subcommand. A checkout also returns the snapshot's files. */
export interface GitAnswer {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly files?: WorkspaceFiles;
}

/**
 * The session's history, which the host keeps (D365). The workbench validates every request before it calls a member.
 * @remarks `commit` records the child's staged files on the session's branch; `checkout` returns a snapshot's files
 * without moving the branch, so undo is a checkout of an earlier snapshot. `commit`'s signal aborts when its run ends,
 * and a commit it reaches before the write writes nothing.
 */
export interface WorkbenchGit {
  readonly commit: (files: WorkspaceFiles, message: string, signal: AbortSignal) => Promise<GitAnswer>;
  readonly log: () => Promise<GitAnswer>;
  /** List the sessions with no name; start a session at the current head with one. */
  readonly branch: (name: string | undefined) => Promise<GitAnswer>;
  readonly checkout: (ref: string) => Promise<GitAnswer>;
}

/**
 * Whether the agent principal may take an action now, and why not. The workbench calls it before every host command
 * acts, and a refused command prints the refusal.
 * @remarks just-bash treats a host-supplied command as trusted code, so the grant is checked at the host, per call.
 */
type GrantCheck = (principal: UserId, action: AgentAction) => Promise<AgentVerdict>;

/** Run one guest script in the plugin runtime with no grants, no chat and no host bridge; `signal` aborts when the run
 *  ends, and the guest ends with it. */
export type RunGuestScript = (code: string, signal: AbortSignal) => Promise<SnippetResult>;

/**
 * The session's store of full run output, which the host keeps (D366). The model's copy of a run is compressed; the
 * full output stays here, and the `logs` command reads it back unchanged.
 */
export interface WorkbenchOutputLog {
  /** The output of the session's previous run of `script`, or `undefined` when there is none. */
  readonly previous: (script: string) => Promise<CommandOutput | undefined>;
  /** Store a finished run's full output; answers the id `logs` reads it by. */
  readonly record: (script: string, output: CommandOutput) => Promise<BuddyBuildLogId>;
  /** A stored run's full output, or `undefined` for an id this session does not hold. */
  readonly read: (id: string) => Promise<CommandOutput | undefined>;
}

export interface WorkbenchRunInput {
  /** The agent principal the run acts for. */
  readonly principal: UserId;
  readonly grants: GrantCheck;
  /** The global actions the agent's human holds now, which a role-following proposal kind parses against at `check`. */
  readonly reach: () => Promise<BuddyHumanReach>;
  readonly runGuestScript: RunGuestScript;
  readonly git: WorkbenchGit;
  readonly output: WorkbenchOutputLog;
  readonly plugin: WorkbenchPlugin;
  /** Report a host fault the run contains: a grant check or host command that threw, which the script sees only as a
   *  refused command (`"command"`), or the output log a finished run could not write, which costs the log and never the
   *  run (`"log"`). The kind is named because the two say different things: a command failed, a log was contained. */
  readonly logFault: (error: unknown, fault: "command" | "log") => void;
  /** Every refusal the run meets, as it meets it: a host command's (a missing grant, an unloaded command, a malformed
   *  request, a host fault), a guest script's refused capability, the run's own stop, or the closing write a workspace
   *  cap refused. For a caller that keeps a build's trace; absent costs nothing. */
  readonly onRefusal?: ((refusal: WorkbenchRefusal) => void) | undefined;
  /** The caller giving up: the child is ended at once and the run stops as `cancelled`, committing nothing. */
  readonly signal: AbortSignal;
  /** The `/work` snapshot the run starts from. */
  readonly work: WorkspaceFiles;
  readonly mounts: WorkbenchMounts;
  readonly script: string;
  /** The wall time the whole run may take; the child is ended when it passes. */
  readonly deadlineMs?: number;
  /** The host commands this run loads; absent loads every one. A command left out runs nothing, answers that it is
   *  not loaded, and is named in the finished result's `asked`, so the caller can load it for the next run. */
  readonly loaded?: ReadonlySet<HostCommand>;
}

/** Why the host stopped a run: a limit it enforced, the caller's cancel, a child that broke the protocol, or a
 *  protection that was missing. */
const WORKBENCH_STOPS = ["deadline", "heap", "cancelled", "crashed", "unprotected"] as const;
type WorkbenchStop = (typeof WORKBENCH_STOPS)[number];

/** Why a run stopped as `crashed`. Every code but `exited` and `host-fault` is a protocol break an honest child never
 *  makes, so it marks a script that escaped the interpreter: a message the schema refuses, bytes that are not a frame,
 *  a second host command while one is open, `finished` while a host command is open, a message after `finished`, or
 *  returned files that break the workspace rules. A command stays open until its reply has drained into the child's
 *  stdin. `exited` is a child that ended without finishing; `host-fault` is the host failing to answer it. */
const WORKBENCH_CRASHES = [
  "malformed-message",
  "broken-framing",
  "overlapping-command",
  "finished-while-open",
  "message-after-finish",
  "workspace-rules",
  "exited",
  "host-fault",
] as const;
export type WorkbenchCrash = (typeof WORKBENCH_CRASHES)[number];

/** The files that differ from the seed: written or changed, and removed. */
interface WorkspaceChanges {
  readonly written: WorkspaceFiles;
  readonly removed: readonly string[];
}

/** One `check` the host ran: its exit code (0 passed) and its stdout and stderr as the checker wrote them. */
export interface WorkbenchCheckRun {
  readonly exitCode: number;
  readonly output: string;
}

export type WorkbenchRunResult =
  | {
      readonly kind: "finished";
      readonly stdout: string;
      readonly stderr: string;
      readonly exitCode: number;
      readonly changes: WorkspaceChanges;
      /** Whether the script read a /work file's contents or ran `logs`, which makes {@link shown} the run's full
       *  output: the model may edit against what it read, so a caller must not store a head of it. */
      readonly verbatim: boolean;
      /** The model's copy of stdout and stderr: compressed, or the full text when {@link verbatim}, since the model may
       *  edit against what it read. Whether that copy fits is the caller's own room to decide. */
      readonly shown: { readonly stdout: string; readonly stderr: string };
      /** The id `logs` reads this run's full output by; absent when the output log could not store it, which costs the
       *  log and never the run's finished work. */
      readonly logId?: BuddyBuildLogId;
      /** The host commands the script called that this run had not loaded, in first-call order. */
      readonly asked: readonly HostCommand[];
      /** The host commands that did their work in this run: `run` only when its bundle reached the plugin host. */
      readonly ran: readonly HostCommand[];
      /** Each `check` and `build` compile the host ran for this run, in order, with the checker's full output. A `run`
       *  compile is the trial's precondition and records none: the model probes with it. */
      readonly checks: readonly WorkbenchCheckRun[];
    }
  | { readonly kind: "stopped"; readonly limit: Exclude<WorkbenchStop, "crashed">; readonly detail: string }
  | { readonly kind: "stopped"; readonly limit: "crashed"; readonly cause: WorkbenchCrash; readonly detail: string };
