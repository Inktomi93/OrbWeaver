// Keeps every checked-in generated file current with the sources a commit stages, from the rows in ./table.ts.
// The pre-commit pass regenerates and restages a row whose sources or outputs are staged, or refuses the commit with the
// exact next step. Before a merge commit it runs the same pass and stops the merge it restaged a file for (hookRefusals).
// A generator reads the working tree, so a row whose sources hold unstaged or untracked changes is refused: its output
// would describe files the commit does not carry. A network row's staged source passes when its generator reruns here and
// leaves its outputs byte-identical, and is refused when the rerun fails or changes them. The post-commit pass applies the
// rule of lefthook.yml's restage-docs job to the outputs (see that job's comment for the temporary-index case).
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { execGit, runGit } from "../floor/git/git.ts";
import { runNicedSync } from "../floor/process/proc.ts";
import { inheritedProcessEnv } from "../floor/process/process-env.ts";
import { matching, nulList, pathspecs } from "./match.ts";
import type { GeneratedFileRow } from "./table.ts";
import { GENERATED_FILES } from "./table.ts";

/** The git hooks the generated-files job runs in. */
export const GENERATED_FILE_HOOKS = ["pre-commit", "pre-merge-commit", "post-commit"] as const;
export type GeneratedFileHook = (typeof GENERATED_FILE_HOOKS)[number];

// The paths a commit stages, both sides of a rename included.
const STAGED_PATHS_ARGS: readonly string[] = ["diff", "--cached", "--name-only", "--no-renames", "-z"];

// The files whose change can change a row's outputs.
const sources = (row: GeneratedFileRow): readonly string[] => [...row.imports, ...row.reads];

// The staged paths that make a row run: its sources, and its outputs, since a hand-edited output is stale too.
const triggers = (row: GeneratedFileRow): readonly string[] => [...sources(row), ...row.outputs];

// Whether a staged path reaches any row.
const stagedWork = (git: Git, rows: readonly GeneratedFileRow[]): boolean => {
  const staged = nulList(git.read(STAGED_PATHS_ARGS));
  return rows.some((row) => matching(staged, triggers(row)).length > 0);
};

// The outputs the index holds apart from HEAD.
const heldOutputs = (git: Git, rows: readonly GeneratedFileRow[]): string[] =>
  nulList(git.read(["diff", "--cached", "--name-only", "-z", "--", ...pathspecs(rows.flatMap((row) => row.outputs))]));

// Whether a hook has work: a staged source or output before a commit or a merge commit, an output the index still holds
// after a commit.
const HOOK_WORK: Readonly<Record<GeneratedFileHook, (git: Git, rows: readonly GeneratedFileRow[]) => boolean>> = {
  "pre-commit": stagedWork,
  "pre-merge-commit": stagedWork,
  "post-commit": (git, rows) => heldOutputs(git, rows).length > 0,
};

/** Whether any row applies to the hook's index, decided by one git read before any generator or tool runner loads. */
export function rowsApply(hook: GeneratedFileHook, root: string, index: HookIndex = {}, rows: readonly GeneratedFileRow[] = GENERATED_FILES): boolean {
  return HOOK_WORK[hook](gitIn(root, index), rows);
}

/** The index a git hook names: a commit with pathspecs runs its hooks over a temporary index. */
interface HookIndex {
  readonly indexFile?: string;
}

export interface GeneratedSyncResult {
  /** Each regenerated row with the output files the run changed and the hook staged. */
  readonly regenerated: readonly { readonly row: string; readonly files: readonly string[] }[];
  /** Rewritten output lines that name no staged source: drift the branch already held. */
  readonly drift: readonly string[];
  /** Why the commit is refused, each with its next step. */
  readonly refusals: readonly string[];
}

interface Git {
  readonly read: (args: readonly string[]) => string;
  readonly status: (args: readonly string[]) => number | null;
}

// One pass's state: what is staged so far, and the working-tree changes no commit carries, read once when needed.
interface Pass {
  readonly root: string;
  readonly git: Git;
  readonly staged: Set<string>;
  /** Outputs an earlier row regenerated and staged: their working copy is now the staged copy. */
  readonly restaged: Set<string>;
  readonly unsaved: () => readonly string[];
  /** A merge is in progress: its commit carries every staged change, so no change can be committed apart. */
  readonly merging: boolean;
}

type RowOutcome =
  | { readonly kind: "current" }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "regenerated"; readonly files: readonly string[]; readonly drift: readonly string[] };

