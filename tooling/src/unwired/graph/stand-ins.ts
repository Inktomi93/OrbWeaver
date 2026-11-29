// Local types that stand in for an object a library or the platform supplies, found where a product value enters them.
// - A type predicate's narrowed type stands in when the guarded argument is read off a library's or the platform's
//   declaration, through element and member reads and the tree's own `const` bindings, as
//   `const entry = defaultRehypePlugins["sanitize"]; isSchema(entry[1])` narrows a schema streamdown built. A
//   predicate over a value of ours narrows our own object and stays judged.
// - A library's or the platform's named type filling a type of ours supplies the members it declares through the flow
//   pairs. An optional member of ours it lacks is written by it when an interface or class that extends it in the same
//   declaration file declares the member at an assignable type, as `CSSAnimation extends Animation` declares the
//   `animationName` a FLIP reads off `getAnimations()`. A member no such subtype declares, or declares at another type,
//   stays judged, and the product's own writes take nothing from the supply.
import type { CallExpression, ClassDeclaration, Identifier, InterfaceDeclaration, Node, SourceFile, TypeNode } from "@typescript/native/ast";
import {
  isBinaryExpression,
  isClassDeclaration,
  isConditionalExpression,
  isElementAccessExpression,
  isFunctionLikeDeclaration,
  isIdentifier,
  isIfStatement,
  isInterfaceDeclaration,
  isParenthesizedExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isTypePredicateNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  isWhileStatement,
  NodeFlags,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Symbol as NativeSymbol, Type } from "@typescript/native/sync";
import { SymbolFlags } from "@typescript/native/sync";
import { aliasTarget, hasFlag, propertyNamed, sameNode } from "../native.ts";
import { unwrap } from "./resolve.ts";
import type { GraphState } from "./state.ts";

/** A predicate's narrowed type node and the repository-relative file that declares the predicate. */
export interface Narrowing {
  readonly narrowed: TypeNode;
  readonly file: string;
}

// How many of the tree's own `const` bindings a guarded argument is followed through to the declaration it is read off.
const CONST_HOPS = 4;
// The checker's name prefix for a symbol no declaration names, `__type` and `__object`.
const ANONYMOUS = "__";
const LOGICAL_OPERATORS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.AmpersandAmpersandToken, SyntaxKind.BarBarToken]);

// Whether a call's answer is tested, the only place a type predicate narrows: an `if`, `while` or conditional's
// condition, through parentheses, `!` and `&&`/`||` operands.
function testedCall(call: CallExpression): boolean {
  let at: Node = call;
  let { parent } = at;
  while (
    isParenthesizedExpression(parent) ||
    (isPrefixUnaryExpression(parent) && parent.operator === SyntaxKind.ExclamationToken) ||
    (isBinaryExpression(parent) && LOGICAL_OPERATORS.has(parent.operatorToken.kind))
  ) {
    at = parent;
    ({ parent } = at);
  }
  return (
    !sameNode(at, call) ||
    ((isIfStatement(parent) || isWhileStatement(parent)) && sameNode(parent.expression, at)) ||
    (isConditionalExpression(parent) && sameNode(parent.condition, at))
  );
}

// The identifier a value is read off, through parentheses, assertions and element and member reads.
function accessRoot(node: Node): Identifier | undefined {
  let at = unwrap(node);
  while (isElementAccessExpression(at) || isPropertyAccessExpression(at)) {
    at = unwrap(at.expression);
  }
  return isIdentifier(at) ? at : undefined;
}

// Whether a name resolves to a library's or the platform's declaration, itself or through `const` bindings of ours whose
// initializer is read off one.
function* libraryRead(state: GraphState, root: Identifier): APIRequestGenerator<boolean> {
  let at: Identifier | undefined = root;
  for (let hop = 0; at !== undefined && hop <= CONST_HOPS; hop += 1) {
    const symbol = yield* aliasTarget(state.world.checker, yield* state.world.checker.getSymbolAtLocation.gen(at));
    const declarations = symbol?.declarations ?? [];
    if (declarations.length === 0) {
      return false;
    }
    if (declarations.every((handle) => !state.resolver.ours(handle))) {
      return true;
    }
    const [only] = declarations;
    const declaration = declarations.length === 1 && only !== undefined ? yield* only.resolve.gen() : undefined;
    if (
      declaration === undefined ||
      !isVariableDeclaration(declaration) ||
      declaration.initializer === undefined ||
      !(isVariableDeclarationList(declaration.parent) && hasFlag(declaration.parent.flags, NodeFlags.Const))
    ) {
      return false;
    }
    at = accessRoot(declaration.initializer);
  }
  return false;
}

