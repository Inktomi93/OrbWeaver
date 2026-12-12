// A closed string union keeps its vocabulary wherever it is copied, looked up, branched on or narrowed to, so a new member
// fails `tsc` at every site that handles the union (Spine-TypeScript-and-Patterns §3; inference-model-facts-detail
// standard 1). The rule refuses six shapes:
//
// - a projection that copies a closed `kind`, `status` or `role` into a plain `string` slot;
// - a lookup table, a `const` or `let` whose initializer is an object literal, or an object literal nested in one, typed
//   `Partial` over a closed union's keys (`Partial<Record<U, V>>`, `{ [K in U]?: V }`) by its declared type, a
//   `satisfies`, an `as` or the slot it fills: a missing member reads `undefined` and compiles clean; the total table
//   states it with an explicit empty value instead;
// - a lookup table whose keys are all spelled in its initializer but whose declared type takes any string key
//   (`const T: Record<string, V>`): its keys are a closed vocabulary the type throws away, so they belong in a tuple and
//   the table in a `Record` over it, or the table keeps them under `satisfies`;
// - an element read, or a computed destructuring key, on an object our own source declares with a string index (a
//   binding, a property, a call to our own function), by a key typed as string literals (a closed union, or a constant
//   that names one key): the key is typed, the record is not, so a rename on the producer side reads `undefined` with
//   no error;
// - a single-test `if`/`else`, an `if` that returns followed by a `return`, or a ternary on a closed string union of
//   three or more members whose untested arm takes two or more members, where each arm returns or assigns a member of
//   the closed union its slot is typed by (an unannotated function's slot is the union it infers): the branch maps one
//   vocabulary onto another, and its untested arm picks the word for the next member too. A branch whose arms yield
//   anything else is a special case beside a general one, which no type tells from a defect. A chain of two or more
//   tests on one subject is `orb/closed-union-dispatch`'s, and a switch is `@typescript-eslint/switch-exhaustiveness-check`'s;
// - a hand-written `x is T` predicate narrowing to two or more string literals: a member added to `T` passes `tsc` and
//   the predicate answers false for it at run time. A predicate is built from the union when its body reads a
//   collection whose members are exactly `T` (`includes`, `has`, `some(m => m === x)`, `in`, `Object.hasOwn`), reads a
//   table total over its closed parameter, or rules members out of its closed parameter (`x !== "a"`).
//
// A table or record a library declares is the library's contract and passes; so does a slot of one member. A Partial
// table under `satisfies` or `as const` whose file reads `keyof typeof T` is the home of the subset it declares: its
// keys are the vocabulary, so a total table would declare a different one. A file-local Partial table the file only
// enumerates (`Object.entries(T)`) is a relation, never read by a member key, so no member can read `undefined`. A
// table whose keys a library type fixes (`NonNullable<Props["components"]>`) is that library's contract; a library type
// among the values does not make it one. A seeded table typed as a mutable record and written under a computed key is
// an accumulator the file builds, not a lookup table.
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import type { TextEdit } from "./closed-vocabulary-fixes.ts";
import { applyEdits, isExported, referencesTo, returnedFrom, totalTableEdits, tuplePredicateEdit } from "./closed-vocabulary-fixes.ts";
import { librarySources } from "./library-source.ts";
import { isStringIndexed, keysOf, literalValues, probedMemberType, targetOf } from "./literal-types.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const AXIS_NAME = /^(?:kind|status|role)$|[a-z](?:Kind|Status|Role)$/u;
// A union of two members has one `else`, the other member, which `tsc` names at every read of it.
const ABSORBING_UNION_MIN_MEMBERS = 3;
// An arm that takes one member is that member, narrowed; two or more is an `else` that will take the next one too.
const ABSORBED_MIN_MEMBERS = 2;
// A vocabulary an arm's word belongs to: a closed union of at least the two words the arms yield.
const VOCABULARY_MIN_MEMBERS = 2;
const SAFE_PARSE = "safeParse";
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const OPEN_VALUE = ts.TypeFlags.Unknown | ts.TypeFlags.Any;
// A namespace map nests its JSON object one level down; past two levels the walk stops.
const OPEN_DEPTH_MAX = 2;
const PARSE_SUCCESS = "success";
const PARSED_DATA = "data";
// A table over one key, or a predicate onto one literal, is that literal: `tsc` holds its one spelling.
const CLOSED_KEYS_MIN = 2;
// Past this many alias hops the walk stops: a table's annotation names its key union within a hop or two.
const ALIAS_DEPTH_MAX = 4;
const EQUAL = new Set(["===", "=="]);
const UNEQUAL = new Set(["!==", "!="]);
// The lib generics a table annotation peels to reach its key union.
const READONLY_WRAPPER = "Readonly";
const PARTIAL_WRAPPER = "Partial";
const RECORD_TYPE = "Record";
// The membership reads a predicate may be built from: the collection's own members answer the narrowing.
const MEMBERSHIP_PROBES: ReadonlySet<string> = new Set(["includes", "has"]);
const SOME_PROBE = "some";
const OWN_KEY_PROBE = "hasOwn";
const OBJECT_GLOBAL = "Object";

function projectedType(checker: ts.TypeChecker, property: ts.PropertyAssignment | ts.ShorthandPropertyAssignment, name: string): ts.Type | undefined {
  if (ts.isShorthandPropertyAssignment(property)) {
    const symbol = checker.getShorthandAssignmentValueSymbol(property);
    return symbol === undefined ? undefined : checker.getTypeOfSymbolAtLocation(symbol, property.name);
  }
  const value = property.initializer;
  if (ts.isIdentifier(value) && value.text === name) {
    return checker.getTypeAtLocation(value);
  }
  if (ts.isPropertyAccessExpression(value) && value.name.text === name) {
    return checker.getTypeAtLocation(value);
  }
  if (ts.isElementAccessExpression(value) && ts.isStringLiteralLike(value.argumentExpression) && value.argumentExpression.text === name) {
    return checker.getTypeAtLocation(value);
  }
  return undefined;
}

