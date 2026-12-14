// A type exported from a module inside an area but not from the area's door, while another file spells the same
// shape again: the copy exists because the door forgot the export. Shapes compare by their printed signature, so a
// function alias matches a hand-typed member and an interface matches an interface with the same members.
import { relative } from "node:path";
import ts from "typescript";
import type { ForeignTypes } from "../../eslint/index.ts";
import { derivedMembers, foreignTypes, isHandTyped, librarySources, placementOf } from "../../eslint/index.ts";
import { walkTree } from "../engine/native.ts";
import { isProduction } from "../engine/worlds.ts";
import type { LoadedWorld } from "./doors.ts";
import { doorsCarrying, doorsOf, exportNameOf, specifierIn } from "./doors.ts";
import { lineOf } from "./targets.ts";

// A node's children in `ts.forEachChild`'s order.
function tsChildren(node: ts.Node): readonly ts.Node[] {
  const out: ts.Node[] = [];
  // block body: a truthy callback result stops forEachChild
  ts.forEachChild(node, (child) => {
    out.push(child);
  });
  return out;
}

/** Each node of a TypeScript compiler tree from `root`, the root included and parents first, on {@link walkTree}'s
 *  explicit stack: a body can nest deeper than the call stack. */
export function eachTsNode(root: ts.Node, visit: (node: ts.Node) => void): void {
  walkTree([root], {
    top: null,
    children: tsChildren,
    enter: (node) => {
      visit(node);
      return null;
    },
  });
}

export interface ForgottenExport {
  readonly file: string;
  readonly line: number;
  readonly name: string;
  readonly door: string | null;
  readonly doorFile: string | null;
  /** The specifier the door re-exports the name from, by the import policy, with this world's front doors asked; the
   *  reason no form resolves; or null with no door. */
  readonly doorFrom: string | Error | null;
  /** The census key of the declaration: `file:line:Name`. */
  readonly key: string;
  /** `file:line Label` of each same-shape copy. */
  readonly copies: readonly string[];
  /** The census key of each copy, in the order of {@link ForgottenExport.copies}. */
  readonly copyKeys: readonly string[];
  /** A copy sits in another server domain, so the shape moves to contracts instead of out through the door. */
  readonly crossDomain: boolean;
  /** The runtime types the declaration names, which decide whether the shape can move to contracts at all. */
  readonly foreign: ForeignTypes;
}

// Interfaces this small match by accident; a copy is a shape with at least this many members.
const MIN_INTERFACE_MEMBERS = 2;

function signatureKey(checker: ts.TypeChecker, type: ts.Type): string | null {
  const [signature, ...more] = checker.getNonNullableType(type).getCallSignatures();
  if (signature === undefined || more.length > 0) {
    return null;
  }
  const parameters = signature.getParameters().map((parameter) => checker.typeToString(checker.getTypeOfSymbol(parameter)));
  return `(${parameters.join(", ")}) => ${checker.typeToString(signature.getReturnType())}`;
}

function membersKey(checker: ts.TypeChecker, type: ts.Type): string | null {
  const properties = checker.getPropertiesOfType(type);
  if (properties.length < MIN_INTERFACE_MEMBERS) {
    return null;
  }
  return properties
    .map((property) => `${property.name}:${checker.typeToString(checker.getTypeOfSymbol(property))}`)
    .sort()
    .join(";");
}

interface Shape {
  readonly key: string;
  readonly at: string;
  /** `file:line:Name`, the census key of a member or a declaration. */
  readonly id: string;
  readonly file: string;
  readonly node: ts.Node;
}

type Declared = Shape & { readonly declaration: ts.InterfaceDeclaration | ts.TypeAliasDeclaration };

