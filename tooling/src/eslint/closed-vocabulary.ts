// A closed string union keeps its vocabulary wherever it is copied, looked up, branched on or narrowed to, so a new member
// fails `tsc` at every site that handles the union (Spine-TypeScript-and-Patterns §3; inference-model-facts-detail
// standard 1). The rule refuses six shapes:
//
// - a projection that copies a closed `kind`, `status` or `role` into a plain `string` slot;
// - a lookup table, a `const` whose initializer is an object literal, declared `Partial` over a closed union's keys
//   (`Partial<Record<U, V>>`, `{ [K in U]?: V }`): a missing member reads `undefined` and compiles clean; the total table
//   states it with an explicit empty value instead;
// - a lookup table whose keys are all spelled in its initializer but whose declared type takes any string key
//   (`Record<string, V>`): its keys are a closed vocabulary the type throws away, so they belong in a tuple and the table
//   in a `Record` over it;
// - an element read on an object our own source declares with a string index, by a key typed as string literals (a
//   closed union, or a constant that names one key): the key is typed, the record is not, so a rename on the producer
//   side reads `undefined` with no error;
// - a single-test `if`/`else` or ternary on a closed string union of three or more members whose untested arm takes two
//   or more members and decides for them: that arm absorbs the next member too. The arm does not decide when either arm
//   yields `undefined`, `null`, `false` or a bare `return` (one member opts in or out), when it passes the subject on,
//   or when an arm reads a field the un-narrowed type lacks (the test narrows a variant). A chain of two or more
//   tests on one subject is `orb/closed-union-dispatch`'s, and a switch is `@typescript-eslint/switch-exhaustiveness-check`'s;
// - a hand-written `x is T` predicate narrowing to two or more string literals: a member added to `T` passes `tsc` and
//   the predicate answers false for it at run time. A predicate is built from the union when its body reads a
//   collection whose members are exactly `T` (`includes`, `has`, `some(m => m === x)`, `in`, `Object.hasOwn`), reads a
//   table total over its closed parameter, or rules members out of its closed parameter (`x !== "a"`).
//
// A table or record a library declares is the library's contract and passes; so does a slot of one member.
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { applyEdits, totalTableEdits, tuplePredicateEdit } from "./closed-vocabulary-fixes.ts";
import { librarySources } from "./library-source.ts";
import { isStringIndexed, keysOf, literalValues, probedMemberType, targetOf } from "./literal-types.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const AXIS_NAME = /^(?:kind|status|role)$|[a-z](?:Kind|Status|Role)$/u;
// A union of two members has one `else`, the other member, which `tsc` names at every read of it.
const ABSORBING_UNION_MIN_MEMBERS = 3;
// An arm that takes one member is that member, narrowed; two or more is an `else` that will take the next one too.
const ABSORBED_MIN_MEMBERS = 2;
const SAFE_PARSE = "safeParse";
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