function axisName(name: ts.PropertyName): string | undefined {
  return (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && AXIS_NAME.test(name.text) ? name.text : undefined;
}

// The expression under `as`, `satisfies`, `!` and parentheses, with each `satisfies` or `as` type it passed.
function peeled(expression: ts.Expression): { readonly inner: ts.Expression; readonly asserted: readonly ts.TypeNode[] } {
  const asserted: ts.TypeNode[] = [];
  let inner = expression;
  while (ts.isAsExpression(inner) || ts.isSatisfiesExpression(inner) || ts.isParenthesizedExpression(inner) || ts.isNonNullExpression(inner)) {
    if (ts.isSatisfiesExpression(inner) || ts.isAsExpression(inner)) {
      asserted.push(inner.type);
    }
    inner = inner.expression;
  }
  return { inner, asserted };
}

const closedKeys = (values: ReadonlySet<string> | undefined): ReadonlySet<string> | undefined =>
  values !== undefined && values.size >= CLOSED_KEYS_MIN ? values : undefined;

interface PredicateShape {
  readonly parameter: string;
  /** The literals the predicate narrows to. */
  readonly narrowed: ReadonlySet<string>;
  /** The parameter's own literals when its declared type is a closed union, else undefined. */
  readonly domain: ReadonlySet<string> | undefined;
}

const sameSet = (members: ReadonlySet<string> | undefined, wanted: ReadonlySet<string>): boolean =>
  members !== undefined && members.size === wanted.size && [...members].every((member) => wanted.has(member));

function isNamed(node: ts.Node, name: string): boolean {
  const value = ts.isExpression(node) ? peeled(node).inner : node;
  return ts.isIdentifier(value) && value.text === name;
}

// Whether the table's keys are a subset type its file declares: no declared type widens the binding (it sits under
// `satisfies` or `as const`), and the file reads `keyof typeof T`. Under a declared `Partial<Record<U, V>>`, `keyof`
// is all of `U`, and the keys define nothing.
function definesType(checker: ts.TypeChecker, declaration: ts.VariableDeclaration): boolean {
  const symbol = checker.getSymbolAtLocation(declaration.name);
  const queried = (node: ts.TypeNode): boolean => {
    const inner = ts.isParenthesizedTypeNode(node) ? node.type : node;
    return ts.isTypeQueryNode(inner) && checker.getSymbolAtLocation(inner.exprName) === symbol;
  };
  const visit = (node: ts.Node): boolean =>
    (ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.KeyOfKeyword && queried(node.type)) || ts.forEachChild(node, visit) === true;
  return declaration.type === undefined && symbol !== undefined && visit(declaration.getSourceFile());
}

// An object literal that states rows, with the types asserted on it. An empty literal is an accumulator a loop fills.
function tableLiteral(initializer: ts.Expression): { readonly inner: ts.ObjectLiteralExpression; readonly asserted: readonly ts.TypeNode[] } | undefined {
  const { inner, asserted } = peeled(initializer);
  return ts.isObjectLiteralExpression(inner) && inner.properties.length > 0 ? { inner, asserted } : undefined;
}

// Whether a property sits in an object literal that, through enclosing literals, initializes a declared binding.
function inDeclaredLiteral(property: ts.PropertyAssignment): boolean {
  const literal = outermost(property.parent);
  const { parent } = literal;
  if (ts.isVariableDeclaration(parent)) {
    return parent.initializer === literal;
  }
  return ts.isPropertyAssignment(parent) && parent.initializer === literal && inDeclaredLiteral(parent);
}

// Whether an annotation lets its rows be written: no `Readonly`, `readonly` operator or `readonly` mapped modifier.
function isMutableAnnotation(checker: ts.TypeChecker, program: ts.Program, node: ts.TypeNode): boolean {
  const readonlyNode = (child: ts.Node): boolean => {
    if (ts.isTypeOperatorNode(child) && child.operator === ts.SyntaxKind.ReadonlyKeyword) {
      return true;
    }
    if (ts.isMappedTypeNode(child) && child.readonlyToken !== undefined && child.readonlyToken.kind !== ts.SyntaxKind.MinusToken) {
      return true;
    }
    const symbol = ts.isTypeReferenceNode(child) ? checker.getSymbolAtLocation(child.typeName) : undefined;
    const standard = (symbol === undefined ? [] : (targetOf(checker, symbol).declarations ?? [])).some((declaration) =>
      program.isSourceFileDefaultLibrary(declaration.getSourceFile()),
    );
    return (standard && symbol?.getName() === READONLY_WRAPPER) || ts.forEachChild(child, readonlyNode) === true;
  };
  return !readonlyNode(node);
}

// Whether a seeded table is an accumulator the file builds: typed as a mutable record, not frozen with `as const`, and
// written under a key that is not a literal (`acc[key] = v`). A literal-key write onto a literal table is one more
// row of a lookup table, and leaves it judged.
function isAccumulator(checker: ts.TypeChecker, program: ts.Program, declaration: ts.VariableDeclaration): boolean {
  const symbol = checker.getSymbolAtLocation(declaration.name);
  const frozen = declaration.initializer !== undefined && isConstAsserted(declaration.initializer);
  if (symbol === undefined || declaration.type === undefined || frozen || !isMutableAnnotation(checker, program, declaration.type)) {
    return false;
  }
  return referencesTo(checker, declaration.getSourceFile(), symbol, declaration.name).some((reference) => {
    const row = reference.parent;
    const use = row.parent;
    return (
      ts.isElementAccessExpression(row) &&
      row.expression === reference &&
      ts.isBinaryExpression(use) &&
      use.left === row &&
      use.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      !checker.getTypeAtLocation(row.argumentExpression).isLiteral()
    );
  });
}

// Whether an initializer ends in `as const`.
function isConstAsserted(initializer: ts.Expression): boolean {
  let node = initializer;
  while (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) {
    if (ts.isAsExpression(node) && ts.isTypeReferenceNode(node.type) && ts.isIdentifier(node.type.typeName) && node.type.typeName.text === CONST_ASSERTION) {
      return true;
    }
    node = node.expression;
  }
  return false;
}

const CONST_ASSERTION = "const";

const ENUMERATORS: ReadonlySet<string> = new Set(["entries", "keys", "values"]);

// The expression a reference reaches through casts and parentheses.
function outermost(node: ts.Expression): ts.Expression {
  const { parent } = node;
  return ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent) || ts.isParenthesizedExpression(parent) || ts.isNonNullExpression(parent)
    ? outermost(parent)
    : node;
}

