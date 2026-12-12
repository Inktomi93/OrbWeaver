// The autofixes `orb/closed-vocabulary` offers where the fix is mechanical: a Partial lookup table made total with
// explicit `null` rows, and a hand-written predicate rewritten as one membership read on the tuple its narrowed type is
// derived from. Each fix returns undefined when the site needs a decision: a table another file can read by `keyof`,
// a key union reached through a shared alias, or a predicate whose type names no tuple in scope.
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
    return rest === undefined ? undefined : [{ range: [node.questionToken.getStart(), node.questionToken.getEnd()], text: "" }, ...rest];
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

const isExported = (declaration: ts.VariableDeclaration): boolean => {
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

// Every identifier in the file that resolves to `symbol`, the declaring name excluded.
function referencesTo(checker: ts.TypeChecker, source: ts.SourceFile, symbol: ts.Symbol, declared: ts.Node): readonly ts.Identifier[] {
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

// The `undefined` a comparison of `value` names, as the edit that makes it `null`.
function undefinedOperand(value: ts.Expression): TextEdit | undefined {
  const { parent } = value;
  if (!(ts.isBinaryExpression(parent) && EQUALITY.has(parent.operatorToken.kind))) {
    return undefined;
  }
  const other = parent.left === value ? parent.right : parent.left;
  return ts.isIdentifier(other) && other.text === UNDEFINED ? { range: [other.getStart(), other.getEnd()], text: NULL } : undefined;
}

// The edits that move each reader's "no row" test from `undefined` to `null`: a test on the row read itself, or on the
// const the row is read into. Undefined when the table is used other than by a row read (enumerated, passed, `in`), whose
// meaning a null row changes.
function readerEdits(checker: ts.TypeChecker, name: ts.Identifier): readonly TextEdit[] | undefined {
  const source = name.getSourceFile();
  const symbol = checker.getSymbolAtLocation(name);
  if (symbol === undefined) {
    return undefined;
  }
  const edits: TextEdit[] = [];
  for (const reference of referencesTo(checker, source, symbol, name)) {
    const read = reference.parent;
    const isRowRead = (ts.isElementAccessExpression(read) || ts.isPropertyAccessExpression(read)) && read.expression === reference;
    if (!isRowRead) {
      return undefined;
    }
    const direct = undefinedOperand(read);
    if (direct !== undefined) {
      edits.push(direct);
    }
    const holder = read.parent;
    if (ts.isVariableDeclaration(holder) && holder.initializer === read && ts.isIdentifier(holder.name)) {
      const held = checker.getSymbolAtLocation(holder.name);
      const tests = held === undefined ? [] : referencesTo(checker, source, held, holder.name).map(undefinedOperand);
      edits.push(...tests.flatMap((edit) => (edit === undefined ? [] : [edit])));
    }
  }
  return edits;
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
