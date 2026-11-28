// The distinct registry is the truth list of judged look-alikes with no flow between them; a pair a flow links is
// one concept and never belongs here (the census keeps a linked copy open whatever the registry says). Every shape
// it names must still be declared, so a renamed or deleted shape cannot keep a stale judgment alive, and no pair may
// be linked by a type name one side's declaration spells. A link only a value flow makes needs the whole census.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import ts from "typescript";
import type { DistinctRegistry } from "../../../tooling/src/unwired/distinct-lookalikes.ts";
import { DISTINCT_LOOKALIKES } from "../../../tooling/src/unwired/distinct-lookalikes.ts";

const ROOT = join(import.meta.dirname, "../../..");

// The names a file declares: its types, functions, classes and variables, and every interface or type-literal
// member, as the compiler parses them; a name that survives only in a comment or a string is no declaration.
function declaredNames(file: string): ReadonlySet<string> {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    const named =
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isClassDeclaration(node) ||
      ts.isFunctionDeclaration(node) ||
      ts.isVariableDeclaration(node) ||
      ts.isPropertySignature(node) ||
      ts.isMethodSignature(node);
    if (named && node.name !== undefined && ts.isIdentifier(node.name)) {
      names.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

// Each registry ref whose file is gone or no longer declares the name.
function staleRefs(root: string, refs: Iterable<string>): readonly string[] {
  return [...refs].filter((ref) => {
    const [file = "", name = ""] = ref.split("#");
    const path = join(root, file);
    return !(existsSync(path) && declaredNames(path).has(name));
  });
}

test("every shape the distinct registry names is declared where it says", () => {
  const refs = new Set(DISTINCT_LOOKALIKES.flatMap(({ shape, distinctFrom }) => [shape, ...distinctFrom]));
  expect(staleRefs(ROOT, refs)).toEqual([]);
});

test("a name that survives only in a comment or a string counts as gone", async ({ plantedTree }) => {
  const root = await plantedTree({
    "packages/a/src/views.ts": [
      "// AlphaView was folded into BetaView.",
      'export const label = "AlphaView";',
      "export interface BetaView { readonly id: string; readonly onOpen: () => void; }",
    ].join("\n"),
  });
  expect(
    staleRefs(root, [
      "packages/a/src/views.ts#AlphaView",
      "packages/a/src/views.ts#BetaView",
      "packages/a/src/views.ts#onOpen",
      "packages/a/src/gone.ts#BetaView",
    ]),
  ).toEqual(["packages/a/src/views.ts#AlphaView", "packages/a/src/gone.ts#BetaView"]);
});

// The type names one shape's declarations spell in a type position (an alias target, a heritage clause, a member's
// type), kept only where the name is the file's own declaration or an import: a name the file neither declares nor
// imports is no link.
function namedTypes(source: ts.SourceFile, name: string): ReadonlySet<string> {
  const imported = new Set(
    source.statements.flatMap((statement) =>
      ts.isImportDeclaration(statement) && statement.importClause?.namedBindings !== undefined && ts.isNamedImports(statement.importClause.namedBindings)
        ? statement.importClause.namedBindings.elements.map((element) => element.name.text)
        : [],
    ),
  );
  const named = new Set<string>();
  const visit = (node: ts.Node, inside: boolean): void => {
    const declares = (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isPropertySignature(node)) && node.name.getText(source) === name;
    const within = inside || declares;
    if (within && ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
      named.add(node.typeName.text);
    }
    if (within && ts.isExpressionWithTypeArguments(node) && ts.isIdentifier(node.expression)) {
      named.add(node.expression.text);
    }
    ts.forEachChild(node, (child) => {
      visit(child, within);
    });
  };
  visit(source, false);
  return new Set([...named].filter((type) => imported.has(type) || declaredNames(source.fileName).has(type)));
}

// Each registry pair that is one concept by construction: the same ref twice, or one shape whose declaration names the
// other by type: a type reference or an alias makes the two one concept.
function linkedPairs(root: string, registry: DistinctRegistry): readonly string[] {
  const parse = (file: string): ts.SourceFile => ts.createSourceFile(join(root, file), readFileSync(join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
  const split = (ref: string): readonly [string, string] => {
    const [file = "", name = ""] = ref.split("#");
    return [file, name];
  };
  const typesNamedBy = (ref: string): ReadonlySet<string> => {
    const [file, name] = split(ref);
    return existsSync(join(root, file)) ? namedTypes(parse(file), name) : new Set();
  };
  const names = (a: string, b: string): boolean => typesNamedBy(a).has(split(b)[1]);
  return registry.flatMap(({ shape, distinctFrom }) =>
    distinctFrom.flatMap((other) => (shape === other || names(shape, other) || names(other, shape) ? [`${shape} | ${other}`] : [])),
  );
}

test("no pair the distinct registry judges distinct is linked by a type name or recorded against itself", () => {
  expect(linkedPairs(ROOT, DISTINCT_LOOKALIKES)).toEqual([]);
});

test("a pair linked by an alias, a heritage clause or a member type counts as linked; a same-shape twin does not", async ({ plantedTree }) => {
  const root = await plantedTree({
    "packages/a/src/views.ts": "export interface AlphaView { readonly id: string; readonly onOpen: () => void; }\n",
    "packages/b/src/views.ts": [
      'import type { AlphaView } from "../../a/src/views.ts";',
      "export type BetaView = AlphaView;",
      "export interface GammaView extends AlphaView { readonly extra: number; }",
      "export interface Holder { readonly view: AlphaView; }",
      "export interface DeltaView { readonly id: string; readonly onOpen: () => void; }",
      "type Local = { readonly id: string };",
      "export interface EpsilonView { readonly local: Local; }",
    ].join("\n"),
  });
  const alpha = "packages/a/src/views.ts#AlphaView";
  const registry: DistinctRegistry = [
    { shape: "packages/b/src/views.ts#BetaView", distinctFrom: [alpha], reason: "planted" },
    { shape: alpha, distinctFrom: ["packages/b/src/views.ts#GammaView", "packages/b/src/views.ts#DeltaView", alpha], reason: "planted" },
    { shape: "packages/b/src/views.ts#view", distinctFrom: [alpha], reason: "planted" },
    { shape: "packages/b/src/views.ts#EpsilonView", distinctFrom: [alpha], reason: "planted" },
  ];
  expect(linkedPairs(root, registry)).toEqual([
    `packages/b/src/views.ts#BetaView | ${alpha}`,
    `${alpha} | packages/b/src/views.ts#GammaView`,
    `${alpha} | ${alpha}`,
    `packages/b/src/views.ts#view | ${alpha}`,
  ]);
});

test("the distinct registry records each pair once", () => {
  const pairs = DISTINCT_LOOKALIKES.flatMap(({ shape, distinctFrom }) => distinctFrom.map((other) => [shape, other].toSorted().join(" | ")));
  expect(pairs.filter((pair, index) => pairs.indexOf(pair) !== index)).toEqual([]);
});
