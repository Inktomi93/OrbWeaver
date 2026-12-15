// THE ONE GIT DOOR for tooling and test support: every git spawn names its repository root and drops the
// `GIT_*` namespace a git hook exports to its children (`GIT_DIR`, `GIT_INDEX_FILE`, `GIT_WORK_TREE`), so a
// command aimed at a planted repository never lands in the checkout running the hook. No lint rule
// refuses a git spawn that bypasses this module.
import type { RunNicedSyncOptions, RunNicedSyncResult } from "../process/proc.ts";
import { execNicedSyncBuffer, runNicedSync, spawnNiced } from "../process/proc.ts";
import { inheritedProcessEnv } from "../process/process-env.ts";

/** Read-only git commands take `--no-optional-locks`, so a concurrent read never contends for the index lock. */
export const GIT_READ_PREFIX: readonly string[] = ["--no-optional-locks"];

/** The environment a git child starts from: everything but the `GIT_*` namespace. */
export function repoGitEnvironment(environment: NodeJS.ProcessEnv = inheritedProcessEnv()): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(environment).filter(([name]) => !name.startsWith("GIT_")));
}

export interface RunGitOptions extends Pick<RunNicedSyncOptions, "stdio" | "maxBuffer" | "timeout" | "input"> {
  /** The environment to start from before the `GIT_*` namespace is dropped; the process environment by default. */
  readonly env?: NodeJS.ProcessEnv;
  /** Keys added AFTER the drop: a temporary `GIT_INDEX_FILE`, a fixture's `GIT_CONFIG_GLOBAL`. Every git
   *  variable a caller wants is spelled here on purpose, never inherited by accident. */
  readonly extra?: Readonly<Record<string, string>>;
}

/** The capture ceiling a git read takes unless its caller names one: a listing of every tracked path is past node's
 *  default ceiling, and a child past the ceiling is killed, not truncated ({@link RunNicedSyncOptions}). */
const GIT_CAPTURE_BYTES = 67_108_864;

/** Run git on `root`; never throws on a non-zero status (the caller judges). */
export function runGit(root: string, args: readonly string[], opts: RunGitOptions = {}): RunNicedSyncResult {
  const env = { ...repoGitEnvironment(opts.env), ...opts.extra };
  return runNicedSync("git", args, {
    cwd: root,
    env,
    ...(opts.stdio === undefined ? {} : { stdio: opts.stdio }),
    ...(opts.input === undefined ? {} : { input: opts.input }),
    maxBuffer: opts.maxBuffer ?? GIT_CAPTURE_BYTES,
    ...(opts.timeout === undefined ? {} : { timeout: opts.timeout }),
  });
}

/** Run git on `root` and return its stdout; a non-zero status THROWS with the child's stderr folded in. */
export function execGit(root: string, args: readonly string[], opts: RunGitOptions = {}): string {
  const result = runGit(root, args, opts);
  if (result.status !== 0) {
    const said = result.stderr.trim();
    throw new Error(`git ${args[0] ?? ""} failed (${result.errorCode ?? `exit ${String(result.status)}`})${said === "" ? "" : `: ${said}`}`);
  }
  return result.stdout;
}

/** {@link execGit} without blocking: git on `root` through the async niced door, from the environment with the `GIT_*`
 *  namespace dropped, plus `extra`. A non-zero status, or the timeout, THROWS with the child's stderr folded in.
 *  @param timeoutMs - the wall-clock ceiling; a blame of a large file with `-M -C` runs long. */
export async function execGitAsync(
  root: string,
  args: readonly string[],
  opts: Pick<RunGitOptions, "env" | "extra"> & { readonly timeoutMs: number },
): Promise<string> {
  const result = await spawnNiced("git", args, {
    cwd: root,
    baseEnv: repoGitEnvironment(opts.env),
    ...(opts.extra === undefined ? {} : { env: opts.extra }),
    timeoutMs: opts.timeoutMs,
  });
  if (result.code !== 0) {
    const said = result.stderr.trim();
    throw new Error(`git ${args[0] ?? ""} failed (${result.timedOut ? "timed out" : `exit ${String(result.code)}`})${said === "" ? "" : `: ${said}`}`);
  }
  return result.stdout;
}

// `git cat-file --batch` prints each object after this mark and its request's index, so the split needs no byte counts.
const BLOB_MARK = /^@@B (\d+)$/mu;
const BLOB_FORMAT = "--batch=@@B %(rest)";

/** Each object's text with its index in `objects` (`rev:path` names), read `chunk` objects to a `git cat-file` batch. An
 *  object git cannot find prints an unmarked `missing` line into the text before it, so ask only for objects that exist. */
export function* catBlobs(
  root: string,
  objects: readonly string[],
  { chunk, maxBuffer }: { readonly chunk: number; readonly maxBuffer: number },
): Generator<readonly [number, string]> {
  for (let start = 0; start < objects.length; start += chunk) {
    const input = objects
      .slice(start, start + chunk)
      .map((object, at) => `${object} ${String(start + at)}\n`)
      .join("");
    const parts = execGit(root, ["cat-file", BLOB_FORMAT], { input, maxBuffer }).split(BLOB_MARK);
    for (let at = 1; at < parts.length; at += 2) {
      yield [Number(parts[at]), parts[at + 1] ?? ""];
    }
  }
}

/** Read raw Git output without decoding binary blobs; preserve the same repository and environment fence. */
export function execGitBytes(root: string, args: readonly string[], opts: Pick<RunGitOptions, "env" | "extra" | "maxBuffer"> = {}): Buffer {
  return execNicedSyncBuffer("git", args, {
    cwd: root,
    env: { ...repoGitEnvironment(opts.env), ...opts.extra },
    ...(opts.maxBuffer === undefined ? {} : { maxBuffer: opts.maxBuffer }),
  });
}
