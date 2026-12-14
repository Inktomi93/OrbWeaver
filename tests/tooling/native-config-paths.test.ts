// Every path the dependency-cruiser config names still names something. A moved or deleted file leaves its row or rule
// silent rather than failing, so a guard keyed on the old path stops judging anything and nothing says so.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import type { IForbiddenRuleType } from "dependency-cruiser";
import ts from "typescript";
import config, { ADMISSIONS } from "../../.dependency-cruiser.ts";
import { readMember } from "../../tooling/src/floor/instrument/member.ts";
import { DOMAIN_PLACEMENT_RULE } from "../../tooling/src/floor/shared-facts/domain-tiers.ts";

const FORBIDDEN: readonly IForbiddenRuleType[] = config.forbidden;

const TRACKED: readonly string[] = execFileSync("git", ["ls-files"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  .split("\n")
  .filter(Boolean);
// A folder-scope rule names folders: every directory that holds a tracked file.
const TRACKED_FOLDERS: readonly string[] = [
  ...new Set(
    TRACKED.flatMap((path) => {
      const parts = path.split("/");
      return parts.slice(1).map((_, at) => parts.slice(0, at + 1).join("/"));
    }),
  ),
];

// Build output exists only after a build, so a rule naming it is outside this check.
const BUILD_OUTPUT = "/dist/";
// A `$1` reaches back into the `from` match, so the pattern is only a path once a dependency has bound it.
const BACKREFERENCE = /\$\d/u;
// A `to` pattern that names a module specifier, not a tracked file: an npm package path, a Node builtin or a sandbox scheme.
const MODULE_SPECIFIER = /node_modules|node:|^\^(?:codemod:|@jitl\/)/u;
// Rules whose subject file does not exist yet; native-package-test-mirror.test.ts plants one to prove the rule judges it.
// The placement rule's subject is a domain folder no DOMAIN_TIERS row places, which the tree never holds at rest;
// native-domain-tiers.test.ts plants one. A cake's placed rule names only a child no band places, which
// native-cake-tables.test.ts plants.
const PLANTED_ONLY: ReadonlySet<string | undefined> = new Set([
  ...FORBIDDEN.map(({ name }) => name).filter((name) => name?.endsWith("-child-placed")),
  "tests-client-type-contracts-tier-doors",
  "tests-server-type-contracts-tier-doors",
  DOMAIN_PLACEMENT_RULE,
  // native-domain-codecs.test.ts plants the entity folder and the misplaced codec folder these refuse.
  "serde-spine-holds-only-lib",
  "serde-spine-imports-only-lib",
  "server-codec-only-in-a-domain",
]);
// The ports tier rules name a ports file for every placed domain folder, ahead of the folder's first ports file;
// native-domain-tiers.test.ts plants them to prove the rules judge them. A domain tier rule's `from` side names the
// tracked domain rows, so only a pattern that starts in the ports tier is skipped.
const PLANTED_TIER = "^packages/server/src/ports/";

// A dead pattern or alternative the config keeps on purpose, each with the reason, keyed `<rule> <path|pathNot>: <text>`.
const KEPT_DEAD: ReadonlyMap<string, string> = new Map(
  (
    [
      {
        rules: [
          ["browser-tests-no-server-runtime", "path"],
          ["node-tests-no-browser-helpers", "path"],
          ["node-test-side-no-browser-helpers", "path"],
          ["node-tests-closed-test-side-imports", "pathNot"],
          ["browser-mounts-no-node-or-server", "path"],
          ["browser-mounts-closed-imports", "path"],
        ],
        dead: "scripts",
        why: "no scripts/ file is a .tsx today; one that appears is a browser mount like a tests/ one",
      },
      {
        rules: [
          ["playwright-runner-no-env-loader", "pathNot"],
          ["not-to-test", "path"],
          ["not-to-dev-dep", "pathNot"],
          ["repo-packages-below-tooling", "pathNot"],
          ["repo-tooling-below-tests-support", "pathNot"],
          ["repo-tests-support-below-scripts", "pathNot"],
        ],
        dead: "\\.suite\\.corpus\\.int\\.test\\.ts",
        why: "a test kind tooling/src/floor/testing/test-kinds.ts declares and Spine-Testing.md names, with no suite written yet",
      },
      {
        rules: [
          ["inference-sibling-door", "pathNot"],
          ["inference-loose-file-sibling-door", "pathNot"],
        ],
        dead: "roles",
        why: "roles is the top inference tier, so no sibling imports it and it has no front door",
      },
      {
        rules: [["credential-firewall-openrouter-not-agent-sdk", "path"]],
        dead: "/",
        why: "an OpenRouter directory keeps its modules in scope on a move; today OpenRouter modules are files",
      },
      {
        rules: [["package-subpath-crossing", "path"]],
        dead: "packages/server/src/(?!(?:primitives|foundation|infra|ports|domain|transport|entry)/)[^/]+/",
        why: "catches a server area no tier names; the tree has none",
      },
    ] as const
  ).flatMap(({ rules, dead, why }) => rules.map(([rule, key]) => [`${rule} ${key}: ${dead}`, why] as const)),
);
// An identifier-shaped name in a reason's head: a constant, or a camelCase or PascalCase symbol.
const SYMBOL = /^(?:[A-Z][A-Z0-9_]+|[a-z]+[A-Z][\w$]*|[A-Z][a-z]+[A-Z][\w$]*)$/u;

function names(entry: string): boolean {
  if (entry.startsWith("^") || entry.endsWith("$")) {
    const pattern = new RegExp(entry, "u");
    return TRACKED.some((path) => pattern.test(path));
  }
  return TRACKED.some((path) => path === entry || path.startsWith(`${entry}/`));
}

// Rules repeat one pattern, so each is judged once per set of paths.
const MATCHED = new Map<readonly string[], Map<string, boolean>>();

function matchesTracked(pattern: string, paths: readonly string[]): boolean {
  const cache = MATCHED.getOrInsertComputed(paths, () => new Map<string, boolean>());
  const known = cache.get(pattern);
  if (known !== undefined) {
    return known;
  }
  const regex = new RegExp(pattern, "u");
  const matched = paths.some((path) => regex.test(path));
  cache.set(pattern, matched);
  return matched;
}

interface Group {
  readonly start: number;
  readonly end: number;
  // The pattern text of each top-level alternative inside the group; the whole pattern is one implicit group.
  readonly branches: readonly string[];
}

interface Token {
  readonly kind: "open" | "close" | "bar";
  readonly at: number;
  // An `open` that is a lookaround, which holds a condition and not a list of paths.
  readonly lookaround: boolean;
}

// The group and alternation marks of a pattern. An escape and a character class are skipped, so their `(`, `)` and `|` are text.
function tokensOf(pattern: string): readonly Token[] {
  const tokens: Token[] = [];
  let inClass = false;
  for (let at = 0; at < pattern.length; at += 1) {
    const char = pattern[at];
    if (char === "\\") {
      at += 1;
    } else if (inClass) {
      inClass = char !== "]";
    } else if (char === "[") {
      inClass = true;
    } else if (char === "(") {
      tokens.push({ kind: "open", at, lookaround: pattern.startsWith("(?", at) && !pattern.startsWith("(?:", at) });
    } else if (char === ")") {
      tokens.push({ kind: "close", at, lookaround: false });
    } else if (char === "|") {
      tokens.push({ kind: "bar", at, lookaround: false });
    }
  }
  return tokens;
}

// The text between consecutive cuts, each cut being a mark's position.
function betweenCuts(pattern: string, cuts: readonly number[]): readonly string[] {
  return cuts.slice(1).map((cut, index) => pattern.slice((cuts[index] ?? 0) + 1, cut));
}

// The group closed at `at` when it lists alternatives; one with an empty alternative is an optional part, not a list of paths.
function listOf(pattern: string, group: { readonly start: number; readonly cuts: readonly number[] }, at: number): Group | undefined {
  const branches = betweenCuts(pattern, [...group.cuts, at]);
  return branches.length > 1 && !branches.includes("") ? { start: group.start, end: at + 1, branches } : undefined;
}

interface OpenGroup {
  readonly start: number;
  readonly lookaround: boolean;
  readonly cuts: number[];
}

// Pops the group a `)` at `at` closes; only an outermost group that is no lookaround can list paths.
function closeGroup(pattern: string, stack: OpenGroup[], at: number): Group | undefined {
  const group = stack.pop();
  return group === undefined || stack.length > 0 || group.lookaround ? undefined : listOf(pattern, group, at);
}

// Every outermost group of a pattern that holds an alternation, and the pattern itself when it alternates at the top. A
// group with an empty alternative is an optional part, not a list of paths.
function alternations(pattern: string): readonly Group[] {
  const groups: Group[] = [];
  const stack: OpenGroup[] = [];
  const top: number[] = [-1];
  for (const token of tokensOf(pattern)) {
    if (token.kind === "open") {
      stack.push({ start: token.at, lookaround: token.lookaround, cuts: [token.at + (pattern.startsWith("(?:", token.at) ? 2 : 0)] });
    } else if (token.kind === "bar") {
      (stack.at(-1)?.cuts ?? top).push(token.at);
    } else {
      const closed = closeGroup(pattern, stack, token.at);
      if (closed !== undefined) {
        groups.push(closed);
      }
    }
  }
  if (top.length > 1) {
    groups.push({ start: 0, end: pattern.length, branches: betweenCuts(pattern, [...top, pattern.length]) });
  }
  return groups;
}

// The pattern with one alternative of one alternation kept and its siblings dropped.
function withBranch(pattern: string, group: Group, branch: string): string {
  return `${pattern.slice(0, group.start)}(?:${branch})${pattern.slice(group.end)}`;
}

// Every alternative of every alternation in the pattern that names no tracked file once the others are dropped.
function deadBranches(pattern: string, paths: readonly string[]): readonly string[] {
  return alternations(pattern).flatMap((group) => group.branches.filter((branch) => !matchesTracked(withBranch(pattern, group, branch), paths)));
}

// Whether a rule's pattern is a repository path: a build output, a `$1` backreference, a `to` module specifier and a rule
// whose subject a planting test creates all name nothing the tree can show.
function judgedAgainstTree(rule: IForbiddenRuleType, sideKey: "from" | "to", pattern: string): boolean {
  const moduleSpecifier = sideKey === "to" && MODULE_SPECIFIER.test(pattern);
  const plantedTier = pattern.startsWith(PLANTED_TIER);
  return !(PLANTED_ONLY.has(rule.name) || plantedTier || pattern.includes(BUILD_OUTPUT) || BACKREFERENCE.test(pattern) || moduleSpecifier);
}

// What of a pattern names no tracked file: the whole pattern, or each alternative of an alternation that names none alone.
function stalePartsOf(pattern: string, paths: readonly string[]): readonly string[] {
  return matchesTracked(pattern, paths) ? deadBranches(pattern, paths) : [pattern];
}

// A rule side names its patterns under `path` or `pathNot`; a side or either key may be absent.
function fieldOf(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value ? readMember(value, key) : undefined;
}

function patternsOf(value: unknown): readonly string[] {
  if (typeof value === "string") {
    return [value];
  }
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

test("every path an admission table names is tracked", () => {
  const stale = Object.entries(ADMISSIONS.paths).flatMap(([table, entries]) => entries.filter((entry) => !names(entry)).map((entry) => `${table}: ${entry}`));
  expect(stale).toEqual([]);
});

test("every rule path pattern matches a tracked file", () => {
  const stale = FORBIDDEN.flatMap((rule) =>
    (["from", "to"] as const).flatMap((sideKey) =>
      (["path", "pathNot"] as const).flatMap((key) =>
        patternsOf(fieldOf(fieldOf(rule, sideKey), key))
          .filter((pattern) => judgedAgainstTree(rule, sideKey, pattern))
          .flatMap((pattern) => stalePartsOf(pattern, "scope" in rule && rule.scope === "folder" ? TRACKED_FOLDERS : TRACKED))
          .map((dead) => `${rule.name} ${key}: ${dead}`)
          .filter((line) => !KEPT_DEAD.has(line)),
      ),
    ),
  );
  expect(stale).toEqual([]);
});

// The names one statement exports: an export list's names, or a declaration with an export modifier.
function declaredExports(statement: ts.Statement): readonly string[] {
  if (ts.isExportDeclaration(statement)) {
    const clause = statement.exportClause;
    return clause !== undefined && ts.isNamedExports(clause) ? clause.elements.map((element) => element.name.text) : [];
  }
  const exported = ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true;
  if (!exported) {
    return [];
  }
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((declaration) => (ts.isIdentifier(declaration.name) ? [declaration.name.text] : []));
  }
  const name = ts.getNameOfDeclaration(statement as ts.DeclarationStatement);
  return name !== undefined && ts.isIdentifier(name) ? [name.text] : [];
}

// The relative module an `export *` statement forwards, or undefined.
function starTarget(statement: ts.Statement, from: string): string | undefined {
  if (!ts.isExportDeclaration(statement) || statement.exportClause !== undefined || statement.moduleSpecifier === undefined) {
    return undefined;
  }
  return ts.isStringLiteral(statement.moduleSpecifier) ? join(dirname(from), statement.moduleSpecifier.text) : undefined;
}

// The names a module exports, read from its syntax, with each relative `export *` followed to its file.
function exportedNames(path: string, seen: Set<string> = new Set()): ReadonlySet<string> {
  if (seen.has(path)) {
    return new Set();
  }
  seen.add(path);
  const file = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    false,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  return new Set(
    file.statements.flatMap((statement) => {
      const target = starTarget(statement, path);
      return target !== undefined && existsSync(target) ? [...exportedNames(target, seen)] : declaredExports(statement);
    }),
  );
}

// The identifier-shaped names in a reason's head, the list before its first colon.
function namedSymbols(reason: string): readonly string[] {
  const head = reason.split(":")[0] ?? "";
  return head
    .split(",")
    .flatMap((part) => part.split(" and "))
    .map((part) => part.trim())
    .filter((part) => SYMBOL.test(part));
}

test("every symbol a test-constant row names is exported by its file", () => {
  const unexported = Object.entries(ADMISSIONS.TEST_CONSTANT_HOMES).flatMap(([path, reason]) => {
    const exported = exportedNames(path);
    return namedSymbols(reason)
      .filter((symbol) => !exported.has(symbol))
      .map((symbol) => `${path}: ${symbol}`);
  });
  expect(unexported).toEqual([]);
});
