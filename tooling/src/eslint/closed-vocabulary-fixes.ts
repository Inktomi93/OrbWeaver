// The autofixes `orb/closed-vocabulary` offers where the fix is mechanical: a Partial lookup table made total with
// explicit `null` rows, and a hand-written predicate rewritten as one membership read on the tuple its narrowed type is
// derived from. Each fix returns undefined when the site needs a decision: a table another file can read by `keyof`,
// a key union reached through a shared alias, a row value that reaches a use whose answer a `null` row could change
// (`typeof`, a call argument, an exported helper), or a predicate whose type names no tuple in scope. The finding stays.
import type { RuleFixer, RuleTextEdit } from "@eslint/core";
import ts from "typescript";
import { targetOf } from "./literal-types.ts";

/** One text edit, by the character range it replaces. */
export interface TextEdit {
  readonly range: readonly [number, number];
  readonly text: string;
}

const PARTIAL = "Partial";
const READONLY = "Readonly";
const RECORD = "Record";
const INCLUDES = "includes";
const OPTIONAL_MARK = "?";
// A key spelled bare in an object literal; anything else is quoted.
const BARE_KEY = /^[a-z][A-Za-z0-9]*$/u;

const isLibGeneric = (checker: ts.TypeChecker, program: ts.Program, node: ts.TypeReferenceNode, name: string): boolean => {
  const symbol = checker.getSymbolAtLocation(node.typeName);
  return (
    symbol?.getName() === name &&
    (targetOf(checker, symbol).declarations ?? []).some((declaration) => program.isSourceFileDefaultLibrary(declaration.getSourceFile()))
  );
};

// The edits that turn a `Record<U, V>` or an optional mapped type into its total form, through `Readonly`.
function totalRecord(checker: ts.TypeChecker, program: ts.Program, node: ts.TypeNode): readonly TextEdit[] | undefined {
  if (ts.isMappedTypeNode(node)) {
    return node.type === undefined ? undefined : [{ range: [node.type.getEnd(), node.type.getEnd()], text: " | null" }];
  }
  if (!ts.isTypeReferenceNode(node)) {
    return undefined;
  }
  const [first, second] = node.typeArguments ?? [];
  if (isLibGeneric(checker, program, node, RECORD) && second !== undefined) {
    return [{ range: [second.getEnd(), second.getEnd()], text: " | null" }];
  }
  return isLibGeneric(checker, program, node, READONLY) && first !== undefined ? totalRecord(checker, program, first) : undefined;
}

// The edits that drop `Partial` (or a mapped type's `?`) from a table annotation and make its value type admit `null`.
function totalAnnotation(checker: ts.TypeChecker, program: ts.Program, node: ts.TypeNode): readonly TextEdit[] | undefined {
  if (ts.isMappedTypeNode(node) && node.questionToken !== undefined) {
    const rest = totalRecord(checker, program, node);
    // A `+?` modifier is a `+` token whose `?` follows it; both go.
    const { questionToken } = node;
    const start = questionToken.getStart();
    const end =
      questionToken.kind === ts.SyntaxKind.PlusToken ? node.getSourceFile().text.indexOf(OPTIONAL_MARK, questionToken.getEnd()) + 1 : questionToken.getEnd();
    return rest === undefined ? undefined : [{ range: [start, end], text: "" }, ...rest];
  }
  if (!ts.isTypeReferenceNode(node)) {
    return undefined;
  }
  const [first] = node.typeArguments ?? [];
  if (first !== undefined && isLibGeneric(checker, program, node, PARTIAL)) {
    const rest = totalRecord(checker, program, first);
    // `Partial<` and its closing `>` go; the argument stays, made total.
    return rest === undefined
      ? undefined
      : [{ range: [node.getStart(), first.getStart()], text: "" }, ...rest, { range: [first.getEnd(), node.getEnd()], text: "" }];
  }
  return first !== undefined && isLibGeneric(checker, program, node, READONLY) ? totalAnnotation(checker, program, first) : undefined;
}

