// The writing-charter text rules as pure functions (string in, findings out), so every checker that
// applies `.claude/rules/writing.md` is unit-testable without a tree. Its importers are
// `tooling/src/doc/lib/due.ts` and `tooling/src/doc/ops/check.ts`.
//
// WHAT IS NOT PROSE: a frontmatter block, a fenced code block, an inline code span, a markdown link TARGET
// and an owner-voice section. Frontmatter is data (its `updated:` is the one sanctioned date), code and
// path literals quote the codebase exactly, a link target is a path, and the owner's own words are exempt
// from the plain style. They are blanked to spaces (newlines kept) so a finding still reports its real line.
import { blankText } from "@orb/kit/strings";

const FENCE_PATTERN = /^\s*(```|~~~)/u;
const FRONTMATTER_FENCE = "---";
const INLINE_CODE_PATTERN = /(?<!`)(`+)([\s\S]*?[^`])\1(?!`)/gu;
const OWNER_VOICE_OPEN = "<!-- owner-voice -->";
const OWNER_VOICE_CLOSE = "<!-- /owner-voice -->";
const MARKDOWN_LINK_PATTERN = /(?<!\[)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu;
/** The `(target)` half of a markdown link, matched on its own so `proseFindings` can blank it: an
 *  archived plan's folder carries a date in its path, and a path is not prose. */
const LINK_TARGET_PATTERN = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu;

/** The text rules a finding can name: the ids a consumer keys on, so a reworded label never orphans it. */
export const PROSE_RULE_IDS = ["date", "issue-number", "used-to", "retired", "was-believed", "inventory-count", "banned-word"] as const;
export type ProseRuleId = (typeof PROSE_RULE_IDS)[number];

interface ProseRule {
  readonly id: ProseRuleId;
  readonly label: string;
  readonly pattern: RegExp;
}

/** History markers and house slang the charter bans from prose (rules 1 and 4). Each pattern names what it catches. */
const HISTORY_RULES: readonly ProseRule[] = [
  { id: "date", label: "a date", pattern: /\b(?:19|20)\d{2}-\d{2}-\d{2}\b/u },
  { id: "issue-number", label: "an issue or PR number", pattern: /(?<![\w&/#])#\d+\b/u },
  { id: "used-to", label: '"used to"', pattern: /(?<!\b(?:is|are|be|been|being|get|gets|got)\s)\bused to\b/iu },
  { id: "retired", label: '"retired"', pattern: /\bretired\b/iu },
  { id: "was-believed", label: '"was believed"', pattern: /\bwas believed\b/iu },
];

/** Rule 2: an inventory count in prose — a number followed by one of the nouns the charter names. A
 *  budget ("under 200 lines") is a rule value, not an inventory, so `lines` is deliberately not here. */
const COUNT_RULE: ProseRule = {
  id: "inventory-count",
  label: "an inventory count",
  pattern: /\b\d[\d,]* (?:files|tests|rules|lessons|workers|gates|docs|documents)\b/iu,
};

/** The banned house words (`.claude/rules/writing.md` rule 4). A word the `AGENTS.md` glossary defines is
 *  allowed, so the glossary, not this list, decides what counts as house vocabulary. */
export const BANNED_INSTRUCTION_WORDS: readonly string[] = ["load-bearing", "belt", "fence", "arm", "lens", "receipt", "rung"];

/** The file with every non-prose region blanked in place. Line numbers survive. */
export function proseOnly(source: string): string {
  const out: string[] = [];
  let inFence = false;
  let inOwnerVoice = false;
  let inFrontmatter = source.startsWith(`${FRONTMATTER_FENCE}\n`);
  for (const [index, line] of source.split(/\r?\n/u).entries()) {
    if (inFrontmatter) {
      inFrontmatter = index === 0 || line !== FRONTMATTER_FENCE;
      out.push(blankText(line));
      continue;
    }
    // A marker quoted in code is a sample, not a section: an unclosed one would exempt the rest of the file.
    const spans = line.replace(INLINE_CODE_PATTERN, (match) => blankText(match));
    if (inOwnerVoice || (!inFence && spans.includes(OWNER_VOICE_OPEN))) {
      inOwnerVoice = !spans.includes(OWNER_VOICE_CLOSE);
      out.push(blankText(line));
      continue;
    }
    if (FENCE_PATTERN.test(line)) {
      inFence = !inFence;
      out.push(blankText(line));
      continue;
    }
    out.push(inFence ? blankText(line) : spans);
  }
  return out.join("\n");
}

/** The words the `AGENTS.md` "Glossary" table defines, lowercased. */
export function glossaryWords(claudeSource: string): ReadonlySet<string> {
  const words = new Set<string>();
  const start = claudeSource.search(/^## Glossary\s*$/mu);
  if (start < 0) {
    return words;
  }
  const section = claudeSource.slice(start).split(/\r?\n/u).slice(1);
  for (const line of section) {
    if (line.startsWith("## ")) {
      break;
    }
    const cell = /^\|\s*([^|]+?)\s*\|/u.exec(line)?.[1];
    if (cell !== undefined && cell !== "Word" && !/^-+$/u.test(cell)) {
      words.add(cell.toLowerCase());
    }
  }
  return words;
}

const BANNED_WORD_LABEL = "banned word";

/** The rule a finding's text (`what ("match")`, the part after `path:line: `) names, or null when it names none of these. */
export function proseRuleOf(text: string): ProseRuleId | null {
  if (text.startsWith(`${BANNED_WORD_LABEL} "`)) {
    return "banned-word";
  }
  return [...HISTORY_RULES, COUNT_RULE].find((rule) => text.startsWith(`${rule.label} (`))?.id ?? null;
}

