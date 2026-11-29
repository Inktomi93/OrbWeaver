// A fix hint for each writing-rule finding, for `item --check`. Pure: the finding is the string
// `floor/prose/prose-rules.ts` and `prose-references.ts` print (`path:line: label ("match")`), the source is the
// file it came from. Code spans are exempt from the writing rules, so a finding on a path or identifier gets the
// backtick fix first. A finding's rule comes from the checker that wrote it (`proseRuleOf`, `referenceRuleOf`), and
// each rule id has one hint, so a rule added to a checker fails `tsc` here until it gets its hint.
import type { ReferenceRuleId } from "../../floor/prose/prose-references.ts";
import { referenceRuleOf } from "../../floor/prose/prose-references.ts";
import type { ProseRuleId } from "../../floor/prose/prose-rules.ts";
import { proseRuleOf } from "../../floor/prose/prose-rules.ts";

const FINDING_RE = /^(.*?):(\d+): (.*)$/u;
const MATCH_RE = /\("(.*)"\)$/u;
/** Characters that make a whitespace-delimited token a path or an identifier rather than a word. */
const IDENTIFIER_RE = /[/._:#@=<>]|[a-z][A-Z]/u;
const LEADING_WRAPPERS_RE = /^[("'[]+/u;
/** Closing punctuation trimmed off the end by a loop: a `+` quantifier before `$` backtracks quadratically. */
const TRAILING_WRAPPERS = ")\"'],.;:!?";

const HISTORY_HINT = "state the rule in the present tense, with no history";
const MISSING_PATH_HINT = "fix the path, or drop the backticks when the text is not a repository path";

/** The fix for each rule a text checker can report. */
export const RULE_HINTS: Readonly<Record<ProseRuleId | ReferenceRuleId, string>> = {
  date: "drop the date (git holds history)",
  "issue-number": "drop the number and say what the work is",
  "used-to": HISTORY_HINT,
  retired: HISTORY_HINT,
  "was-believed": HISTORY_HINT,
  "inventory-count": "name the file that owns the value instead of counting",
  "banned-word": "write evidence, case, review, guard, step, control or boundary instead",
  "link-target-missing": MISSING_PATH_HINT,
  "path-missing": MISSING_PATH_HINT,
};

/** The whitespace-delimited token around the first `match` in `line`, with its wrapping punctuation removed. */
function tokenAround(line: string, match: string): string | null {
  const at = line.toLowerCase().indexOf(match.toLowerCase());
  if (at < 0) {
    return null;
  }
  let start = at;
  while (start > 0 && !/\s/u.test(line.charAt(start - 1))) {
    start -= 1;
  }
  let end = at + match.length;
  while (end < line.length && !/\s/u.test(line.charAt(end))) {
    end += 1;
  }
  while (end > start && TRAILING_WRAPPERS.includes(line.charAt(end - 1))) {
    end -= 1;
  }
  return line.slice(start, end).replace(LEADING_WRAPPERS_RE, "");
}

/** `finding` with its fix hint appended. A finding with no hint to give (a structural finding that already names its
 *  command) comes back unchanged. */
export function withFixHint(finding: string, source: string): string {
  const parts = FINDING_RE.exec(finding);
  const label = parts?.[3];
  const rule = label === undefined ? null : (proseRuleOf(label) ?? referenceRuleOf(label));
  if (parts === null || label === undefined || rule === null) {
    return finding;
  }
  const hint = RULE_HINTS[rule];
  const match = MATCH_RE.exec(label)?.[1] ?? "";
  const line = source.split(/\r?\n/u)[Number(parts[2]) - 1] ?? "";
  const token = match === "" ? null : tokenAround(line, match);
  const quoted =
    token !== null && token.toLowerCase() !== match.toLowerCase() && IDENTIFIER_RE.test(token)
      ? `"${token}" is a path or identifier: quote it in backticks, since code spans are exempt. Otherwise ${hint}`
      : hint;
  return `${finding} — fix: ${quoted}`;
}