// Whether a file-local table is only ever enumerated (`Object.entries(T)`): nothing reads a row by a member key, so a
// missing member cannot read `undefined`. An exported table may be read by key in another file, and is judged.
function onlyEnumerated(checker: ts.TypeChecker, declaration: ts.VariableDeclaration): boolean {
  const symbol = checker.getSymbolAtLocation(declaration.name);
  if (symbol === undefined || isExported(declaration)) {
    return false;
  }
  const references = referencesTo(checker, declaration.getSourceFile(), symbol, declaration.name);
  return (
    references.length > 0 &&
    references.every((reference) => {
      const argument = outermost(reference);
      const call = argument.parent;
      return (
        ts.isCallExpression(call) &&
        call.arguments[0] === argument &&
        ts.isPropertyAccessExpression(call.expression) &&
        isNamed(call.expression.expression, OBJECT_GLOBAL) &&
        ENUMERATORS.has(call.expression.name.text)
      );
    })
  );
}

// The members a collection holds: its type's members, or for a set or map typed wider than its source
// (`new Set<string>(TUPLE)`), the members of the source it was built from.
function collectionMembers(checker: ts.TypeChecker, receiver: ts.Expression): ReadonlySet<string> | undefined {
  const { inner } = peeled(receiver);
  const symbol = ts.isIdentifier(inner) ? checker.getSymbolAtLocation(inner) : undefined;
  const declaration = symbol === undefined ? undefined : targetOf(checker, symbol).valueDeclaration;
  const initializer = declaration !== undefined && ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
  const built = initializer === undefined ? undefined : peeled(initializer).inner;
  // A Set built from a collection, or a widening alias of one (`const ALL: readonly string[] = TUPLE`).
  const [source] = built === undefined ? [] : sourcesOf(built);
  if (source !== undefined) {
    return collectionMembers(checker, source);
  }
  const member = probedMemberType(checker, checker.getTypeAtLocation(inner));
  return member === undefined ? undefined : literalValues(checker, member);
}

const sourcesOf = (built: ts.Expression): readonly ts.Expression[] => {
  if (ts.isNewExpression(built)) {
    return built.arguments ?? [];
  }
  return ts.isIdentifier(built) ? [built] : [];
};

// A membership read of the parameter: `C.includes(p)`, `C.has(p)`, `C.some((m) => m === p)`, `p in C` or
// `Object.hasOwn(C, p)`, answering with the members of `C`.
function probedMembers(checker: ts.TypeChecker, parameter: string, expression: ts.Expression): ReadonlySet<string> | undefined {
  if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.InKeyword && isNamed(expression.left, parameter)) {
    return keysOf(checker, checker.getTypeAtLocation(expression.right));
  }
  if (!(ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression))) {
    return undefined;
  }
  const { expression: receiver, name } = expression.expression;
  const [first, second] = expression.arguments;
  if (name.text === OWN_KEY_PROBE && isNamed(receiver, OBJECT_GLOBAL) && first !== undefined && second !== undefined && isNamed(second, parameter)) {
    return keysOf(checker, checker.getTypeAtLocation(first));
  }
  if (MEMBERSHIP_PROBES.has(name.text) && first !== undefined && isNamed(first, parameter)) {
    return collectionMembers(checker, receiver);
  }
  const callback = first === undefined ? undefined : peeled(first).inner;
  if (name.text === SOME_PROBE && callback !== undefined && ts.isArrowFunction(callback) && ts.isBinaryExpression(callback.body)) {
    const { left, right, operatorToken } = callback.body;
    const compared = operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken && (isNamed(left, parameter) || isNamed(right, parameter));
    return compared ? collectionMembers(checker, receiver) : undefined;
  }
  return undefined;
}

// The members another built answer gives for the parameter: a type predicate's call on it (`isKnob(p)`), or a schema's
// parse of it (`SCHEMA.safeParse(p).success`), answering with the type it narrows or parses to.
function delegatedMembers(checker: ts.TypeChecker, parameter: string, expression: ts.Expression): ReadonlySet<string> | undefined {
  if (ts.isCallExpression(expression) && expression.arguments.some((argument) => isNamed(argument, parameter))) {
    const signature = checker.getResolvedSignature(expression);
    const predicate = signature === undefined ? undefined : checker.getTypePredicateOfSignature(signature);
    return predicate?.type === undefined ? undefined : literalValues(checker, predicate.type);
  }
  const parsed = ts.isPropertyAccessExpression(expression) && expression.name.text === PARSE_SUCCESS ? expression.expression : undefined;
  if (parsed === undefined || !ts.isCallExpression(parsed) || !ts.isPropertyAccessExpression(parsed.expression) || parsed.expression.name.text !== SAFE_PARSE) {
    return undefined;
  }
  const data = checker.getTypeAtLocation(parsed).getProperty(PARSED_DATA);
  return data === undefined ? undefined : literalValues(checker, checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(data, parsed)));
}

// Whether a predicate's answer already follows its type: built from a collection, a table or another answer, or a
// predicate that narrows away only `undefined` or `null`, which asks a question about a value, not about membership.
function answersMembership(
  checker: ts.TypeChecker,
  fn: ts.SignatureDeclaration & { readonly body?: ts.ConciseBody | undefined },
  parameterName: string,
  narrowed: ReadonlySet<string>,
): boolean {
  const parameter = fn.parameters.find((candidate) => ts.isIdentifier(candidate.name) && candidate.name.text === parameterName);
  const domain = parameter === undefined ? undefined : literalValues(checker, checker.getNonNullableType(checker.getTypeAtLocation(parameter.name)));
  if (sameSet(domain, narrowed)) {
    return true;
  }
  const expression = fn.body === undefined ? undefined : returnedExpression(fn.body);
  return expression !== undefined && builtPredicate(checker, { parameter: parameterName, narrowed, domain }, expression);
}