// Whether the file reads the table's own type (`keyof typeof T`, `(typeof T)[K]`): a total table changes that type.
function readsOwnType(source: ts.SourceFile, name: string): boolean {
  const visit = (node: ts.Node): boolean =>
    (ts.isTypeQueryNode(node) && ts.isIdentifier(node.exprName) && node.exprName.text === name) || ts.forEachChild(node, visit) === true;
  return visit(source);
}

/** Whether a variable's statement is exported. */
export const isExported = (declaration: ts.VariableDeclaration): boolean => {
  const statement = declaration.parent.parent;
  return ts.isVariableStatement(statement) && (ts.getModifiers(statement) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
};

const UNDEFINED = "undefined";
const NULL = "null";
const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

/** Every identifier in the file that resolves to `symbol`, the declaring name excluded. */
export function referencesTo(checker: ts.TypeChecker, source: ts.SourceFile, symbol: ts.Symbol, declared: ts.Node): readonly ts.Identifier[] {
  const found: ts.Identifier[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node !== declared && checker.getSymbolAtLocation(node) === symbol) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

// What a row value meets where it is used. A missing row read `undefined` and now reads `null`; a use either answers the
// same for both, has an edit that makes it answer the same, or is refused, which refuses the whole fix.
const REFUSED = "refused";
type UseEdits = readonly TextEdit[] | typeof REFUSED;

const isNullish = (expression: ts.Expression): boolean =>
  (ts.isIdentifier(expression) && expression.text === UNDEFINED) || expression.kind === ts.SyntaxKind.NullKeyword;

/** The function a value is returned from: the `return` it is the operand of, or the arrow it is the expression body of. */
export function returnedFrom(value: ts.Expression): ts.SignatureDeclaration | undefined {
  const { parent } = value;
  if (ts.isArrowFunction(parent) && parent.body === value) {
    return parent;
  }
  return ts.isReturnStatement(parent) ? ts.findAncestor(parent, ts.isFunctionLike) : undefined;
}

// The name a function is reachable by in its file: a declaration's own name, or the const it is the initializer of.
function functionName(fn: ts.SignatureDeclaration): ts.Identifier | undefined {
  if (ts.isFunctionDeclaration(fn)) {
    return fn.name;
  }
  const holder = fn.parent;
  return ts.isVariableDeclaration(holder) && holder.initializer === fn && ts.isIdentifier(holder.name) ? holder.name : undefined;
}

const isConstDeclaration = (declaration: ts.VariableDeclaration): boolean =>
  ts.isVariableDeclarationList(declaration.parent) && declaration.parent.getFirstToken()?.kind === ts.SyntaxKind.ConstKeyword;

interface UseWalk {
  readonly checker: ts.TypeChecker;
  readonly source: ts.SourceFile;
  // The helper functions already followed, so a recursive helper ends the walk.
  readonly followed: Set<ts.Node>;
}

// The edits every reference of a held name needs, or refused.
function heldUses(walk: UseWalk, name: ts.Identifier): UseEdits {
  const held = walk.checker.getSymbolAtLocation(name);
  if (held === undefined) {
    return REFUSED;
  }
  return joinUses(referencesTo(walk.checker, walk.source, held, name).map((reference) => valueUses(walk, reference)));
}

const joinUses = (uses: readonly UseEdits[]): UseEdits => (uses.some((use) => use === REFUSED) ? REFUSED : uses.flatMap((use) => (use === REFUSED ? [] : use)));

// The edits a function's callers need when it returns a row value: each reference is a call, classified as a value.
function returnedUses(walk: UseWalk, fn: ts.SignatureDeclaration): UseEdits {
  const name = functionName(fn);
  const declaration = name?.parent;
  const exported = declaration !== undefined && ts.isVariableDeclaration(declaration) ? isExported(declaration) : isExportedFunction(fn);
  if (name === undefined || fn.type !== undefined || exported || !returnsOnlyThat(fn)) {
    return REFUSED;
  }
  if (walk.followed.has(fn)) {
    return [];
  }
  walk.followed.add(fn);
  const symbol = walk.checker.getSymbolAtLocation(name);
  if (symbol === undefined) {
    return REFUSED;
  }
  return joinUses(
    referencesTo(walk.checker, walk.source, symbol, name).map((reference) => {
      const call = reference.parent;
      return ts.isCallExpression(call) && call.expression === reference ? valueUses(walk, call) : REFUSED;
    }),
  );
}

// Whether the function's one result is the value it returns: an expression body, or a block of that one `return`. A
// second return, or a fall-through, gives a caller values that are not the row.
function returnsOnlyThat(fn: ts.SignatureDeclaration): boolean {
  const body = ts.isFunctionDeclaration(fn) || ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) ? fn.body : undefined;
  const [only] = body !== undefined && ts.isBlock(body) ? body.statements : [];
  return body !== undefined && (!ts.isBlock(body) || (body.statements.length === 1 && only !== undefined && ts.isReturnStatement(only)));
}

const isExportedFunction = (fn: ts.SignatureDeclaration): boolean =>
  ts.isFunctionDeclaration(fn) && (ts.getModifiers(fn) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);

// A test position, where `null` and `undefined` are both falsy.
const isTested = (parent: ts.Node, value: ts.Expression): boolean =>
  ((ts.isIfStatement(parent) || ts.isWhileStatement(parent)) && parent.expression === value) ||
  (ts.isConditionalExpression(parent) && parent.condition === value) ||
  (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken);

// A chained read of the value: an optional chain answers `undefined` for both, a plain one cannot compile on a Partial row.
const isChainedOn = (parent: ts.Node, value: ts.Expression): parent is ts.PropertyAccessExpression | ts.ElementAccessExpression | ts.CallExpression =>
  (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent) || ts.isCallExpression(parent)) && parent.expression === value;

