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
  const missing = [...keys].filter((key) => !spelled.has(key));
  if (retyped === undefined) {
    return undefined;
  }
  // Each missing member follows the last row, so an existing trailing comma stays after the new last row.
  const last = table.properties.at(-1);
  const rows = missing.map((key) => `, ${BARE_KEY.test(key) ? key : JSON.stringify(key)}: null`).join("");
  return missing.length === 0 || last === undefined ? retyped : [...retyped, { range: [last.getEnd(), last.getEnd()], text: rows }];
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

/** The edit that rewrites a predicate's body as `TUPLE.includes(parameter)`, or undefined when no tuple of its narrowed
 *  type is in scope at the predicate or the body is more than one returned expression. */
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
  const read = `${tuple.text}.includes(${parameter})`;
  if (!ts.isBlock(body)) {
    return { range: [body.getStart(), body.getEnd()], text: read };
  }
  const [only] = body.statements;
  return body.statements.length === 1 && only !== undefined && ts.isReturnStatement(only) && only.expression !== undefined
    ? { range: [only.expression.getStart(), only.expression.getEnd()], text: read }
    : undefined;
}

/** An ESLint fix that applies text edits. */
export const applyEdits =
  (edits: readonly TextEdit[]): RuleFixer =>
  (fixer): RuleTextEdit[] =>
    edits.map(({ range, text }) => fixer.replaceTextRange([range[0], range[1]], text));
