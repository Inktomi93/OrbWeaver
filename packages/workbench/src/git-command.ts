// The `git` command inside the bash child (D365). status, diff, add and restore run here, against /work and an index
// this process keeps in memory; commit, log, branch and checkout ask the host, which owns the session's history and
// re-checks the agent's grant first. The index starts as the head the run was seeded with.
//
// SECURITY: the local subcommands read and write only /work, as the built-ins do, so they ask for no grant. Everything
// that reaches the history crosses to the host, and the host validates what it receives as untrusted input.
import type { Command, ExecResult, InMemoryFs } from "just-bash";
import { defineCommand } from "just-bash";
import { GIT_NO_OP_FLAGS, GIT_SUBCOMMANDS } from "./contract/index.ts";
import type { FileEntry } from "./protocol.ts";

// The flags a subcommand takes and ignores; none for any other subcommand.
const noOpFlags = (subcommand: string | undefined): readonly string[] => Object.entries(GIT_NO_OP_FLAGS).find(([name]) => name === subcommand)?.[1] ?? [];

/** What the child asks the host for one host-side subcommand, and what comes back. */
type AskHostGit = (args: readonly string[], files?: readonly FileEntry[]) => Promise<ExecResult & { readonly files?: readonly FileEntry[] }>;

interface GitDeps {
  readonly work: InMemoryFs;
  /** The regular files under /work now, by workspace path. */
  readonly workFiles: () => Promise<FileEntry[]>;
  readonly askHost: AskHostGit;
  readonly head: readonly FileEntry[];
}

const WORK_ROOT = "/work";
const USAGE_EXIT = 2;
const NUL = 0;

type Files = Map<string, Uint8Array>;

const ok = (stdout: string): ExecResult => ({ stdout, stderr: "", exitCode: 0 });
const fail = (text: string, exitCode = 1): ExecResult => ({ stdout: "", stderr: `git: ${text}\n`, exitCode });

function sameBytes(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  return a !== undefined && b !== undefined && Buffer.compare(a, b) === 0;
}

function changedPaths(from: Files, to: Files): string[] {
  return [...new Set([...from.keys(), ...to.keys()])].filter((path) => !sameBytes(from.get(path), to.get(path))).sort();
}

const lines = (bytes: Uint8Array): string[] => {
  const text = Buffer.from(bytes).toString("utf8");
  const split = text.split("\n");
  return text.endsWith("\n") ? split.slice(0, -1) : split;
};

// A whole-file hunk per changed file; `diff -u` over two files gives a finer one.
function fileDiff(path: string, before: Uint8Array | undefined, after: Uint8Array | undefined): string {
  const header = `diff --git a/${path} b/${path}\n--- ${before === undefined ? "/dev/null" : `a/${path}`}\n+++ ${after === undefined ? "/dev/null" : `b/${path}`}\n`;
  if ((before?.includes(NUL) ?? false) || (after?.includes(NUL) ?? false)) {
    return `${header}Binary files differ\n`;
  }
  const old = before === undefined ? [] : lines(before);
  const next = after === undefined ? [] : lines(after);
  const hunk = `@@ -${old.length === 0 ? 0 : 1},${old.length} +${next.length === 0 ? 0 : 1},${next.length} @@\n`;
  return `${header}${hunk}${old.map((line) => `-${line}\n`).join("")}${next.map((line) => `+${line}\n`).join("")}`;
}

// One side of a porcelain status code: what changed from `from` to `to` at `path`.
function changeCode(from: Files, to: Files, path: string): string {
  if (sameBytes(from.get(path), to.get(path))) {
    return " ";
  }
  if (!from.has(path)) {
    return "A";
  }
  return to.has(path) ? "M" : "D";
}

// The porcelain v1 row for one path, or undefined for a clean one.
function statusRow(head: Files, index: Files, work: Files, path: string): string | undefined {
  if (!(head.has(path) || index.has(path))) {
    return `?? ${path}`;
  }
  const staged = changeCode(head, index, path);
  const unstaged = index.has(path) ? changeCode(index, work, path) : " ";
  return staged === " " && unstaged === " " ? undefined : `${staged}${unstaged} ${path}`;
}

// Set or drop one entry: an absent file is a deletion.
function put(files: Files, path: string, bytes: Uint8Array | undefined): void {
  if (bytes === undefined) {
    files.delete(path);
  } else {
    files.set(path, bytes);
  }
}

