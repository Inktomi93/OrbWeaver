// The kind `pnpm unwired coverage` tags each unexecuted function and branch arm with: a heuristic over the source text
// at the entry's own position, never a parse. A tag sorts the report for judgement; it proves nothing about the code.

/** The kinds, in the order the report counts them; `other` is every entry no cue matched. */
export const UNEXECUTED_KINDS = ["setting", "fallback", "handler", "other"] as const;
export type UnexecutedKind = (typeof UNEXECUTED_KINDS)[number];

/** What each kind means, written into the report beside its counts. */
export const UNEXECUTED_KIND_MEANINGS = {
  setting: "a branch arm whose start line reads a member off a setting, preference, config, flag or env object: a branch behind a setting no run toggles",
  fallback: "a default, an else, a guard's early exit or a switch default: a fallback for a state no run reached",
  handler: "a function named or passed as an event handler or listener: a handler for an event no run emitted",
  other: "no cue matched",
} as const satisfies Record<UnexecutedKind, string>;

/** A source position as istanbul writes it: 1-based line, 0-based column. */
export interface SourcePoint {
  readonly line: number;
  readonly column: number;
}

/** An unexecuted function: its name, and where its declared name and its whole range start. */
export interface FunctionSite {
  readonly name: string;
  readonly decl: SourcePoint;
  readonly loc: SourcePoint;
}

/** An unexecuted branch arm: the branch's type and start, the arm's index and the arm's start when it has one. */
export interface BranchArmSite {
  readonly type: string;
  readonly start: SourcePoint;
  readonly arm: number;
  /** Null for an arm with no location, such as the implicit else of an `if`. */
  readonly armStart: SourcePoint | null;
}

const HANDLER_NAME = /^(?:on|handle)[A-Z0-9_$]|(?:Handler|Listener)$/u;
// The text just before a function passed to a subscription call, set as an `on…`/`handle…` member or prop.
const HANDLER_PREFIX =
  /(?:\.(?:on|once|addEventListener|addListener|subscribe|listen)\(\s*(?:[^()]*,\s*)?|\b(?:on|handle)[A-Z]\w*\s*(?:=\s*\{|[:=])\s*)(?:async\s*)?$/u;
// The words that name configuration a user or an operator sets, matched against the parts of an identifier a condition
// reads a member off. `options` and `opts` are left out: they name what a caller passes, which every call can vary.
const SETTING_WORDS: ReadonlySet<string> = new Set([
  "setting",
  "settings",
  "config",
  "configs",
  "pref",
  "prefs",
  "preference",
  "preferences",
  "flag",
  "flags",
  "feature",
  "features",
  "toggle",
  "toggles",
  "env",
]);
const IDENTIFIER = /[A-Za-z_$][\w$]*/gu;
// What follows an identifier a member is read off: `settings.x`, `prefs?.x`, `config[key]`, `process.env.X`.
const MEMBER_ACCESS = /^\s*(?:\?\.|\.|\[)/u;
// Camel and acronym boundaries, `userSettings` and `XMLConfig`, each split by a fixed-width match.
const CAMEL_BOUNDARY = /([a-z\d])([A-Z])/gu;
const ACRONYM_BOUNDARY = /([A-Z])([A-Z][a-z])/gu;
const WORD_SEPARATOR = /[\s_$]+/u;
// The converter starts an `if`'s first arm at the `if` itself, so the condition is skipped before the exit is looked for.
const GUARD_EXIT = /^(?:if\s*\(.*\)\s*)?\{?\s*(?:return|throw|continue|break)\b/su;
const SWITCH_DEFAULT = /^default\b/u;
// A guard's exit can sit on the line after its brace.
const GUARD_LINES = 2;

const lineAt = (lines: readonly string[], line: number): string => lines[line - 1] ?? "";
const textFrom = (lines: readonly string[], point: SourcePoint, count = 1): string =>
  [lineAt(lines, point.line).slice(point.column), ...Array.from({ length: count - 1 }, (_, index) => lineAt(lines, point.line + index + 1))].join("\n");

// Whether `text` reads a member off an identifier with a setting word among its camel or snake parts.
function readsSetting(text: string): boolean {
  return [...text.matchAll(IDENTIFIER)].some(
    ({ 0: receiver, index }) =>
      MEMBER_ACCESS.test(text.slice(index + receiver.length)) &&
      receiver
        .replace(CAMEL_BOUNDARY, "$1 $2")
        .replace(ACRONYM_BOUNDARY, "$1 $2")
        .split(WORD_SEPARATOR)
        .some((part) => SETTING_WORDS.has(part.toLowerCase())),
  );
}

/**
 * Tags an unexecuted function: `handler` when its name or the text before it names an event handler, else `other`.
 *
 * @param lines - the file's source, one entry per line.
 */
export function functionKind(lines: readonly string[], fn: FunctionSite): UnexecutedKind {
  if (HANDLER_NAME.test(fn.name)) {
    return "handler";
  }
  // vitest's mapped-back declared point can sit on the line before the range; the earlier point on one line wins.
  const column = fn.decl.line === fn.loc.line ? Math.min(fn.decl.column, fn.loc.column) : fn.loc.column;
  return HANDLER_PREFIX.test(lineAt(lines, fn.loc.line).slice(0, column).trimEnd()) ? "handler" : "other";
}

// The arms of each branch type that only run when the usual path did not: istanbul's arm order per type.
function isFallbackArm(lines: readonly string[], site: BranchArmSite): boolean {
  switch (site.type) {
    case "binary-expr":
      return site.arm > 0;
    case "default-arg":
      return true;
    case "cond-expr":
      return site.arm === 1;
    case "if":
      return site.arm === 1 || (site.armStart !== null && GUARD_EXIT.test(textFrom(lines, site.armStart, GUARD_LINES).trimStart()));
    case "switch":
      return site.armStart !== null && SWITCH_DEFAULT.test(textFrom(lines, site.armStart).trimStart());
    default:
      return false;
  }
}

/**
 * Tags an unexecuted branch arm: `setting` when the branch's start line reads a setting, else `fallback` for a
 * default, an else, a guard's exit or a switch default, else `other`.
 *
 * @param lines - the file's source, one entry per line.
 */
export function branchKind(lines: readonly string[], site: BranchArmSite): UnexecutedKind {
  if (readsSetting(textFrom(lines, site.start))) {
    return "setting";
  }
  return isFallbackArm(lines, site) ? "fallback" : "other";
}