const MARKDOWN_LINK = /\]\(([^)]+\.md)\)/gu;
const DIFF_BODY_LINE = /^[+-](?![+-]{2} )/u;
// The tail of a failed generator's output a refusal quotes.
const FAILURE_TAIL_LINES = 20;
const CURRENT: RowOutcome = { kind: "current" };
const COMMIT_UNSAVED_STEP = "Stage them with `git add`, or commit them apart, then commit again.";
const MERGE_UNSAVED_STEP = "Run `git merge --abort`, commit those changes or move them out of the tree, then merge again.";

const quoted = (command: readonly string[]): string => `\`${command.join(" ")}\``;

function gitIn(root: string, index: HookIndex): Git {
  const extra = index.indexFile === undefined ? {} : { ["GIT_INDEX_FILE"]: index.indexFile };
  return {
    read: (args) => execGit(root, args, { extra }),
    status: (args) => runGit(root, args, { extra }).status,
  };
}

// Output lines a regeneration rewrote whose doc links name no staged path.
function driftLines(pass: Pass, files: readonly string[], untracked: ReadonlySet<string>): string[] {
  const stagedNames = new Set([...pass.staged].map((path) => basename(path)));
  return files.flatMap((file) => {
    const rewritten = untracked.has(file)
      ? readFileSync(join(pass.root, file), "utf8").split("\n")
      : pass.git
          .read(["diff", "--no-color", "--unified=0", "--", file])
          .split("\n")
          .filter((line) => DIFF_BODY_LINE.test(line));
    return rewritten
      .filter((line) => {
        const links = [...line.matchAll(MARKDOWN_LINK)].map((match) => basename(match[1] ?? ""));
        return links.length > 0 && !links.some((name) => stagedNames.has(name));
      })
      .map((line) => `${file}: ${line}`);
  });
}

// The refusal for a row whose generator would read source changes this commit does not carry; its own outputs do not count.
function unreadChanges(pass: Pass, row: GeneratedFileRow): string | null {
  const unread = matching(pass.unsaved(), sources(row)).filter((path) => !pass.restaged.has(path) && matching([path], row.outputs).length === 0);
  if (unread.length === 0) {
    return null;
  }
  return `${row.name}: its generator would read changes this commit does not carry in ${unread.join(", ")}. ${pass.merging ? MERGE_UNSAVED_STEP : COMMIT_UNSAVED_STEP}`;
}

// The outputs the working tree holds apart from the index, tracked or new.
function changedOutputs(pass: Pass, row: GeneratedFileRow): string[] {
  return [
    ...nulList(pass.git.read(["diff", "--name-only", "-z", "--", ...pathspecs(row.outputs)])),
    ...nulList(pass.git.read(["ls-files", "--others", "--exclude-standard", "-z", "--", ...pathspecs(row.outputs)])),
  ];
}

// A row whose generator needs the network: its outputs travel with the staged source, or a rerun proves they need not.
// The rerun is the proof: a generator that rewrites its outputs byte for byte shows the source change moved nothing, and
// a rerun that cannot run, or that changes an output, leaves the commit refused with the exact next step.
function coStaged(pass: Pass, row: GeneratedFileRow & { readonly mechanism: "co-staged" }, touched: readonly string[]): RowOutcome {
  if (matching(pass.staged, row.outputs).length > 0) {
    return CURRENT;
  }
  const unreadRefusal = unreadChanges(pass, row);
  if (unreadRefusal !== null) {
    return { kind: "refused", reason: unreadRefusal };
  }
  const outputs = row.outputs.join(", ");
  const next = `Run ${quoted(row.command)} (it needs the network), then stage ${outputs}.`;
  const run = runNicedSync(row.command[0], row.command.slice(1), { cwd: pass.root, env: inheritedProcessEnv() });
  if (run.status !== 0) {
    const exit = run.errorCode ?? `exit ${String(run.status)}`;
    return { kind: "refused", reason: `${row.name}: ${touched.join(", ")} is staged without ${outputs}, and rerunning it here failed (${exit}). ${next}` };
  }
  const changed = changedOutputs(pass, row);
  if (changed.length === 0) {
    return CURRENT;
  }
  return {
    kind: "refused",
    reason: `${row.name}: ${touched.join(", ")} is staged without ${outputs}, and rerunning it changed ${changed.join(", ")}. Stage ${changed.join(", ")}.`,
  };
}