// The expression under `as`, `satisfies`, `!` and parentheses, with each `satisfies` type it passed.
function peeled(expression: ts.Expression): { readonly inner: ts.Expression; readonly satisfied: readonly ts.TypeNode[] } {
  const satisfied: ts.TypeNode[] = [];
  let inner = expression;
  while (ts.isAsExpression(inner) || ts.isSatisfiesExpression(inner) || ts.isParenthesizedExpression(inner) || ts.isNonNullExpression(inner)) {
    if (ts.isSatisfiesExpression(inner)) {
      satisfied.push(inner.type);
    }
    inner = inner.expression;
  }
  return { inner, satisfied };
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
  // A guard before the read (`typeof p === "string" && …`, `p !== undefined && …`) narrows the input, not the answer.
  if (ts.isBinaryExpression(inner) && inner.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && builtPredicate(checker, shape, inner.right)) {
    return true;
  }
  if (
    sameSet(probedMembers(checker, parameter, inner), narrowed) ||
    sameSet(delegatedMembers(checker, parameter, inner), narrowed) ||
    readsTotalTable(checker, shape, inner)
  ) {
    return true;
  }
  // A predicate that rules members out of a closed parameter answers true for a member the parameter gains.
  const excluded = excludedLiterals(checker, parameter, inner);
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

interface Branch {
  readonly test: TSESTree.Expression;
  readonly yes: TSESTree.Node;
  readonly no: TSESTree.Node;
}

const isTypeofTest = ({ subject }: UnionTest): boolean => subject.type === AST_NODE_TYPES.UnaryExpression && subject.operator === "typeof";

// The arm the tested members reach, and the arm every other member reaches.
const armsOf = (tested: UnionTest, branch: Branch): { readonly special: TSESTree.Node; readonly absorbing: TSESTree.Node } =>
  tested.equal ? { special: branch.yes, absorbing: branch.no } : { special: branch.no, absorbing: branch.yes };

// An arm that yields no value of its own: `undefined`, `null`, `false`, an empty block or a bare `return`, alone or as
// the one statement of its block.
function yieldsNothing(arm: TSESTree.Node): boolean {
  switch (arm.type) {
    case AST_NODE_TYPES.Identifier:
      return arm.name === "undefined";
    case AST_NODE_TYPES.Literal:
      return arm.value === null || arm.value === false;
    case AST_NODE_TYPES.ReturnStatement:
      return arm.argument === null || yieldsNothing(arm.argument);
    case AST_NODE_TYPES.ExpressionStatement:
      return yieldsNothing(arm.expression);
    case AST_NODE_TYPES.BlockStatement:
      return arm.body.length === 0 || (arm.body.length === 1 && arm.body[0] !== undefined && yieldsNothing(arm.body[0]));
    default:
      return false;
  }
}

function someDescendant(root: ts.Node, found: (node: ts.Node) => boolean): boolean {
  return found(root) || (ts.forEachChild(root, (child) => (someDescendant(child, found) ? true : undefined)) ?? false);
}

// Whether the node or one of its descendants is an expression spelled `text`.
const readsText = (root: ts.Node, text: string): boolean => someDescendant(root, (node) => ts.isExpression(node) && node.getText() === text);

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
      if (!ts.isVariableDeclaration(declaration) || declaration.initializer === undefined) {
        return;
      }
      const { inner, satisfied } = peeled(declaration.initializer);
      // An empty literal is an accumulator a loop fills, not a table that states its rows.
      if (!ts.isObjectLiteralExpression(inner) || inner.properties.length === 0) {
        return;
      }
      const annotations = [...(declaration.type === undefined ? [] : [declaration.type]), ...satisfied];
      if (!reportPartial(node, declaration, annotations, inner)) {
        reportOpenTable(node, annotations, inner);
      }
    };
    // A Partial table over a closed union, with the total form as its fix where no other reader could depend on its keys.
    const reportPartial = (
      node: TSESTree.VariableDeclarator,
      declaration: ts.VariableDeclaration,
      annotations: readonly ts.TypeNode[],
      table: ts.ObjectLiteralExpression,
    ): boolean => {
      const annotation = annotations.find((candidate) => partialKeys(candidate, 0) !== undefined);
      const partial = annotation === undefined ? undefined : partialKeys(annotation, 0);
      if (annotation === undefined || partial === undefined) {
        return false;
      }
      const edits = totalTableEdits({ checker, program, declaration, annotation, table, keys: partial });
      context.report({
        node: node.id,
        ...(edits === undefined ? {} : { fix: applyEdits(edits) }),
        message: `This lookup table is Partial over a closed union of ${String(partial.size)} members, so a missing member reads undefined and compiles clean. Type it total (\`satisfies Record<U, V | null>\`) and give each member without a value an explicit empty value.`,
      });
      return true;
    };
    const reportOpenTable = (node: TSESTree.VariableDeclarator, annotations: readonly ts.TypeNode[], table: ts.ObjectLiteralExpression): void => {
      const open = annotations.some((candidate) => isStringIndexed(checker, checker.getTypeFromTypeNode(candidate)));
      if (open && allKeysStatic(table)) {
        context.report({
          node: node.id,
          message:
            "This lookup table spells every key but is typed to take any string key. Declare the keys as an `as const` tuple and type the table `Record<Key, V>` over it, so a reader's key is checked against the keys.",
        });
      }
    };

    // An element read on a record our own source declares with a string index, by a key typed as string literals.
    const judgeLooseRead = (node: TSESTree.MemberExpression): void => {
      const { property, object } = node;
      if (!node.computed || property.type === AST_NODE_TYPES.Literal || property.type === AST_NODE_TYPES.TemplateLiteral || isWriteTarget(node)) {
        return;
      }
      const key = literalValues(checker, checker.getTypeAtLocation(toTs.get(property)));
      if (key === undefined || !isStringIndexed(checker, checker.getTypeAtLocation(toTs.get(object)))) {
        return;
      }
      const objectNode = toTs.get(object);
      const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(objectNode) ? objectNode.name : objectNode);
      const declarations = symbol === undefined ? [] : (targetOf(checker, symbol).declarations ?? []);
      if (declarations.length === 0 || !declarations.every(ownDeclaration)) {
        return;
      }
      context.report({
        node,
        message: `\`${textOf(object)}\` takes any string key, but it is read by \`${textOf(property)}\`, a key typed as ${[...key].map((value) => JSON.stringify(value)).join(" | ")}. Type the record by its keys (a \`Record\` over the key union, or the interface that declares them), so a renamed key fails tsc here instead of reading undefined.`,
      });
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
    // Whether the absorbing arm decides something for the members it takes. It does not when either arm yields nothing
    // (one member opts in or out, and a new member keeps the general case), when it passes the subject on (the member is
    // handled as itself further on, where tsc sees it), or when the test exists to read a field only the tested variant
    // or only the rest carry (the narrowing is the point, and a new variant has its own fields checked).
    const decidesForTheRest = (tested: UnionTest, branch: Branch): boolean => {
      const { special, absorbing } = armsOf(tested, branch);
      if (yieldsNothing(special) || yieldsNothing(absorbing)) {
        return false;
      }
      const subject = textOf(tested.subject);
      return !(readsText(toTs.get(absorbing), subject) || readsNarrowedField(tested.subject, [special, absorbing]));
    };
    // A property read on the subject's object that its declared, un-narrowed type does not carry.
    const readsNarrowedField = (subject: TSESTree.Expression, arms: readonly TSESTree.Node[]): boolean => {
      const peeledSubject = subject.type === AST_NODE_TYPES.ChainExpression ? subject.expression : subject;
      if (peeledSubject.type !== AST_NODE_TYPES.MemberExpression || peeledSubject.computed) {
        return false;
      }
      const base = peeledSubject.object;
      const declared = checker.getNonNullableType(reader.declaredTypeOf(base));
      const baseText = textOf(base);
      return arms.some((arm) =>
        someDescendant(toTs.get(arm), (node) => {
          const read = ts.isPropertyAccessExpression(node) && node.expression.getText() === baseText;
          return read && checker.getPropertyOfType(declared, node.name.text) === undefined;
        }),
      );
    };
    const judgeTail = (head: TSESTree.Node, branch: Branch, chainTests: readonly TSESTree.Expression[]): void => {
      const tested = unionTestOf(reader, branch.test);
      // `typeof` answers a runtime type, not a member of a vocabulary. An arm that yields nothing answers "not that
      // member", which stays true for a member the union gains.
      if (tested === undefined || isTypeofTest(tested) || !decidesForTheRest(tested, branch)) {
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
      "VariableDeclaration[kind='const'] > VariableDeclarator": judgeTable,
      "MemberExpression[computed=true]": judgeLooseRead,
      IfStatement: (node: TSESTree.IfStatement): void => {
        if (node.alternate === null || (node.parent.type === AST_NODE_TYPES.IfStatement && node.parent.alternate === node)) {
          return;
        }
        const tests: TSESTree.Expression[] = [node.test];
        for (let next: TSESTree.Statement | null = node.alternate; next?.type === AST_NODE_TYPES.IfStatement; next = next.alternate) {
          tests.push(next.test);
        }
        judgeTail(node, { test: node.test, yes: node.consequent, no: node.alternate }, tests);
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
