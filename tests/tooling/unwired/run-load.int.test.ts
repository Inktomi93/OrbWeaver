// @subject tooling/src/unwired/cli.ts
// Only the ports census runs on the TypeScript 6 compiler (D357), so the `pnpm unwired` CLI's static imports reach no
// package that loads it; the ports verb imports the census on its own call. The walk follows every runtime import and
// re-export, skips type-only ones and dynamic `import()`, and stops at each package name.
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CLI = "tooling/src/unwired/cli.ts";
const CENSUS = "tooling/src/unwired/ports/census.ts";
// The packages that load the TypeScript 6 compiler when imported.
const TYPESCRIPT_6 = ["typescript", "@typescript/typescript6", "typescript-eslint", "@typescript-eslint/utils", "@typescript-eslint/typescript-estree"];

// A statement's module when it loads that module at run time: an import or re-export with at least one value binding.
function runtimeSpecifier(statement: ts.Statement): string | null {
  if (ts.isImportDeclaration(statement)) {
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    const typeOnly =
      clause !== undefined &&
      (clause.phaseModifier === ts.SyntaxKind.TypeKeyword ||
        (clause.name === undefined && bindings !== undefined && ts.isNamedImports(bindings) && bindings.elements.every((element) => element.isTypeOnly)));
    return typeOnly || !ts.isStringLiteral(statement.moduleSpecifier) ? null : statement.moduleSpecifier.text;
  }
  if (ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)) {
    const clause = statement.exportClause;
    const typeOnly = statement.isTypeOnly || (clause !== undefined && ts.isNamedExports(clause) && clause.elements.every((element) => element.isTypeOnly));
    return typeOnly ? null : statement.moduleSpecifier.text;
  }
  return null;
}

// A file's runtime imports, a platform module's left out.
const runtimeImports = (file: string): readonly string[] =>
  ts
    .createSourceFile(file, readFileSync(join(ROOT, file), "utf8"), ts.ScriptTarget.Latest)
    .statements.flatMap((statement) => runtimeSpecifier(statement) ?? [])
    .filter((specifier) => !specifier.startsWith("node:"));

const packageOf = (specifier: string): string =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

// Every repository file and every package name the entry's static runtime imports reach.
function staticReach(entry: string): { readonly files: ReadonlySet<string>; readonly packages: ReadonlySet<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const todo = [entry];
  for (let file = todo.pop(); file !== undefined; file = todo.pop()) {
    if (files.has(file)) {
      continue;
    }
    files.add(file);
    for (const specifier of runtimeImports(file)) {
      if (specifier.startsWith(".")) {
        todo.push(relative(ROOT, join(ROOT, dirname(file), specifier)));
      } else {
        packages.add(packageOf(specifier));
      }
    }
  }
  return { files, packages };
}

test("the unwired CLI statically reaches no TypeScript 6 package; the ports census does", () => {
  const cli = staticReach(CLI);
  expect(cli.files.has("tooling/src/unwired/scans/all.ts")).toBe(true);
  expect(nonEmpty([...cli.packages]).filter((name) => TYPESCRIPT_6.includes(name))).toEqual([]);
  expect([...staticReach(CENSUS).packages].filter((name) => TYPESCRIPT_6.includes(name))).toContain("typescript");
});