// The literals a conjunction of `p !== "x"` tests rules out, or undefined when it tests anything else.
function excludedLiterals(checker: ts.TypeChecker, parameter: string, expression: ts.Expression): ReadonlySet<string> | undefined {
  if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    const left = excludedLiterals(checker, parameter, expression.left);
    const right = excludedLiterals(checker, parameter, expression.right);
    return left === undefined || right === undefined ? undefined : new Set([...left, ...right]);
  }
  if (!ts.isBinaryExpression(expression) || expression.operatorToken.kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken) {
    return undefined;
  }
  const sides = [expression.left, expression.right];
  const other = sides.find((side) => !isNamed(side, parameter));
  const type = other === undefined || !sides.some((side) => isNamed(side, parameter)) ? undefined : checker.getTypeAtLocation(other);
  return type?.isStringLiteral() === true ? new Set([type.value]) : undefined;
}

// A read of a table total over the parameter's closed type: `tsc` asks the table for a new member's row.
function readsTotalTable(checker: ts.TypeChecker, shape: PredicateShape, expression: ts.Node): boolean {
  const { domain, parameter } = shape;
  if (domain === undefined) {
    return false;
  }
  if (ts.isElementAccessExpression(expression) && isNamed(expression.argumentExpression, parameter)) {
    const keys = keysOf(checker, checker.getTypeAtLocation(expression.expression));
    return keys !== undefined && [...domain].every((member) => keys.has(member));
  }
  return ts.forEachChild(expression, (child) => readsTotalTable(checker, shape, child)) === true;
}

/** Whether a predicate body is built from the union it narrows to, so a member added to the union answers right. */
function builtPredicate(checker: ts.TypeChecker, shape: PredicateShape, body: ts.Expression): boolean {
  const { inner } = peeled(body);
  const { parameter, narrowed, domain } = shape;
  // One conjunct that answers the membership is enough: the other narrows the input (`typeof p === "string" && …`) or
  // asks a further question of the value (`… && p === wanted`).
  const isConjunction = ts.isBinaryExpression(inner) && inner.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken;
  if (isConjunction && (builtPredicate(checker, shape, inner.right) || builtPredicate(checker, shape, inner.left))) {
    return true;
  }
  if (
    sameSet(probedMembers(checker, parameter, inner), narrowed) ||
    sameSet(delegatedMembers(checker, parameter, inner), narrowed) ||
    readsTotalTable(checker, shape, inner)
  ) {
    return true;
  }
  // A predicate that rules members out of a closed parameter answers true for a member the parameter gains: by literal
  // (`p !== "a"`) or by a collection (`!C.has(p)`).
  const ruledOut = ts.isPrefixUnaryExpression(inner) && inner.operator === ts.SyntaxKind.ExclamationToken ? peeled(inner.operand).inner : undefined;
  const excluded = ruledOut === undefined ? excludedLiterals(checker, parameter, inner) : probedMembers(checker, parameter, ruledOut);
  return domain !== undefined && excluded !== undefined && sameSet(new Set([...domain].filter((member) => !excluded.has(member))), narrowed);
}

// A table annotation's key union, read through `Readonly`, `Partial`, `Record`, a mapped type and the aliases our own
// source declares.
function tableAnnotations(
  checker: ts.TypeChecker,
  program: ts.Program,
  isOwn: (declaration: ts.Declaration) => boolean,
): { readonly partialKeys: (node: ts.TypeNode, depth: number) => ReadonlySet<string> | undefined } {
  const typeKeys = (node: ts.TypeNode | undefined): ReadonlySet<string> | undefined =>
    node === undefined ? undefined : closedKeys(literalValues(checker, checker.getTypeFromTypeNode(node)));
  // A reference's standard-library generic by name and its first argument, or the alias it names in our own source.
  const referenceOf = (node: ts.TypeNode, depth: number): TableReference | undefined => {
    if (!ts.isTypeReferenceNode(node) || depth > ALIAS_DEPTH_MAX) {
      return undefined;
    }
    const symbol = checker.getSymbolAtLocation(node.typeName);
    const declarations = symbol === undefined ? [] : (targetOf(checker, symbol).declarations ?? []);
    const fromLib = declarations.some((declaration) => program.isSourceFileDefaultLibrary(declaration.getSourceFile()));
    const alias = declarations.find(ts.isTypeAliasDeclaration);
    return {
      generic: fromLib ? symbol?.getName() : undefined,
      first: node.typeArguments?.[0],
      alias: alias !== undefined && isOwn(alias) ? alias.type : undefined,
    };
  };
  // The closed keys of a `Record<U, V>` or a mapped type over `U`.
  const recordKeys = (node: ts.TypeNode, depth: number): ReadonlySet<string> | undefined => {
    if (ts.isMappedTypeNode(node)) {
      return typeKeys(node.typeParameter.constraint);
    }
    const reference = referenceOf(node, depth);
    if (reference?.generic === RECORD_TYPE) {
      return typeKeys(reference.first);
    }
    const next = reference?.generic === READONLY_WRAPPER ? reference.first : reference?.alias;
    return next === undefined ? undefined : recordKeys(next, depth + 1);
  };
  // The closed keys a table annotation leaves optional: `Partial<Record<U, V>>` or `{ [K in U]?: V }`.
  const partialKeys = (node: ts.TypeNode, depth: number): ReadonlySet<string> | undefined => {
    if (ts.isMappedTypeNode(node)) {
      const optional = node.questionToken !== undefined && node.questionToken.kind !== ts.SyntaxKind.MinusToken;
      return optional ? recordKeys(node, depth) : undefined;
    }
    const reference = referenceOf(node, depth);
    if (reference?.generic === PARTIAL_WRAPPER) {
      return reference.first === undefined ? undefined : recordKeys(reference.first, depth + 1);
    }
    const next = reference?.generic === READONLY_WRAPPER ? reference.first : reference?.alias;
    return next === undefined ? undefined : partialKeys(next, depth + 1);
  };
  return { partialKeys };
}

interface TableReference {
  readonly generic: string | undefined;
  readonly first: ts.TypeNode | undefined;
  readonly alias: ts.TypeNode | undefined;
}