function wordPattern(word: string): RegExp {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`\\b${escaped}(?:s|es)?\\b`, "iu");
}

/** Every history marker, inventory count and banned word in the prose of one file, as `path:line: what` strings. */
export function proseFindings(relPath: string, source: string, allowed: ReadonlySet<string>): readonly string[] {
  const banned = BANNED_INSTRUCTION_WORDS.filter((word) => !allowed.has(word)).map(
    (word): ProseRule => ({ id: "banned-word", label: `${BANNED_WORD_LABEL} "${word}"`, pattern: wordPattern(word) }),
  );
  const rules = [...HISTORY_RULES, COUNT_RULE, ...banned];
  const findings: string[] = [];
  proseOnly(source)
    .split(/\r?\n/u)
    .forEach((raw, index) => {
      const line = raw.replace(LINK_TARGET_PATTERN, (match) => `](${blankText(match.slice(2, -1))})`);
      for (const rule of rules) {
        const match = rule.pattern.exec(line);
        if (match !== null) {
          findings.push(`${relPath}:${index + 1}: ${rule.label} ("${match[0].trim()}")`);
        }
      }
    });
  return findings;
}

/** Relative markdown link targets (no scheme, no pure anchor), with any `#anchor` removed. */
export function markdownLinkTargets(source: string): readonly { readonly line: number; readonly target: string }[] {
  const targets: { line: number; target: string }[] = [];
  const masked = proseOnly(source).split(/\r?\n/u);
  masked.forEach((line, index) => {
    for (const match of line.matchAll(MARKDOWN_LINK_PATTERN)) {
      const raw = match[1] ?? "";
      if (raw.startsWith("#") || /^[a-z][a-z0-9+.-]*:/iu.test(raw)) {
        continue;
      }
      targets.push({ line: index + 1, target: raw.replace(/#.*/su, "") });
    }
  });
  return targets;
}

/** Top-level directories whose backticked paths must exist. Other spans (commands, globs, runtime
 *  artifacts under `reports/`, bare file names) are not repository paths. */
const REPO_PATH_ROOTS = ["packages/", "tooling/", "tests/", "docs/", "scripts/", ".claude/", ".github/"];
/** A span opening with one of these names a path relative to the file that holds it. */
const RELATIVE_PATH_PREFIXES = ["./", "../"];
const NOT_A_PATH = /[\s*<>{}$?…|,;()[\]"'=]|\.\.\./u;

/** Every path-shaped inline code span outside fenced blocks that opens with one of `prefixes`, with
 *  `:line` and `#anchor` suffixes and a trailing slash removed. */
function backtickedPaths(source: string, prefixes: readonly string[]): readonly { readonly line: number; readonly path: string }[] {
  const paths: { line: number; path: string }[] = [];
  let inFence = false;
  source.split(/\r?\n/u).forEach((line, index) => {
    if (FENCE_PATTERN.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) {
      return;
    }
    for (const match of line.matchAll(INLINE_CODE_PATTERN)) {
      const span = (match[2] ?? "")
        .trim()
        .replace(/^(.*?)(?::\d+(?:[-,:]\d+)*)?$/su, "$1")
        .replace(/#.*/su, "");
      if (NOT_A_PATH.test(span) || !prefixes.some((prefix) => span.startsWith(prefix))) {
        continue;
      }
      paths.push({ line: index + 1, path: span.replace(/\/$/u, "") });
    }
  });
  return paths;
}

/** Backticked repository-root paths (`docs/…`, `tooling/…`). */
export function backtickedRepoPaths(source: string): readonly { readonly line: number; readonly path: string }[] {
  return backtickedPaths(source, REPO_PATH_ROOTS);
}

/** Backticked paths relative to the file that holds them (`./…`, `../…`). */
export function backtickedRelativePaths(source: string): readonly { readonly line: number; readonly path: string }[] {
  return backtickedPaths(source, RELATIVE_PATH_PREFIXES);
}

/** Line count as an editor shows it: a trailing newline does not add a line. */
export function lineCount(source: string): number {
  if (source === "") {
    return 0;
  }
  return source.endsWith("\n") ? source.split(/\r?\n/u).length - 1 : source.split(/\r?\n/u).length;
}