const isConstHolder = (parent: ts.Node, value: ts.Expression): parent is ts.VariableDeclaration & { readonly name: ts.Identifier } =>
  ts.isVariableDeclaration(parent) && parent.initializer === value && ts.isIdentifier(parent.name) && isConstDeclaration(parent);

// The edits that keep one use of a row value answering as it did when a missing row read `undefined`.
function valueUses(walk: UseWalk, value: ts.Expression): UseEdits {
  const { parent } = value;
  if (isTested(parent, value)) {
    return [];
  }
  if (ts.isParenthesizedExpression(parent) || ts.isNonNullExpression(parent)) {
    return valueUses(walk, parent);
  }
  // A ternary arm merges the row value with the other arm's: a test on the result would also meet that arm's own
  // `undefined`, which a `null` rewrite would flip.
  if (ts.isConditionalExpression(parent)) {
    return REFUSED;
  }
  if (isChainedOn(parent, value)) {
    return parent.questionDotToken === undefined ? REFUSED : [];
  }
  if (ts.isBinaryExpression(parent)) {
    return binaryUses(walk, parent, value);
  }
  // An exported const hands the value to readers in other files.
  if (isConstHolder(parent, value)) {
    return isExported(parent) ? REFUSED : heldUses(walk, parent.name);
  }
  const fn = returnedFrom(value);
  return fn === undefined ? REFUSED : returnedUses(walk, fn);
}

const LOOSE_EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);
// The operators that replace a missing value with their right side.
const REPLACING = new Set([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken]);

// A comparison of the value with `other`: a loose one answers the same for both nullish values, a strict one with
// `undefined` moves to `null`, and one with a value that may be nullish itself is refused.
function comparedUses(walk: UseWalk, loose: boolean, other: ts.Expression): UseEdits {
  if (!isNullish(other)) {
    const type = walk.checker.getTypeAtLocation(other);
    return loose || type === walk.checker.getNonNullableType(type) ? [] : REFUSED;
  }
  if (loose) {
    return [];
  }
  return ts.isIdentifier(other) ? [{ range: [other.getStart(), other.getEnd()], text: NULL }] : REFUSED;
}