interface UnionTest {
  readonly subject: TSESTree.Expression;
  readonly tested: ReadonlySet<string>;
  // The test holds when the subject is one of the tested members (`===`, `||`), or when it is none of them (`!==`, `&&`).
  readonly equal: boolean;
}

interface BranchReader {
  readonly checker: ts.TypeChecker;
  readonly typeOf: (node: TSESTree.Node) => ts.Type;
  // A name's declared type, never the type a branch has narrowed it to.
  readonly declaredTypeOf: (node: TSESTree.Expression) => ts.Type;
  readonly textOf: (node: TSESTree.Node) => string;
}

// A test's one subject compared with string literals: an equality, an inequality, or a `||` of equalities or `&&` of
// inequalities on one subject.
function unionTestOf(reader: BranchReader, test: TSESTree.Expression): UnionTest | undefined {
  if (test.type === AST_NODE_TYPES.LogicalExpression && (test.operator === "||" || test.operator === "&&")) {
    const equal = test.operator === "||";
    const sides = [unionTestOf(reader, test.left), unionTestOf(reader, test.right)];
    const [left, right] = sides;
    const joined = sides.every((side) => side?.equal === equal) && left !== undefined && right !== undefined;
    return joined && reader.textOf(left.subject) === reader.textOf(right.subject)
      ? { subject: left.subject, tested: new Set([...left.tested, ...right.tested]), equal }
      : undefined;
  }
  if (test.type !== AST_NODE_TYPES.BinaryExpression || test.left.type === AST_NODE_TYPES.PrivateIdentifier) {
    return undefined;
  }
  const equal = EQUAL.has(test.operator);
  if (!(equal || UNEQUAL.has(test.operator))) {
    return undefined;
  }
  return comparedSide(reader, test.left, test.right, equal) ?? comparedSide(reader, test.right, test.left, equal);
}

// The test when `subject` is the side compared and `other` a single string literal.
function comparedSide(reader: BranchReader, subject: TSESTree.Expression, other: TSESTree.Expression, equal: boolean): UnionTest | undefined {
  const value = reader.typeOf(other);
  return value.isStringLiteral() && !reader.declaredTypeOf(subject).isStringLiteral() ? { subject, tested: new Set([value.value]), equal } : undefined;
}

// The one expression a function body returns: an expression body, or a block of one `return`.
function returnedExpression(body: ts.ConciseBody): ts.Expression | undefined {
  if (!ts.isBlock(body)) {
    return body;
  }
  const [only] = body.statements;
  return body.statements.length === 1 && only !== undefined && ts.isReturnStatement(only) ? only.expression : undefined;
}

// A branch by the value each arm yields; an arm that yields no single value (several statements, no `return`) has none.
interface Branch {
  readonly test: TSESTree.Expression;
  readonly yes: TSESTree.Expression | undefined;
  readonly no: TSESTree.Expression | undefined;
}

// A string-indexed record whose values have a type of their own. A record of open values is an open JSON object (a wire
// body, a schema node, a parse accumulator, a vendor's metadata namespaces): its keys are the wire's, and each read
// validates what it finds.
function isTypedTable(checker: ts.TypeChecker, object: ts.Type): boolean {
  const values = checker.getIndexInfoOfType(checker.getNonNullableType(object), ts.IndexKind.String)?.type;
  return isStringIndexed(checker, object) && values !== undefined && !isOpenValue(checker, values, 0);
}

// An open JSON value: `unknown`, a JSON value union (a primitive beside a string-keyed object, as the SDK's `JSONValue`),
// or a string-keyed object of open values (a namespace map such as `providerOptions`).
function isOpenValue(checker: ts.TypeChecker, value: ts.Type, depth: number): boolean {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
  if ((value.flags & OPEN_VALUE) !== 0) {
    return true;
  }
  const members = checker.getNonNullableType(value);
  const parts = members.isUnion() ? members.types : [members];
  const nested = parts.find((part) => checker.getIndexInfoOfType(part, ts.IndexKind.String) !== undefined);
  if (nested === undefined || depth >= OPEN_DEPTH_MAX) {
    return false;
  }
  const inner = checker.getIndexInfoOfType(nested, ts.IndexKind.String)?.type;
  return parts.length > 1 || (inner !== undefined && isOpenValue(checker, inner, depth + 1));
}

const isTypeofTest = ({ subject }: UnionTest): boolean => subject.type === AST_NODE_TYPES.UnaryExpression && subject.operator === "typeof";

// The one value an `if` arm hands on, alone or as the one statement of its block: a `return` of it (no target), or an
// assignment of it (`t = value`, the target by its text).
interface ArmValue {
  readonly value: TSESTree.Expression;
  readonly target: string | undefined;
}

function armValueOf(arm: TSESTree.Statement | null | undefined, textOf: (node: TSESTree.Node) => string): ArmValue | undefined {
  if (arm?.type === AST_NODE_TYPES.BlockStatement) {
    const [only] = arm.body;
    return arm.body.length === 1 ? armValueOf(only, textOf) : undefined;
  }
  if (arm?.type === AST_NODE_TYPES.ReturnStatement) {
    return arm.argument === null ? undefined : { value: arm.argument, target: undefined };
  }
  const assigned = arm?.type === AST_NODE_TYPES.ExpressionStatement ? arm.expression : undefined;
  return assigned?.type === AST_NODE_TYPES.AssignmentExpression && assigned.operator === "="
    ? { value: assigned.right, target: textOf(assigned.left) }
    : undefined;
}

// The return type an unannotated function infers, when the word is what it returns: the union its returns build is the
// vocabulary its callers read.
function inferredReturnSlot(checker: ts.TypeChecker, word: ts.Expression): ts.Type | undefined {
  let returned = word;
  while (ts.isParenthesizedExpression(returned.parent) || (ts.isConditionalExpression(returned.parent) && returned.parent.condition !== returned)) {
    returned = returned.parent;
  }
  const fn = returnedFrom(returned);
  const signature = fn === undefined || fn.type !== undefined ? undefined : checker.getSignatureFromDeclaration(fn);
  return signature === undefined ? undefined : checker.getReturnTypeOfSignature(signature);
}

