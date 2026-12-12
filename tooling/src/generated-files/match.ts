// Path matching for ./table.ts globs. Imports nothing but `node:path`, because the commit hook's fast path loads it on
// every commit before it knows whether any row applies.
import { matchesGlob } from "node:path";

const GLOB_SYNTAX = /[*?[{]/u;

// The literal directory part before a glob's first wildcard: a cheap refusal before `matchesGlob` compiles the pattern.
function literalPrefix(glob: string): string {
  const wildcard = glob.search(GLOB_SYNTAX);
  return wildcard === -1 ? glob : glob.slice(0, glob.lastIndexOf("/", wildcard) + 1);
}

/** The paths that match any of `globs`. */
export function matching(paths: Iterable<string>, globs: readonly string[]): string[] {
  const compiled = globs.map((glob) => ({ glob, prefix: literalPrefix(glob) }));
  return [...paths].filter((path) => compiled.some(({ glob, prefix }) => path.startsWith(prefix) && matchesGlob(path, glob)));
}

/** The globs as git pathspecs with glob magic, so `*` stops at a slash as it does in `matchesGlob`. */
export const pathspecs = (globs: readonly string[]): string[] => globs.map((glob) => `:(glob)${glob}`);

/** The paths in a `-z` git listing. */
export const nulList = (text: string): string[] => text.split("\0").filter((path) => path !== "");

/** The `git diff` arguments that list the paths a commit stages, both sides of a rename included. */
export const STAGED_PATHS_ARGS: readonly string[] = ["diff", "--cached", "--name-only", "--no-renames", "-z"];