async function regenerate(pass: Pass, row: GeneratedFileRow & { readonly mechanism: "regenerate" }, touched: readonly string[]): Promise<RowOutcome> {
  const unreadRefusal = unreadChanges(pass, row);
  if (unreadRefusal !== null) {
    return { kind: "refused", reason: unreadRefusal };
  }
  const proven = row.provenCurrent !== undefined && (await row.provenCurrent({ root: pass.root, touched, git: pass.git.read }));
  if (!proven) {
    const run = runNicedSync(row.command[0], row.command.slice(1), { cwd: pass.root, env: inheritedProcessEnv() });
    if (run.status !== 0) {
      const said = `${run.stdout}${run.stderr}`.trimEnd().split("\n").slice(-FAILURE_TAIL_LINES).join("\n");
      const exit = run.errorCode ?? `exit ${String(run.status)}`;
      return { kind: "refused", reason: `${row.name}: ${quoted(row.command)} failed (${exit}). Fix the cause, run it, then commit again.\n${said}` };
    }
  }
  const untracked = new Set(nulList(pass.git.read(["ls-files", "--others", "--exclude-standard", "-z", "--", ...pathspecs(row.outputs)])));
  const files = [...nulList(pass.git.read(["diff", "--name-only", "-z", "--", ...pathspecs(row.outputs)])), ...untracked];
  if (files.length === 0) {
    return CURRENT;
  }
  const drift = row.reportsDrift === true ? driftLines(pass, files, untracked) : [];
  pass.git.read(["add", "--all", "--", ...files]);
  return { kind: "regenerated", files, drift };
}

async function syncRow(pass: Pass, row: GeneratedFileRow): Promise<RowOutcome> {
  const touched = matching(pass.staged, triggers(row));
  if (touched.length === 0) {
    return CURRENT;
  }
  switch (row.mechanism) {
    case "co-staged":
      return coStaged(pass, row, touched);
    case "regenerate":
      return await regenerate(pass, row, touched);
    default: {
      const exhaustive: never = row;
      return exhaustive;
    }
  }
}

/** Regenerate and stage every row the commit's staged paths reach, in table order; refuse what cannot be made current. */
export async function syncStagedGenerated(
  root: string,
  index: HookIndex = {},
  rows: readonly GeneratedFileRow[] = GENERATED_FILES,
): Promise<GeneratedSyncResult> {
  const git = gitIn(root, index);
  let unsaved: readonly string[] | undefined;
  const pass: Pass = {
    root,
    git,
    staged: new Set(nulList(git.read(STAGED_PATHS_ARGS))),
    restaged: new Set(),
    unsaved: () => {
      unsaved ??= [...nulList(git.read(["diff", "--name-only", "-z"])), ...nulList(git.read(["ls-files", "--others", "--exclude-standard", "-z"]))];
      return unsaved;
    },
    merging: git.status(["rev-parse", "--quiet", "--verify", "MERGE_HEAD"]) === 0,
  };
  const regenerated: { row: string; files: readonly string[] }[] = [];
  const drift: string[] = [];
  const refusals: string[] = [];
  for (const row of rows) {
    // Rows run one after another: a row reads the outputs the rows before it restaged.
    const outcome = await syncRow(pass, row);
    if (outcome.kind === "refused") {
      refusals.push(outcome.reason);
    } else if (outcome.kind === "regenerated") {
      regenerated.push({ row: row.name, files: outcome.files });
      drift.push(...outcome.drift);
      for (const file of outcome.files) {
        pass.staged.add(file);
        pass.restaged.add(file);
      }
    }
  }
  return { regenerated, drift, refusals };
}

/** The hooks that run the staged pass. */
export type StagedHook = Exclude<GeneratedFileHook, "post-commit">;

/**
 * Why a staged-pass hook exits refused. Git writes a merge commit's tree before its pre-merge-commit hook runs, so a
 * file that hook restages would miss the merge commit: the merge stops with it staged, and `git commit` finishes it.
 */
export function hookRefusals(hook: StagedHook, result: GeneratedSyncResult): readonly string[] {
  const restaged = result.regenerated.flatMap(({ files }) => files);
  if (hook === "pre-commit" || restaged.length === 0) {
    return result.refusals;
  }
  return [
    ...result.refusals,
    `the merge is stopped with ${restaged.join(", ")} regenerated and staged, since the merge commit's tree was written before this hook. Run \`git commit\` to finish the merge with them.`,
  ];
}

/**
 * After a commit, reset each output the index still holds apart from HEAD when its working copy equals HEAD: a commit
 * with pathspecs restaged the output only in its temporary index, and the stale index entry would revert it next commit.
 */
export function restageCommittedOutputs(root: string, index: HookIndex = {}, rows: readonly GeneratedFileRow[] = GENERATED_FILES): string[] {
  const git = gitIn(root, index);
  const reset = heldOutputs(git, rows).filter((file) => git.status(["diff", "--quiet", "HEAD", "--", file]) === 0);
  for (const file of reset) {
    git.read(["reset", "--quiet", "HEAD", "--", file]);
  }
  return reset;
}