const isReturned = (arm: ArmValue | undefined): boolean => arm !== undefined && arm.target === undefined;

// The two arms' values when both hand theirs on the same way: both return, or both assign one target.
function pairedArms(yes: ArmValue | undefined, no: ArmValue | undefined): Pick<Branch, "yes" | "no"> {
  return yes !== undefined && no !== undefined && yes.target === no.target ? { yes: yes.value, no: no.value } : { yes: undefined, no: undefined };
}

// The statements around an `if` with no `else`: the `return` right after it stands for its `else`, and the `if`s right
// before it that return are the earlier tests of one chain.
function earlyReturnBranch(
  node: TSESTree.IfStatement,
  textOf: (node: TSESTree.Node) => string,
): { readonly branch: Branch; readonly tests: readonly TSESTree.Expression[] } | undefined {
  const { parent } = node;
  const body = parent.type === AST_NODE_TYPES.BlockStatement || parent.type === AST_NODE_TYPES.Program ? parent.body : [];
  const at = body.indexOf(node);
  const next = body[at + 1];
  const returnsAlone = (statement: TSESTree.Node | undefined): statement is TSESTree.IfStatement =>
    statement?.type === AST_NODE_TYPES.IfStatement && statement.alternate === null && isReturned(armValueOf(statement.consequent, textOf));
  if (at < 0 || next?.type !== AST_NODE_TYPES.ReturnStatement || !returnsAlone(node)) {
    return undefined;
  }
  const tests = [node.test];
  for (let index = at - 1; index >= 0; index -= 1) {
    const earlier = body[index];
    if (!returnsAlone(earlier)) {
      break;
    }
    tests.push(earlier.test);
  }
  return { branch: { test: node.test, ...pairedArms(armValueOf(node.consequent, textOf), armValueOf(next, textOf)) }, tests };
}

