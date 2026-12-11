// The real files a rule-scope assertion names, found from the tracked tree so a move fails the assertion loudly instead
// of leaving it to judge a path no file holds: a glob still resolves a level for a deleted file, so a stale path passes
// or fails for the wrong reason.
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "../..");

const git = (args: readonly string[]): string => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });

/** The path, when it is a tracked file. A probe path that names no real file is a glob claim and does not come here. */
export function trackedFile(path: string): string {
  const listed = git(["ls-files", "--", path]).trim();
  if (listed !== path) {
    throw new Error(`the scope assertion names ${path}, which no tracked file is: find the file the rule guards from the code`);
  }
  return path;
}

// A probe path names a glob, not a file: a `probe` directory, stem or stem prefix, such as a rule name followed by `-probe`.
const PROBE = /(^|[/-])probe([/.-]|$)/u;

/** A rule-scope assertion's path: a probe path as written, any other path only when it is a tracked file. */
export function scopePath(path: string): string {
  return PROBE.test(path) ? path : trackedFile(path);
}

/** The one tracked source under `under` that declares the top-level export `name`. */
export function declaringFile(name: string, under: string): string {
  // `git grep` answers 1 when nothing matches, which is the zero this function reports, not a failure to search.
  const grep = spawnSync("git", ["grep", "-l", "-E", `^export (async )?(function|const|class) ${name}\\b`, "--", `${under}/*.ts`, `${under}/*.tsx`], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (grep.status !== 0 && grep.status !== 1) {
    throw new Error(`git grep failed: ${grep.stderr}`);
  }
  const found = grep.stdout.split("\n").filter((line) => line.length > 0);
  const [only] = found;
  if (only === undefined || found.length > 1) {
    throw new Error(`expected one tracked file under ${under} to declare ${name}, found ${String(found.length)}: ${found.join(", ")}`);
  }
  return only;
}
