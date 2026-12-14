// The review ledger's distinct pairs are the truth list of judged look-alikes with no flow between them; a pair a flow
// links is one concept and never belongs there (the census keeps a linked copy open whatever the ledger says). Every
// shape a pair names must still be declared, so a renamed or deleted shape cannot keep a stale judgment alive, and no
// pair may be linked by a type name one side's declaration spells. A link only a value flow makes needs the whole census.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import ts from "typescript";
import { distinctKey, distinctPairs, readLedger } from "../../../tooling/src/unwired/index.ts";

const ROOT = join(import.meta.dirname, "../../..");
const PAIRS = [...distinctPairs(readLedger(ROOT)).keys()];
const SIDE_END = ":";

// A pair key's two sides, as `distinctKey` in tooling/src/unwired/ledger/ledger.ts joins them; the last case below
// holds every key to that join.
const PAIR_JOIN = "=";
const pairSides = (key: string): readonly [string, string] => {
  const at = key.indexOf(PAIR_JOIN);
  return [key.slice(0, at), key.slice(at + 1)];
};

// A side's file and declared name.
const sideOf = (ref: string): readonly [string, string] => {
  const at = ref.indexOf(SIDE_END);
  return [ref.slice(0, at), ref.slice(at + 1)];
};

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

// Each side whose file is gone or no longer declares the name.
function staleRefs(root: string, refs: Iterable<string>): readonly string[] {
  return [...refs].filter((ref) => {
    const [file, name] = sideOf(ref);
    const path = join(root, file);
    return !(existsSync(path) && declaredNames(path).has(name));
  });
}

test("every shape a distinct pair names is declared where it says", () => {
  const refs = new Set(PAIRS.flatMap(pairSides));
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
      "packages/a/src/views.ts:AlphaView",
      "packages/a/src/views.ts:BetaView",
      "packages/a/src/views.ts:onOpen",
      "packages/a/src/gone.ts:BetaView",
    ]),
  ).toEqual(["packages/a/src/views.ts:AlphaView", "packages/a/src/gone.ts:BetaView"]);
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

// Each pair that is one concept by construction: the same side twice, or one shape whose declaration names the other by
// type: a type reference or an alias makes the two one concept.
function linkedPairs(root: string, pairs: readonly string[]): readonly string[] {
  const parse = (file: string): ts.SourceFile => ts.createSourceFile(join(root, file), readFileSync(join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
  const typesNamedBy = (ref: string): ReadonlySet<string> => {
    const [file, name] = sideOf(ref);
    return existsSync(join(root, file)) ? namedTypes(parse(file), name) : new Set();
  };
  const names = (a: string, b: string): boolean => typesNamedBy(a).has(sideOf(b)[1]);
  return pairs.flatMap((pair) => {
    const [a, b] = pairSides(pair);
    return a === b || names(a, b) || names(b, a) ? [pair] : [];
  });
}

test("no pair the ledger judges distinct is linked by a type name or recorded against itself", () => {
  expect(linkedPairs(ROOT, PAIRS)).toEqual([]);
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
  const alpha = "packages/a/src/views.ts:AlphaView";
  const linked = ["BetaView", "GammaView", "view"].map((name) => distinctKey(`packages/b/src/views.ts:${name}`, alpha));
  const twins = ["DeltaView", "EpsilonView"].map((name) => distinctKey(`packages/b/src/views.ts:${name}`, alpha));
  const self = distinctKey(alpha, alpha);
  expect(linkedPairs(root, [...linked, ...twins, self])).toEqual([...linked, self]);
});

// The shapes scan and the census key a pair with its sides in one order, so a pair written the other way round matches
// no row and judges nothing.
test("every distinct pair is keyed with its sides in order", () => {
  expect(
    nonEmpty(PAIRS).filter((pair) => {
      const [a, b] = pairSides(pair);
      return distinctKey(a, b) !== pair || distinctKey(b, a) !== pair;
    }),
  ).toEqual([]);
});
