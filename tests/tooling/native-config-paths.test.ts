// Every path the dependency-cruiser config names still names something. A moved or deleted file leaves its row or rule
// silent rather than failing, so a guard keyed on the old path stops judging anything and nothing says so.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import type { IForbiddenRuleType } from "dependency-cruiser";
import ts from "typescript";
import config, { ADMISSIONS } from "../../.dependency-cruiser.ts";

const FORBIDDEN: readonly IForbiddenRuleType[] = config.forbidden;

const TRACKED: readonly string[] = execFileSync("git", ["ls-files"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  .split("\n")
  .filter(Boolean);

// Build output exists only after a build, so a rule naming it is outside this check.
const BUILD_OUTPUT = "/dist/";
// A `$1` reaches back into the `from` match, so the pattern is only a path once a dependency has bound it.
const BACKREFERENCE = /\$\d/u;
// A `to` pattern that names a module specifier, not a tracked file: an npm package path, a Node builtin or a sandbox scheme.
const MODULE_SPECIFIER = /node_modules|^\^\(\??:?(?:node:)?|^\^(?:node:|codemod:|@jitl\/)/u;
// Rules whose subject file does not exist yet; native-package-test-mirror.test.ts plants one to prove the rule judges it.
const PLANTED_ONLY: ReadonlySet<string | undefined> = new Set(["tests-client-type-contracts-tier-doors"]);
// An identifier-shaped name in a reason's head: a constant, or a camelCase or PascalCase symbol.
const SYMBOL = /^(?:[A-Z][A-Z0-9_]+|[a-z]+[A-Z][\w$]*|[A-Z][a-z]+[A-Z][\w$]*)$/u;

function names(entry: string): boolean {
  if (entry.startsWith("^") || entry.endsWith("$")) {
    const pattern = new RegExp(entry, "u");
    return TRACKED.some((path) => pattern.test(path));
  }
  return TRACKED.some((path) => path === entry || path.startsWith(`${entry}/`));
}

function matchesTracked(pattern: string): boolean {
  const regex = new RegExp(pattern, "u");
  return TRACKED.some((path) => regex.test(path));
}

// Whether a rule's pattern is a repository path: a build output, a `$1` backreference, a `to` module specifier and a rule
// whose subject a planting test creates all name nothing the tree can show.
function judgedAgainstTree(rule: IForbiddenRuleType, sideKey: "from" | "to", pattern: string): boolean {
  const moduleSpecifier = sideKey === "to" && MODULE_SPECIFIER.test(pattern);
  return !(PLANTED_ONLY.has(rule.name) || pattern.includes(BUILD_OUTPUT) || BACKREFERENCE.test(pattern) || moduleSpecifier);
}

// A rule side names its patterns under `path` or `pathNot`; a side or either key may be absent.
function fieldOf(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value ? Reflect.get(value, key) : undefined;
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
          .filter((pattern) => judgedAgainstTree(rule, sideKey, pattern) && !matchesTracked(pattern))
          .map((pattern) => `${rule.name} ${key}: ${pattern}`),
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
