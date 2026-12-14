// The path cites a planned move rewrites in text: a comment, a string literal's content or a Markdown file. A cite is a
// rooted path, a `./` or `../` path, or a partial path such as `graph/dom.ts` or a bare file name, which names the
// tracked file that ends in it (the cite grammar in `.claude/rules/comments.md`). A partial cite follows a move only
// when exactly one file of the tree ends in it, so it cannot have meant another file; it takes as many trailing
// segments of the new path as it had, and a bare name changes only when the move renames the file.

/** One planned move's paths, both relative to the target. */
export type Move = readonly [from: string, to: string];

/** Where the cites sit: the file's path now and after the moves, and the partial cites the moves rewrite. */
export interface CiteContext {
  readonly plan: ReadonlyMap<string, string>;
  readonly file: string;
  readonly moved: string;
  readonly partials: ReadonlyMap<string, string>;
}

// A path cite in text: a rooted path and a relative one, each bounded by characters no path holds. A trailing full stop
// ends the sentence, not the path. A quoted path is an example and cites nothing (`.claude/rules/comments.md`).
const PATH_CHAR = String.raw`[\w@./-]`;
const CITE_START = String.raw`(?<![\w@./*"'-])`;
const CITE_END = String.raw`(?![\w@/-]|\.[\w@-])`;
const RELATIVE_CITE = new RegExp(String.raw`${CITE_START}\.\.?/${PATH_CHAR}*[\w@-]`, "gu");

/** The directory part of a target-relative path; empty at the root. */
export function dirOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

/** POSIX join and normalize over target-relative paths; a climb above the target root keeps its `..` segments. */
export function resolvePath(dir: string, relative: string): string {
  const parts: string[] = [];
  for (const segment of [...dir.split("/"), ...relative.split("/")]) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === ".." && parts.length > 0 && parts.at(-1) !== "..") {
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.join("/");
}

/** The relative spelling of `to` from the directory `fromDir`, `./` first when it climbs nothing. */
export function relativeSpecifier(fromDir: string, to: string): string {
  const from = fromDir === "" ? [] : fromDir.split("/");
  const target = to.split("/");
  let shared = 0;
  while (shared < from.length && shared < target.length - 1 && from[shared] === target[shared]) {
    shared += 1;
  }
  const climb = from.slice(shared).map(() => "..");
  const path = [...climb, ...target.slice(shared)].join("/");
  return climb.length === 0 ? `./${path}` : path;
}

const tail = (path: string, segments: number): string => path.split("/").slice(-segments).join("/");

/**
 * Each partial cite of a moved file that names it alone in `paths`, the tree's files, with the spelling it takes after
 * the move: as many trailing segments of the new path. A suffix the move leaves unchanged is not listed.
 */
export function partialCites(moves: readonly Move[], paths: readonly string[]): ReadonlyMap<string, string> {
  const partials = new Map<string, string>();
  for (const [from, to] of moves) {
    const segments = from.split("/").length;
    for (let kept = 1; kept < segments; kept += 1) {
      const old = tail(from, kept);
      const next = tail(to, kept);
      const owners = paths.filter((path) => path === old || path.endsWith(`/${old}`));
      if (next !== old && owners.length === 1 && owners[0] === from) {
        partials.set(old, next);
      }
    }
  }
  return partials;
}

const escapeRegExp = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\/]/gu, String.raw`\$&`);

/** `text` with each cite of a moved file, and each relative cite from a moved file, spelled for the post-move tree. */
export function recite(text: string, { plan, file, moved, partials }: CiteContext): string {
  const relative = text.replaceAll(RELATIVE_CITE, (cite) => {
    const target = resolvePath(dirOf(file), cite);
    const next = plan.get(target) ?? target;
    return next === target && moved === file ? cite : relativeSpecifier(dirOf(moved), next);
  });
  // One pass over every rooted and partial cite, the longest first, so a rewritten cite is never read again; a rooted
  // or partial cite never follows a path character, so the relative cites above hold none.
  const spelled = new Map([...partials, ...plan]);
  if (spelled.size === 0) {
    return relative;
  }
  const alternatives = [...spelled.keys()].toSorted((a, b) => b.length - a.length).map(escapeRegExp);
  const cites = new RegExp(`${CITE_START}(?:${alternatives.join("|")})${CITE_END}`, "gu");
  return relative.replaceAll(cites, (found) => spelled.get(found) ?? found);
}

/** A string literal's content with a rooted path of a moved file, whole or leading a `:line` or `#anchor`, repointed. */
export function respellPath(content: string, plan: ReadonlyMap<string, string>): string {
  for (const [from, to] of plan) {
    if (content === from || content.startsWith(`${from}:`) || content.startsWith(`${from}#`)) {
      return `${to}${content.slice(from.length)}`;
    }
  }
  return content;
}