/** Refuses the closed-vocabulary shapes in the file header. */
export const closedVocabularyRule: OrbRule = {
  meta: { type: "problem", fixable: "code", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { program, checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const { isLibrary } = librarySources(program, context.cwd);
    const textOf = (node: TSESTree.Node): string => context.sourceCode.getText(node);
    const ownDeclaration = (declaration: ts.Declaration): boolean => {
      const file = declaration.getSourceFile();
      return !(isLibrary(file) || program.isSourceFileDefaultLibrary(file));
    };
    const { partialKeys } = tableAnnotations(checker, program, ownDeclaration);
    // Every key of an object literal is written in it: no spread, no method, no key computed from a non-literal type.
    const allKeysStatic = (object: ts.ObjectLiteralExpression): boolean =>
      object.properties.length > 0 &&
      object.properties.every((property) => {
        if (!(ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property))) {
          return false;
        }
        const { name } = property;
        return !ts.isComputedPropertyName(name) || checker.getTypeAtLocation(name.expression).isStringLiteral();
      });

    const judgeTable = (node: TSESTree.VariableDeclarator): void => {
      const declaration = toTs.get(node);
      const literal = declaration.initializer === undefined ? undefined : tableLiteral(declaration.initializer);
      if (literal === undefined) {
        return;
      }
      // An accumulator the file builds under computed keys is not looked up: its seed rows are not its keys.
      if (isAccumulator(checker, program, declaration)) {
        return;
      }
      const { inner, asserted } = literal;
      const declared = declaration.type === undefined ? [] : [declaration.type];
      const partial = partialOf([...declared, ...asserted]);
      if (partial === undefined) {
        // Only a declared type throws the keys away: under `satisfies` the binding keeps its literal keys.
        reportOpenTable(node, declared, inner);
        return;
      }
      if (definesType(checker, declaration) || onlyEnumerated(checker, declaration)) {
        return;
      }
      const edits = totalTableEdits({ checker, program, declaration, annotation: partial.annotation, table: inner, keys: partial.keys });
      reportPartial(node.id, partial.keys, edits);
    };
    // A table nested in a declared object literal, typed Partial by the property's own annotation or by the slot the
    // enclosing literal fills. It has no binding of its own, so no reader to follow, and no fix.
    const judgeNestedTable = (node: TSESTree.Property): void => {
      const property = toTs.get(node);
      if (!ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name) || !inDeclaredLiteral(property)) {
        return;
      }
      const literal = tableLiteral(property.initializer);
      if (literal === undefined) {
        return;
      }
      const slot = checker.getContextualType(property.parent)?.getProperty(property.name.text)?.valueDeclaration;
      const declared = slot !== undefined && ts.isPropertySignature(slot) && slot.type !== undefined && ownDeclaration(slot) ? [slot.type] : [];
      const partial = partialOf([...declared, ...literal.asserted]);
      if (partial !== undefined) {
        reportPartial(node.key, partial.keys, undefined);
      }
    };
    const partialOf = (annotations: readonly ts.TypeNode[]): { readonly annotation: ts.TypeNode; readonly keys: ReadonlySet<string> } | undefined => {
      for (const annotation of annotations) {
        const keys = partialKeys(annotation, 0);
        if (keys !== undefined) {
          return { annotation, keys };
        }
      }
      return undefined;
    };
    // A Partial table over a closed union, with the total form as its fix where every reader is proven to answer the same.
    const reportPartial = (node: TSESTree.Node, keys: ReadonlySet<string>, edits: readonly TextEdit[] | undefined): void => {
      context.report({
        node,
        ...(edits === undefined ? {} : { fix: applyEdits(edits) }),
        message: `This lookup table is Partial over a closed union of ${String(keys.size)} members, so a missing member reads undefined and compiles clean. Type it total (\`satisfies Record<U, V | null>\`) and give each member without a value an explicit empty value.`,
      });
    };
    const reportOpenTable = (node: TSESTree.VariableDeclarator, annotations: readonly ts.TypeNode[], table: ts.ObjectLiteralExpression): void => {
      const open = annotations.some((candidate) => isTypedTable(checker, checker.getTypeFromTypeNode(candidate)) && !libraryTyped(candidate));
      if (open && allKeysStatic(table)) {
        context.report({
          node: node.id,
          message:
            "This lookup table spells every key but is typed to take any string key. Declare the keys as an `as const` tuple and type the table `Record<Key, V>` over it, so a reader's key is checked against the keys.",
        });
      }
    };

    const fromLibrary = (declaration: ts.Node): boolean => {
      const file = declaration.getSourceFile();
      return isLibrary(file) && !program.isSourceFileDefaultLibrary(file);
    };
    // The declarations of the type an annotation names as the whole table, through the standard library's wrappers
    // (`Readonly`, `NonNullable`) and an indexed access (`Props["components"]`). A `Record` fixes its keys in the
    // annotation itself, so it names none.
    const namedTable = (node: ts.TypeNode): readonly ts.Declaration[] => {
      if (ts.isParenthesizedTypeNode(node)) {
        return namedTable(node.type);
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        return namedTable(node.objectType);
      }
      return ts.isTypeReferenceNode(node) ? referencedTable(node) : [];
    };
    const referencedTable = (node: ts.TypeReferenceNode): readonly ts.Declaration[] => {
      const symbol = checker.getSymbolAtLocation(node.typeName);
      const declarations = symbol === undefined ? [] : (targetOf(checker, symbol).declarations ?? []);
      const standard = declarations.some((declaration) => program.isSourceFileDefaultLibrary(declaration.getSourceFile()));
      const [first] = node.typeArguments ?? [];
      if (!standard) {
        return declarations;
      }
      return symbol?.getName() === RECORD_TYPE || first === undefined ? [] : namedTable(first);
    };
    // Whether a library fixes the table's keys (`StreamdownProps["components"]`): they are the library's contract. Only
    // the key-fixing type counts, never a library type among the values (`Record<string, LucideIcon>` keys are ours).
    const libraryTyped = (annotation: ts.TypeNode): boolean => {
      const index = checker.getIndexInfoOfType(checker.getNonNullableType(checker.getTypeFromTypeNode(annotation)), ts.IndexKind.String);
      return index?.declaration === undefined ? namedTable(annotation).some(fromLibrary) : fromLibrary(index.declaration);
    };

    // An element read on a record our own source declares with a string index, by a key typed as string literals.
    const judgeLooseRead = (node: TSESTree.MemberExpression): void => {
      const { property, object } = node;
      if (!node.computed || property.type === AST_NODE_TYPES.Literal || property.type === AST_NODE_TYPES.TemplateLiteral || isWriteTarget(node)) {
        return;
      }
      const objectNode = toTs.get(object);
      const keyNode = toTs.get(property);
      if (ts.isExpression(objectNode) && ts.isExpression(keyNode)) {
        reportLooseRead(node, objectNode, keyNode);
      }
    };
    // A computed key in a destructuring of a declared value: `const { [k]: v } = bag` reads `bag[k]`.
    const judgeLooseDestructure = (node: TSESTree.Property): void => {
      const element = toTs.get(node);
      const pattern = element.parent;
      const holder = pattern.parent;
      if (!ts.isBindingElement(element) || element.propertyName === undefined || !ts.isComputedPropertyName(element.propertyName)) {
        return;
      }
      if (!(ts.isVariableDeclaration(holder) && holder.name === pattern && holder.initializer !== undefined)) {
        return;
      }
      const key = element.propertyName.expression;
      if (ts.isStringLiteralLike(key)) {
        return;
      }
      reportLooseRead(node, holder.initializer, key);
    };
    // A record read by a typed key, when the record takes any string key and our own source declares it: a binding, a
    // property, or a call whose signature we declare.
    const reportLooseRead = (node: TSESTree.Node, objectNode: ts.Expression, keyNode: ts.Expression): void => {
      const key = literalValues(checker, checker.getTypeAtLocation(keyNode));
      if (key === undefined || !isTypedTable(checker, checker.getTypeAtLocation(objectNode)) || !ownSource(peeled(objectNode).inner)) {
        return;
      }
      context.report({
        node,
        message: `\`${objectNode.getText()}\` takes any string key, but it is read by \`${keyNode.getText()}\`, a key typed as ${[...key].map((value) => JSON.stringify(value)).join(" | ")}. Type the record by its keys (a \`Record\` over the key union, or the interface that declares them), so a renamed key fails tsc here instead of reading undefined.`,
      });
    };
    const ownSource = (objectNode: ts.Expression): boolean => {
      if (ts.isCallExpression(objectNode)) {
        const declared = checker.getResolvedSignature(objectNode)?.declaration;
        return declared !== undefined && !ts.isJSDocSignature(declared) && ownDeclaration(declared);
      }
      const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(objectNode) ? objectNode.name : objectNode);
      const declarations = symbol === undefined ? [] : (targetOf(checker, symbol).declarations ?? []);
      return declarations.length > 0 && declarations.every(ownDeclaration);
    };

    const reader: BranchReader = {
      checker,
      typeOf: (node) => checker.getTypeAtLocation(toTs.get(node)),
      declaredTypeOf: (node) => {
        const tsNode = toTs.get(node);
        const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(tsNode) ? tsNode.name : tsNode);
        return symbol === undefined ? checker.getTypeAtLocation(tsNode) : checker.getTypeOfSymbol(symbol);
      },
      textOf,
    };
    // Whether the branch maps the subject's union onto another closed vocabulary: each arm yields one member of the
    // string-literal union its slot is typed by (a tone, a task, a state). The untested arm then decides a word for every
    // member it takes, and a total `Record` over the subject's union is the form tsc checks. An arm that yields anything
    // else (a value of its own shape, a call, prose, nothing) is a special case beside the general one, which no type
    // tells from a defect.
    const yieldsVocabularyWord = (arm: TSESTree.Expression | undefined): boolean => {
      const word = arm === undefined ? undefined : toTs.get(arm);
      if (word === undefined) {
        return false;
      }
      const value = checker.getTypeAtLocation(word);
      const slot = ts.isExpression(word) ? (checker.getContextualType(word) ?? inferredReturnSlot(checker, word)) : undefined;
      const vocabulary = slot === undefined ? undefined : literalValues(checker, slot);
      return value.isStringLiteral() && vocabulary !== undefined && vocabulary.size >= VOCABULARY_MIN_MEMBERS && vocabulary.has(value.value);
    };
    const judgeTail = (head: TSESTree.Node, branch: Branch, chainTests: readonly TSESTree.Expression[]): void => {
      const tested = unionTestOf(reader, branch.test);
      // `typeof` answers a runtime type, not a member of a vocabulary.
      if (tested === undefined || isTypeofTest(tested) || !(yieldsVocabularyWord(branch.yes) && yieldsVocabularyWord(branch.no))) {
        return;
      }
      // Two or more tests on the subject are a dispatch chain, `orb/closed-union-dispatch`'s to judge.
      const sameSubject = chainTests.filter((other) => {
        const otherTest = unionTestOf(reader, other);
        return otherTest !== undefined && textOf(otherTest.subject) === textOf(tested.subject);
      });
      if (sameSubject.length > 1) {
        return;
      }
      const members = literalValues(checker, checker.getTypeAtLocation(toTs.get(tested.subject)));
      if (members === undefined || members.size < ABSORBING_UNION_MIN_MEMBERS) {
        return;
      }
      const rest = [...members].filter((member) => !tested.tested.has(member));
      if (rest.length < ABSORBED_MIN_MEMBERS) {
        return;
      }
      const arm = tested.equal ? "untested arm" : "arm the test holds in";
      context.report({
        node: head,
        message: `This branch on \`${textOf(tested.subject)}\` tests ${[...tested.tested].map((value) => JSON.stringify(value)).join(", ")} of a closed union of ${String(members.size)} members; its ${arm} takes ${rest.map((value) => JSON.stringify(value)).join(", ")} and will take the next member too. Dispatch with a switch that ends in assertNever(...), or a total Record over the union, so a new member fails tsc here.`,
      });
    };

    const judgePredicate = (node: TSESTree.FunctionDeclaration | TSESTree.FunctionExpression | TSESTree.ArrowFunctionExpression): void => {
      const fn = toTs.get(node);
      const predicate = fn.type;
      if (predicate === undefined || !ts.isTypePredicateNode(predicate) || predicate.assertsModifier !== undefined || predicate.type === undefined) {
        return;
      }
      const narrowed = closedKeys(literalValues(checker, checker.getTypeFromTypeNode(predicate.type)));
      if (narrowed === undefined || !ts.isIdentifier(predicate.parameterName) || fn.body === undefined) {
        return;
      }
      if (answersMembership(checker, fn, predicate.parameterName.text, narrowed)) {
        return;
      }
      const edit = tuplePredicateEdit({ checker, fn, narrowedType: predicate.type, parameter: predicate.parameterName.text });
      context.report({
        node: node.returnType ?? node,
        ...(edit === undefined ? {} : { fix: applyEdits([edit]) }),
        message: `This predicate narrows to ${String(narrowed.size)} string literals by hand, so a member added to the narrowed type passes tsc and answers false at run time. Build it from the union's tuple: return TUPLE.includes(${predicate.parameterName.text}) (or a Set's has, or \`in\` a total table) over a collection whose members are exactly the narrowed type.`,
      });
    };

    return {
      "ObjectExpression > Property"(node: TSESTree.Property): void {
        judgeNestedTable(node);
        const property = toTs.get(node);
        if (!(ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property))) {
          return;
        }
        const name = axisName(property.name);
        if (name === undefined) {
          return;
        }
        const source = projectedType(checker, property, name);
        const vocabulary = source === undefined ? undefined : checker.getNonNullableType(source);
        if (vocabulary?.isUnion() !== true || !vocabulary.types.every((part) => part.isStringLiteral())) {
          return;
        }
        const slot = checker.getContextualType(property.parent)?.getProperty(name);
        const field = slot?.valueDeclaration;
        if (slot === undefined || field === undefined || !ts.isPropertySignature(field) || isLibrary(field.getSourceFile())) {
          return;
        }
        const assigned = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(slot, property));
        if (assigned.flags === ts.TypeFlags.String) {
          context.report({ node: node.key, message: `Derive the projected ${name} field from its closed source vocabulary.` });
        }
      },
      "VariableDeclaration[kind!='var'] > VariableDeclarator": judgeTable,
      "MemberExpression[computed=true]": judgeLooseRead,
      "ObjectPattern > Property[computed=true]": judgeLooseDestructure,
      IfStatement: (node: TSESTree.IfStatement): void => {
        if (node.parent.type === AST_NODE_TYPES.IfStatement && node.parent.alternate === node) {
          return;
        }
        if (node.alternate === null) {
          const early = earlyReturnBranch(node, textOf);
          if (early !== undefined) {
            judgeTail(node, early.branch, early.tests);
          }
          return;
        }
        const tests: TSESTree.Expression[] = [node.test];
        for (let next: TSESTree.Statement | null = node.alternate; next?.type === AST_NODE_TYPES.IfStatement; next = next.alternate) {
          tests.push(next.test);
        }
        judgeTail(node, { test: node.test, ...pairedArms(armValueOf(node.consequent, textOf), armValueOf(node.alternate, textOf)) }, tests);
      },
      ConditionalExpression: (node: TSESTree.ConditionalExpression): void => {
        if (node.parent.type === AST_NODE_TYPES.ConditionalExpression && node.parent.alternate === node) {
          return;
        }
        const tests: TSESTree.Expression[] = [node.test];
        for (let next: TSESTree.Expression = node.alternate; next.type === AST_NODE_TYPES.ConditionalExpression; next = next.alternate) {
          tests.push(next.test);
        }
        judgeTail(node, { test: node.test, yes: node.consequent, no: node.alternate }, tests);
      },
      "FunctionDeclaration, FunctionExpression, ArrowFunctionExpression": judgePredicate,
    };
  },
};

// The left side of an assignment, or the operand of `delete`: a write into the record, not a read of it.
function isWriteTarget(node: TSESTree.MemberExpression): boolean {
  const { parent } = node;
  return (
    (parent.type === AST_NODE_TYPES.AssignmentExpression && parent.left === node) ||
    (parent.type === AST_NODE_TYPES.UnaryExpression && parent.operator === "delete") ||
    parent.type === AST_NODE_TYPES.UpdateExpression
  );
}