function* libraryNarrowing(state: GraphState, call: CallExpression): APIRequestGenerator<Narrowing | null> {
  const signature = yield* state.world.checker.getResolvedSignature.gen(call);
  const handle = signature.declaration;
  const file = handle === undefined ? null : state.world.fileOf(handle);
  const declaration = handle === undefined || file === null ? undefined : yield* handle.resolve.gen();
  if (file === null || declaration === undefined || !isFunctionLikeDeclaration(declaration)) {
    return null;
  }
  const predicate = declaration.type;
  if (predicate === undefined || !isTypePredicateNode(predicate) || predicate.type === undefined || !isIdentifier(predicate.parameterName)) {
    return null;
  }
  const guarded = predicate.parameterName.text;
  const index = declaration.parameters.findIndex((parameter) => isIdentifier(parameter.name) && parameter.name.text === guarded);
  const argument = index < 0 ? undefined : call.arguments[index];
  const root = argument === undefined ? undefined : accessRoot(argument);
  return root !== undefined && (yield* libraryRead(state, root)) ? { narrowed: predicate.type, file } : null;
}

type Heir = InterfaceDeclaration | ClassDeclaration;

// The interfaces and classes of a declaration file that name `base` in an `extends` clause, by the file and the name.
const HEIRS = new WeakMap<SourceFile, Map<string, readonly Heir[]>>();

// The name a heritage clause entry extends, `Animation` in `extends Animation`: its first identifier child, since a
// library file's entry reads as a type reference rather than an expression with type arguments.
function baseName(entry: Node): readonly string[] {
  let name: string | undefined;
  entry.forEachChild((child) => {
    name ??= isIdentifier(child) ? child.text : undefined;
  });
  return name === undefined ? [] : [name];
}

function heirsOf(file: SourceFile, base: string): readonly Heir[] {
  const known = HEIRS.get(file);
  if (known !== undefined) {
    return known.get(base) ?? [];
  }
  const byName = new Map<string, Heir[]>();
  const heirs = file.statements.filter((statement): statement is Heir => isInterfaceDeclaration(statement) || isClassDeclaration(statement));
  for (const heir of heirs) {
    for (const name of (heir.heritageClauses ?? []).flatMap((clause) => [...clause.types].flatMap(baseName))) {
      byName.set(name, [...(byName.get(name) ?? []), heir]);
    }
  }
  HEIRS.set(file, byName);
  return byName.get(base) ?? [];
}

// The symbol of a named type the tree does not declare: an interface or a class of a library or the platform, never an
// anonymous object type such as a mapped `z.infer`.
function* libraryNamed(state: GraphState, value: Type): APIRequestGenerator<NativeSymbol | undefined> {
  const symbol = value.isTypeReference() ? yield* (yield* value.getTarget.gen()).getSymbol.gen() : yield* value.getSymbol.gen();
  const outside = symbol !== undefined && symbol.declarations.length > 0 && symbol.declarations.every((handle) => !state.resolver.ours(handle));
  return outside && !symbol.name.startsWith(ANONYMOUS) ? symbol : undefined;
}

// Whether an heir declares a member of `name` at a type assignable to `wanted`.
function* heirDeclares(state: GraphState, heir: Heir, name: string, wanted: Type): APIRequestGenerator<boolean> {
  const { checker } = state.world;
  const symbol = heir.name === undefined ? undefined : yield* checker.getSymbolAtLocation.gen(heir.name);
  const supplied = symbol === undefined ? undefined : yield* propertyNamed(checker, yield* checker.getDeclaredTypeOfSymbol.gen(symbol), name);
  return supplied !== undefined && (yield* checker.isTypeAssignableTo.gen(yield* checker.getTypeOfSymbol.gen(supplied), wanted));
}

/** Whether a library's or the platform's named type, filling a type of ours, supplies an optional member of ours it
 *  lacks: an heir of the type in its own declaration file declares the member at a type assignable to ours. */
export function* subtypeSupplies(state: GraphState, value: Type, member: NativeSymbol): APIRequestGenerator<boolean> {
  const ours = member.declarations.some((handle) => state.resolver.ours(handle));
  if (!(ours && hasFlag(member.flags, SymbolFlags.Optional))) {
    return false;
  }
  const symbol = yield* libraryNamed(state, value);
  if (symbol === undefined) {
    return false;
  }
  const { checker } = state.world;
  const wanted = yield* checker.getNonNullableType.gen(yield* checker.getTypeOfSymbol.gen(member));
  for (const handle of symbol.declarations) {
    const declaration = yield* handle.resolve.gen();
    for (const heir of declaration === undefined ? [] : heirsOf(declaration.getSourceFile(), symbol.name)) {
      if (yield* heirDeclares(state, heir, member.name, wanted)) {
        return true;
      }
    }
  }
  return false;
}

/** Each tested call of a type predicate of ours whose guarded argument is read off a library's or the platform's
 *  declaration, with the type it narrows to. */
export function libraryNarrowings(state: GraphState, calls: readonly CallExpression[]): readonly Narrowing[] {
  const tested = calls.filter(testedCall);
  return state.batch(tested.map((call) => libraryNarrowing(state, call))).flatMap((found) => (found === null ? [] : [found]));
}