function binaryUses(walk: UseWalk, parent: ts.BinaryExpression, value: ts.Expression): UseEdits {
  const operator = parent.operatorToken.kind;
  if (EQUALITY.has(operator)) {
    return comparedUses(walk, LOOSE_EQUALITY.has(operator), parent.left === value ? parent.right : parent.left);
  }
  // `??` and `||` replace a missing row with their right side, whatever it is; any other combination merges the row value
  // with another value.
  return REPLACING.has(operator) && parent.left === value ? [] : REFUSED;
}

// The edits that move each reader's "no row" test from `undefined` to `null`, following the row value through consts
// and the one-return helpers that return it. Undefined when any reference is not a row read (enumerated, passed, `in`), or
// a row value reaches a use the walk cannot prove unchanged (`typeof`, a call argument, an exported helper).
function readerEdits(checker: ts.TypeChecker, name: ts.Identifier): readonly TextEdit[] | undefined {
  const source = name.getSourceFile();
  const symbol = checker.getSymbolAtLocation(name);
  if (symbol === undefined) {
    return undefined;
  }
  const walk: UseWalk = { checker, source, followed: new Set() };
  const uses = referencesTo(checker, source, symbol, name).map((reference): UseEdits => {
    const read = reference.parent;
    const isRowRead = (ts.isElementAccessExpression(read) || ts.isPropertyAccessExpression(read)) && read.expression === reference;
    return isRowRead ? valueUses(walk, read) : REFUSED;
  });
  const joined = joinUses(uses);
  return joined === REFUSED ? undefined : joined;
}

/** The edits that make a Partial table total, or undefined when another reader could depend on its keys. */
export function totalTableEdits(args: {
  readonly checker: ts.TypeChecker;
  readonly program: ts.Program;
  readonly declaration: ts.VariableDeclaration;
  readonly annotation: ts.TypeNode;
  readonly table: ts.ObjectLiteralExpression;
  readonly keys: ReadonlySet<string>;
}): readonly TextEdit[] | undefined {
  const { checker, program, declaration, annotation, table, keys } = args;
  if (!ts.isIdentifier(declaration.name) || isExported(declaration) || readsOwnType(declaration.getSourceFile(), declaration.name.text)) {
    return undefined;
  }
  const spelled = new Set(
    table.properties.flatMap((property) =>
      property.name !== undefined && (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) ? [property.name.text] : [],
    ),
  );
  if (spelled.size !== table.properties.length) {
    return undefined;
  }
  const retyped = totalAnnotation(checker, program, annotation);
  const readers = readerEdits(checker, declaration.name);
  const missing = [...keys].filter((key) => !spelled.has(key));
  if (retyped === undefined || readers === undefined) {
    return undefined;
  }
  // Each missing member follows the last row, so an existing trailing comma stays after the new last row.
  const last = table.properties.at(-1);
  const rows = missing.map((key) => `, ${BARE_KEY.test(key) ? key : JSON.stringify(key)}: null`).join("");
  return missing.length === 0 || last === undefined
    ? [...retyped, ...readers]
    : [...retyped, { range: [last.getEnd(), last.getEnd()], text: rows }, ...readers];
}

// The tuple a narrowed type is derived from: `(typeof X)[number]`, or an alias of it.
function tupleOf(checker: ts.TypeChecker, node: ts.TypeNode): ts.Identifier | undefined {
  if (ts.isIndexedAccessTypeNode(node)) {
    const object = ts.isParenthesizedTypeNode(node.objectType) ? node.objectType.type : node.objectType;
    return node.indexType.kind === ts.SyntaxKind.NumberKeyword && ts.isTypeQueryNode(object) && ts.isIdentifier(object.exprName) ? object.exprName : undefined;
  }
  if (!ts.isTypeReferenceNode(node)) {
    return undefined;
  }
  const symbol = checker.getSymbolAtLocation(node.typeName);
  const alias = symbol === undefined ? undefined : targetOf(checker, symbol).declarations?.find(ts.isTypeAliasDeclaration);
  return alias === undefined ? undefined : tupleOf(checker, alias.type);
}