/** The `git` custom command for one run. Its index and head live as long as the run. */
export function gitCommand(deps: GitDeps): Command {
  let head: Files = new Map(deps.head);
  let index: Files = new Map(deps.head);

  const current = async (): Promise<Files> => new Map(await deps.workFiles());

  // A pathspec names a file or a directory under /work, relative to the shell's working directory.
  const matching = (cwd: string, spec: string, known: Iterable<string>): string[] | undefined => {
    const absolute = spec.startsWith("/") ? spec : `${cwd}/${spec}`;
    const parts: string[] = [];
    for (const part of absolute.split("/")) {
      if (part === "..") {
        parts.pop();
      } else if (part !== "" && part !== ".") {
        parts.push(part);
      }
    }
    const resolved = `/${parts.join("/")}`;
    if (resolved !== WORK_ROOT && !resolved.startsWith(`${WORK_ROOT}/`)) {
      return undefined;
    }
    const relative = resolved.slice(WORK_ROOT.length + 1);
    return [...known].filter((path) => relative === "" || path === relative || path.startsWith(`${relative}/`));
  };

  const status = async (): Promise<ExecResult> => {
    const work = await current();
    const paths = [...new Set([...head.keys(), ...index.keys(), ...work.keys()])].sort();
    return ok(
      paths
        .flatMap((path) => statusRow(head, index, work, path) ?? [])
        .map((row) => `${row}\n`)
        .join(""),
    );
  };

  const diff = async (args: readonly string[]): Promise<ExecResult> => {
    const staged = args[0] === "--staged" || args[0] === "--cached";
    if (args.length > (staged ? 1 : 0)) {
      return fail("usage: git diff [--staged]", USAGE_EXIT);
    }
    const [from, to] = staged ? [head, index] : [index, await current()];
    // An untracked file is not in the index, so the work-tree diff leaves it to `git status`.
    const paths = changedPaths(from, to).filter((path) => staged || index.has(path));
    return ok(paths.map((path) => fileDiff(path, from.get(path), to.get(path))).join(""));
  };

  const add = async (args: readonly string[], cwd: string): Promise<ExecResult> => {
    if (args.length === 0) {
      return fail("usage: git add <pathspec>... | git add -A", USAGE_EXIT);
    }
    const work = await current();
    const next = new Map(index);
    for (const spec of args) {
      const paths = matching(cwd, spec === "-A" ? WORK_ROOT : spec, new Set([...work.keys(), ...index.keys()]));
      if (paths === undefined || paths.length === 0) {
        return fail(`pathspec '${spec}' did not match any files`);
      }
      for (const path of paths) {
        put(next, path, work.get(path));
      }
    }
    index = next;
    return ok("");
  };

  // `--staged` resets the index entry; a plain restore rewrites the /work file from the index.
  const restorePath = async (path: string, bytes: Uint8Array | undefined, staged: boolean): Promise<void> => {
    if (staged) {
      put(index, path, bytes);
    } else if (bytes === undefined) {
      await deps.work.rm(`/${path}`, { force: true });
    } else {
      await deps.work.writeFile(`/${path}`, bytes);
    }
  };

  const restore = async (args: readonly string[], cwd: string): Promise<ExecResult> => {
    const staged = args[0] === "--staged";
    const specs = staged ? args.slice(1) : args;
    if (specs.length === 0) {
      return fail("usage: git restore [--staged] <pathspec>...", USAGE_EXIT);
    }
    const source = staged ? head : index;
    const known = new Set([...source.keys(), ...index.keys()]);
    for (const spec of specs) {
      const paths = matching(cwd, spec, known);
      if (paths === undefined || paths.length === 0) {
        return fail(`pathspec '${spec}' did not match any file known to git`);
      }
      for (const path of paths) {
        await restorePath(path, source.get(path), staged);
      }
    }
    return ok("");
  };

  const commit = async (args: readonly string[]): Promise<ExecResult> => {
    const message = args[0] === "-m" ? args[1] : undefined;
    if (message === undefined || message.trim() === "" || args.length !== 2) {
      return fail('usage: git commit -m "<message>"', USAGE_EXIT);
    }
    if (changedPaths(head, index).length === 0) {
      return fail("nothing to commit (stage changes with git add)");
    }
    const staged = new Map(index);
    const result = await deps.askHost(["commit", message], [...staged]);
    if (result.exitCode === 0) {
      head = staged;
    }
    return result;
  };

  const checkout = async (args: readonly string[]): Promise<ExecResult> => {
    if (args.length !== 1) {
      return fail("usage: git checkout <snapshot-id | session-name>", USAGE_EXIT);
    }
    const { files, ...result } = await deps.askHost(["checkout", ...args]);
    if (result.exitCode !== 0 || files === undefined) {
      return result;
    }
    for (const entry of await deps.work.readdir("/")) {
      await deps.work.rm(`/${entry}`, { recursive: true, force: true });
    }
    for (const [path, bytes] of files) {
      await deps.work.writeFile(`/${path}`, bytes);
    }
    head = new Map(files);
    index = new Map(files);
    return result;
  };

  return defineCommand("git", async (args, ctx) => {
    const [subcommand, ...given] = args;
    const ignored = noOpFlags(subcommand);
    const rest = given.filter((arg) => !ignored.includes(arg));
    switch (subcommand ?? "") {
      case "status":
        return rest.length === 0 ? await status() : fail("usage: git status", USAGE_EXIT);
      case "diff":
        return await diff(rest);
      case "add":
        return await add(rest, ctx.cwd);
      case "restore":
        return await restore(rest, ctx.cwd);
      case "commit":
        return await commit(rest);
      case "checkout":
        return await checkout(rest);
      case "log":
      case "branch":
        return await deps.askHost([...args.slice(0, 1), ...rest]);
      default:
        return fail(`usage: git <${GIT_SUBCOMMANDS.join(" | ")}> [args]`, USAGE_EXIT);
    }
  });
}
