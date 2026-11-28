// A fix hint for each writing-rule finding, for `item --check`. Pure: the finding is the string
// `floor/prose/prose-rules.ts` and `prose-references.ts` print (`path:line: label ("match")`), the source is the
// file it came from. Code spans are exempt from the writing rules, so a finding on a path or identifier gets the
// backtick fix first.

const FINDING_RE = /^(.*?):(\d+): (.*)$/u;
const MATCH_RE = /\("(.*)"\)$/u;
/** Characters that make a whitespace-delimited token a path or an identifier rather than a word. */
const IDENTIFIER_RE = /[/._:#@=<>]|[a-z][A-Z]/u;
const LEADING_WRAPPERS_RE = /^[("'[]+/u;
/** Closing punctuation trimmed off the end by a loop: a `+` quantifier before `$` backtracks quadratically. */
const TRAILING_WRAPPERS = ")\"'],.;:!?";

const RULE_HINTS: readonly { readonly label: RegExp; readonly hint: string }[] = [
  { label: /^a date\b/u, hint: "drop the date (git holds history)" },
  { label: /^an issue or PR number\b/u, hint: "drop the number and say what the work is" },
  { label: /^"(?:used to|retired|was believed)"/u, hint: "state the rule in the present tense, with no history" },
  { label: /^an inventory count\b/u, hint: "name the file that owns the value instead of counting" },
  { label: /^banned word\b/u, hint: "write evidence, case, review, guard, step, control or boundary instead" },
  { label: /^(?:link target|path) does not exist\b/u, hint: "fix the path, or drop the backticks when the text is not a repository path" },
];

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
  const rule = label === undefined ? undefined : RULE_HINTS.find((candidate) => candidate.label.test(label));
  if (parts === null || label === undefined || rule === undefined) {
    return finding;
  }
  const match = MATCH_RE.exec(label)?.[1] ?? "";
  const line = source.split(/\r?\n/u)[Number(parts[2]) - 1] ?? "";
  const token = match === "" ? null : tokenAround(line, match);
  const quoted =
    token !== null && token.toLowerCase() !== match.toLowerCase() && IDENTIFIER_RE.test(token)
      ? `"${token}" is a path or identifier: quote it in backticks, since code spans are exempt. Otherwise ${rule.hint}`
      : rule.hint;
  return `${finding} — fix: ${quoted}`;
}
