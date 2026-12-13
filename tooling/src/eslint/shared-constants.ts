// `orb/no-local-shared-constant`: a file-local constant that copies a shared constant imports it instead, so the two
// cannot drift apart. A shared constant is a literal a shared package exports through a door of its `exports` map:
// `@orb/kit` for every package, the tooling and the scripts, and `@orb/testkit` for the tests. A copy is a top-level,
// non-exported `const` whose literal value equals the shared one and whose name is the shared name or its last two or
// more `_`-separated words (`SUBPIXEL_PX` for `LAYOUT_SUBPIXEL_PX`). A constant of the same name with another value, or the
// same value under another name, is another concept and passes.
import { readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { z } from "zod";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { posixPath } from "./syntax.ts";

/** A shared package whose doors hold the shared constants, and the files that may import it. */
interface SharedPackage {
  /** The package directory, from the repository root. */
  readonly dir: string;
  /** A file under one of these prefixes may import the package; its own files read each other directly. */
  readonly readers: readonly string[];
}

/** The shared packages, each with the trees that may import it. */
export const SHARED_PACKAGES: readonly SharedPackage[] = [
  { dir: "packages/kit", readers: ["packages/", "tooling/", "scripts/", "tests/"] },
  { dir: "tests/support", readers: ["tests/"] },
];

/** One shared constant: its exported name, the door that exports it and its package. */
export interface SharedConstant {
  readonly name: string;
  readonly specifier: string;
  readonly dir: string;
}

// A literal's value as one key, so `60_000` and `60000` are the same number and a number never equals a string.
function literalKey(node: ts.Expression): string | undefined {
  if (ts.isNumericLiteral(node)) {
    return `n:${String(Number(node.text))}`;
  }
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) {
    return `n:${String(-Number(node.operand.text))}`;
  }
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? `s:${node.text}` : undefined;
}

const isExported = (statement: ts.Statement): boolean =>
  ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true;

const parse = (file: string): ts.SourceFile => ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, false);

// The literal value of each exported binding a file declares, by name.
function declaredLiterals(file: string): ReadonlyMap<string, string> {
  const declarations = parse(file)
    .statements.filter((statement) => ts.isVariableStatement(statement) && isExported(statement))
    .flatMap((statement) => (ts.isVariableStatement(statement) ? statement.declarationList.declarations : []));
  return new Map(
    declarations.flatMap(({ name, initializer }) => {
      const key = initializer === undefined ? undefined : literalKey(initializer);
      return ts.isIdentifier(name) && key !== undefined ? [[name.text, key] as const] : [];
    }),
  );
}

// The relative module a value re-export reads, or undefined for any other statement.
function reexported(statement: ts.Statement): { readonly from: string; readonly clause: ts.NamedExportBindings | undefined } | undefined {
  if (!ts.isExportDeclaration(statement) || statement.isTypeOnly || statement.moduleSpecifier === undefined || !ts.isStringLiteral(statement.moduleSpecifier)) {
    return undefined;
  }
  return statement.moduleSpecifier.text.startsWith(".") ? { from: statement.moduleSpecifier.text, clause: statement.exportClause } : undefined;
}

// Past this many re-export hops the walk stops: a door re-exports a constant from its declaring file within one or two.
const REEXPORT_DEPTH_MAX = 4;

// What a module exports by literal: its own declarations, and the names it re-exports from a relative module, followed
// to the file that declares them.
function exportedLiterals(file: string, depth: number): ReadonlyMap<string, string> {
  const found = new Map(declaredLiterals(file));
  const reexports = depth >= REEXPORT_DEPTH_MAX ? [] : parse(file).statements.flatMap((statement) => reexported(statement) ?? []);
  for (const { from, clause } of reexports) {
    const named = clause !== undefined && ts.isNamedExports(clause) ? clause.elements : undefined;
    for (const [local, key] of exportedLiterals(join(dirname(file), from), depth + 1)) {
      const element = named?.find((entry) => (entry.propertyName ?? entry.name).text === local);
      if (named === undefined || element !== undefined) {
        found.set(element?.name.text ?? local, key);
      }
    }
  }
  return found;
}