/** The edit that rewrites a predicate's body as one membership read on its tuple, or undefined when no tuple of its
 *  narrowed type is in scope at the predicate or the body is anything but literal equalities on the parameter. */
export function tuplePredicateEdit(args: {
  readonly checker: ts.TypeChecker;
  readonly fn: ts.SignatureDeclaration & { readonly body?: ts.ConciseBody | undefined };
  readonly narrowedType: ts.TypeNode;
  readonly parameter: string;
}): TextEdit | undefined {
  const { checker, fn, narrowedType, parameter } = args;
  const tuple = tupleOf(checker, narrowedType);
  const declared = tuple === undefined ? undefined : checker.getSymbolAtLocation(tuple);
  const inScope = tuple === undefined ? undefined : checker.resolveName(tuple.text, fn, ts.SymbolFlags.Value, false);
  const { body } = fn;
  if (
    tuple === undefined ||
    declared === undefined ||
    inScope === undefined ||
    targetOf(checker, inScope) !== targetOf(checker, declared) ||
    body === undefined
  ) {
    return undefined;
  }
  const returned = returnedOf(body);
  if (returned === undefined || !isEqualityChain(returned, parameter)) {
    return undefined;
  }
  const read = acceptsParameter(checker, tuple, fn, parameter)
    ? `${tuple.text}.includes(${parameter})`
    : `${tuple.text}.some((member) => member === ${parameter})`;
  return { range: [returned.getStart(), returned.getEnd()], text: read };
}

// The one expression a function body returns: an expression body, or a block of one `return`.
function returnedOf(body: ts.ConciseBody): ts.Expression | undefined {
  if (!ts.isBlock(body)) {
    return body;
  }
  const [only] = body.statements;
  return body.statements.length === 1 && only !== undefined && ts.isReturnStatement(only) ? only.expression : undefined;
}

// Whether the body only compares the parameter with string literals (`p === "a" || p === "b"`): the one body the
// membership read says the same thing as. Any other body asks something more, and stays a hand fix.
function isEqualityChain(expression: ts.Expression, parameter: string): boolean {
  const inner = ts.isParenthesizedExpression(expression) ? expression.expression : expression;
  if (!ts.isBinaryExpression(inner)) {
    return false;
  }
  if (inner.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
    return isEqualityChain(inner.left, parameter) && isEqualityChain(inner.right, parameter);
  }
  const named = (side: ts.Expression): boolean => ts.isIdentifier(side) && side.text === parameter;
  const sides = [inner.left, inner.right];
  return inner.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken && sides.some(named) && sides.some((side) => ts.isStringLiteralLike(side));
}

// Whether the tuple's `includes` takes the parameter as typed: a project without the widened library signature takes
// only the tuple's own members, so the fix spells the read as `some` there.
function acceptsParameter(checker: ts.TypeChecker, tuple: ts.Identifier, fn: ts.SignatureDeclaration, parameter: string): boolean {
  const declared = fn.parameters.find((candidate) => ts.isIdentifier(candidate.name) && candidate.name.text === parameter);
  const includes = checker.getTypeAtLocation(tuple).getProperty(INCLUDES);
  const [signature] = includes === undefined ? [] : checker.getTypeOfSymbolAtLocation(includes, tuple).getCallSignatures();
  const [accepted] = signature?.getParameters() ?? [];
  return (
    declared !== undefined &&
    accepted !== undefined &&
    checker.isTypeAssignableTo(checker.getTypeAtLocation(declared.name), checker.getTypeOfSymbolAtLocation(accepted, tuple))
  );
}

/** An ESLint fix that applies text edits. */
export const applyEdits =
  (edits: readonly TextEdit[]): RuleFixer =>
  (fixer): RuleTextEdit[] =>
    edits.map(({ range, text }) => fixer.replaceTextRange([range[0], range[1]], text));