function memberShape(checker: ts.TypeChecker, file: string, node: ts.Node): Shape | null {
  if (!((ts.isPropertySignature(node) || ts.isMethodSignature(node)) && isHandTyped(node))) {
    return null;
  }
  const key = signatureKey(checker, checker.getTypeAtLocation(node));
  return key === null ? null : { key, at: `${file}:${lineOf(node)} ${node.name.getText()}`, id: `${file}:${lineOf(node)}:${node.name.getText()}`, file, node };
}

function declaredShape(checker: ts.TypeChecker, file: string, node: ts.Node): Declared | null {
  if (!(ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) || node.typeParameters !== undefined) {
    return null;
  }
  const type = checker.getTypeAtLocation(node.name);
  const key = ts.isInterfaceDeclaration(node) || ts.isTypeLiteralNode(node.type) ? membersKey(checker, type) : signatureKey(checker, type);
  return key === null
    ? null
    : { key, at: `${file}:${lineOf(node)} ${node.name.text}`, id: `${file}:${lineOf(node)}:${node.name.text}`, file, node, declaration: node };
}

const isExported = (declaration: Declared["declaration"]): boolean =>
  declaration.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true &&
  !declaration.getSourceFile().fileName.endsWith("/index.ts");

function shapesOf(world: LoadedWorld): { readonly exported: readonly Declared[]; readonly all: readonly Shape[] } {
  const checker = world.program.getTypeChecker();
  const all: Shape[] = [];
  const exported: Declared[] = [];
  for (const source of world.program.getSourceFiles()) {
    const file = relative(world.root, source.fileName);
    if (source.isDeclarationFile || !isProduction(file)) {
      continue;
    }
    const visit = (node: ts.Node): void => {
      const member = memberShape(checker, file, node);
      const declared = declaredShape(checker, file, node);
      all.push(...(member === null ? [] : [member]), ...(declared === null ? [] : [declared]));
      if (declared !== null && isExported(declared.declaration)) {
        exported.push(declared);
      }
    };
    eachTsNode(source, visit);
  }
  return { exported, all };
}

/** Every exported shape its area's door leaves out while another file spells it again, in one world. */
export function forgottenDoorExports(world: LoadedWorld): readonly ForgottenExport[] {
  const checker = world.program.getTypeChecker();
  const sources = librarySources(world.program, world.root);
  const { exported, all } = shapesOf(world);
  const byKey = new Map<string, Shape[]>();
  for (const shape of all) {
    byKey.getOrInsert(shape.key, []).push(shape);
  }
  const found: ForgottenExport[] = [];
  for (const shape of exported) {
    const symbol = checker.getSymbolAtLocation(shape.declaration.name);
    const [door] = doorsOf(world.root, shape.file);
    if (symbol === undefined || (door !== undefined && exportNameOf(world, door.file, symbol) !== null)) {
      continue;
    }
    // A member the declaration derives from (`type Op = NonNullable<Owner["m"]>`) is its owner, not a copy.
    const owners: ReadonlySet<ts.Node> = derivedMembers(sources, checker, shape.declaration);
    const copies = (byKey.get(shape.key) ?? []).filter((other) => other.node !== shape.node && other.file !== shape.file && !owners.has(other.node));
    if (copies.length === 0) {
      continue;
    }
    const domain = placementOf(`/${shape.file}`)?.domain ?? null;
    const crossDomain = copies.some((copy) => {
      const other = placementOf(`/${copy.file}`)?.domain ?? null;
      return domain !== null && other !== null && other !== domain;
    });
    found.push({
      file: shape.file,
      line: lineOf(shape.declaration),
      name: shape.declaration.name.text,
      door: door?.specifier ?? null,
      doorFile: door?.file ?? null,
      doorFrom: door === undefined ? null : specifierIn(world.root, door.file, shape.file, doorsCarrying(world, symbol, shape.declaration.name.text)),
      key: shape.id,
      copies: copies.map((copy) => copy.at),
      copyKeys: copies.map((copy) => copy.id),
      crossDomain,
      foreign: foreignTypes(sources, checker, shape.declaration),
    });
  }
  return found;
}