const manifestSchema = z.object({ name: z.string(), exports: z.record(z.string(), z.string()) }).strip();

/** Every literal a shared package's doors export, keyed by its value. */
export function sharedConstants(root: string): ReadonlyMap<string, readonly SharedConstant[]> {
  const byValue = new Map<string, SharedConstant[]>();
  for (const { dir } of SHARED_PACKAGES) {
    const manifest = manifestSchema.parse(JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8")));
    for (const [door, target] of Object.entries(manifest.exports)) {
      const specifier = posix.join(manifest.name, door);
      for (const [name, key] of exportedLiterals(join(root, dir, target), 0)) {
        byValue.set(key, [...(byValue.get(key) ?? []), { name, specifier, dir }]);
      }
    }
  }
  return byValue;
}

function literalValueKey(value: TSESTree.Literal["value"]): string | undefined {
  if (typeof value === "number") {
    return `n:${String(value)}`;
  }
  return typeof value === "string" ? `s:${value}` : undefined;
}

function localKey(init: TSESTree.Expression | null): string | undefined {
  if (init?.type === AST_NODE_TYPES.Literal) {
    return literalValueKey(init.value);
  }
  if (
    init?.type === AST_NODE_TYPES.UnaryExpression &&
    init.operator === "-" &&
    init.argument.type === AST_NODE_TYPES.Literal &&
    typeof init.argument.value === "number"
  ) {
    return `n:${String(-init.argument.value)}`;
  }
  return init?.type === AST_NODE_TYPES.TemplateLiteral && init.expressions.length === 0 ? `s:${init.quasis[0]?.value.cooked ?? ""}` : undefined;
}

// A one-word suffix (`MODEL`, `SENT`) names a kind of value, not the shared constant's concept, so it takes two words.
const SUFFIX_WORDS_MIN = 2;
const BROWSER_DOOR = /\/browser(?:\/|$)/u;
const BROWSER_WORLD = /^(?:playwright\/|(?:tests|scripts)\/(?!support\/(?:iso|node)\/).*\.tsx$)/u;
const copies = (local: string, shared: string): boolean => shared === local || (local.split("_").length >= SUFFIX_WORDS_MIN && shared.endsWith(`_${local}`));

/** Refuses a file-local constant that copies a shared one by name and value. */
export function noLocalSharedConstantRule(index: () => ReadonlyMap<string, readonly SharedConstant[]>): OrbRule {
  return {
    meta: { type: "problem", schema: [] },
    create(context: OrbRuleContext): RuleVisitor {
      const file = posixPath(context.filename).slice(posixPath(context.cwd).length + 1);
      const readable = new Set(
        SHARED_PACKAGES.filter(({ dir, readers }) => !file.startsWith(`${dir}/`) && readers.some((prefix) => file.startsWith(prefix))).map(({ dir }) => dir),
      );
      if (readable.size === 0) {
        return {};
      }
      const shared = index();
      // A browser door holds DOM code, so only a browser-world file reads it (dependency-cruiser's `BROWSER_MOUNT_PATHS`).
      const reaches = (specifier: string): boolean => !BROWSER_DOOR.test(specifier) || BROWSER_WORLD.test(file);
      return {
        "Program > VariableDeclaration[kind='const'] > VariableDeclarator": (node: TSESTree.VariableDeclarator): void => {
          const key = node.id.type === AST_NODE_TYPES.Identifier ? localKey(node.init) : undefined;
          const local = node.id.type === AST_NODE_TYPES.Identifier ? node.id.name : "";
          const owner =
            key === undefined ? undefined : shared.get(key)?.find(({ name, dir, specifier }) => readable.has(dir) && reaches(specifier) && copies(local, name));
          if (owner !== undefined) {
            context.report({
              node: node.id,
              message: `${local} copies ${owner.name} from ${owner.specifier}: import it, so the two cannot drift apart.`,
            });
          }
        },
      };
    },
  };
}
