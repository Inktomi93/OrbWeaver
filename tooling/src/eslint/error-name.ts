// An error is matched by its class, never by the string its `name` holds: an SDK's class carries an `isInstance` guard
// that survives a duplicated package copy, and a renamed or re-prefixed class leaves a name match silently false. The
// rule refuses, by the checker's resolution of the `name` read and never by how the operand is spelled, a comparison,
// switch, membership test, string or pattern probe whose operand is an error's `name`: a read whose property the checker
// resolves to a declaration on the lib `Error` interface or on a class or interface that extends it.
//
// The name is followed through a `const` that holds it (`const name = error instanceof Error ? error.name : ""`), a
// template that embeds it, and one call deep: a call that hands it to a parameter its callee probes that way is refused
// at the call. A `DOMException`'s `name` is its specified error code, the one way the platform tells its exceptions
// apart, so a read the checker resolves to `DOMException`'s own declaration passes. A plain `{ name }` shape that never
// extends `Error`, such as an error serialized across a worker boundary, is data and passes. A pattern whose source spells
// no word, only classes and quantifiers (`/^[A-Za-z_$][\w$]{0,59}$/`), checks the name's shape before it is recorded and
// matches no class, so it passes.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const MESSAGE =
  "Match an error by its class: the SDK's `isInstance` guard or `instanceof`, never its `name` string. A renamed or re-prefixed class leaves a name match silently false.";
const CALL_MESSAGE =
  "This call hands an error's `name` to a parameter its callee compares with a string. Match the error by its class (the SDK's `isInstance` guard or `instanceof`) before the call instead.";
const NAME = "name";
const ERROR = "Error";
// The platform exception whose `name` is its specified error code.
const DOM_EXCEPTION = "DOMException";
const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);
// The string methods that probe the name they are called on (`error.name.startsWith("AI_")`).
const STRING_PROBES = new Set(["startsWith", "endsWith", "includes", "match", "matchAll", "search", "localeCompare"]);
// The methods that probe the argument they are handed: a collection membership, a position, a pattern run.
const ARGUMENT_PROBES = new Set(["includes", "indexOf", "lastIndexOf", "has", "test", "exec"]);
// The probes that run a pattern, and those of them whose pattern is the receiver rather than the argument.
const PATTERN_PROBES = new Set(["match", "matchAll", "search", "test", "exec"]);
const PATTERN_ON_RECEIVER = new Set(["test", "exec"]);

type Carries = (node: ts.Node) => boolean;

// A pattern's source with its character classes, escapes and counted quantifiers removed: what is left of a class
// name a pattern looks for is a run of literal letters.
const CHARACTER_CLASS = /\[(?:\\.|[^\\[\]])*\]/gu;
const ESCAPE = /\\./gu;
const COUNTED = /\{[\d,]*\}/gu;
const WORD = /[A-Za-z]{2}/u;

/** Whether a regular expression literal spells no word: a shape grammar, never a class name. */
function isShapeGrammar(literal: ts.RegularExpressionLiteral): boolean {
  const source = literal.text.slice(1, literal.text.lastIndexOf("/"));
  return !WORD.test(source.replaceAll(CHARACTER_CLASS, "").replaceAll(ESCAPE, "").replaceAll(COUNTED, ""));
}

function unwrap(node: ts.Node): ts.Node {
  let at = node;
  while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isNonNullExpression(at) || ts.isSatisfiesExpression(at)) {
    at = at.expression;
  }
  return at;
}

function isNullishLiteral(node: ts.Node): boolean {
  const at = unwrap(node);
  return at.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(at) && at.text === "undefined");
}

function calledMember(call: ts.CallExpression): { readonly receiver: ts.Expression; readonly method: string } | undefined {
  const callee = unwrap(call.expression);
  return ts.isPropertyAccessExpression(callee) ? { receiver: callee.expression, method: callee.name.text } : undefined;
}

/** Whether `node` is a refused probe of a value `carries` recognises; the node is the one to report. `isGrammar` says
 *  whether a pattern operand is a shape grammar. */
function isProbe(node: ts.Node, carries: Carries, isGrammar: (pattern: ts.Node) => boolean): boolean {
  if (ts.isBinaryExpression(node) && EQUALITY.has(node.operatorToken.kind)) {
    return !(isNullishLiteral(node.left) || isNullishLiteral(node.right)) && (carries(node.left) || carries(node.right));
  }
  if (ts.isSwitchStatement(node)) {
    return carries(node.expression) || node.caseBlock.clauses.some((clause) => ts.isCaseClause(clause) && carries(clause.expression));
  }
  return ts.isCallExpression(node) && isCallProbe(node, carries, isGrammar);
}

// A method call that probes a carried value: a string method on the receiver, a membership or pattern method on the
// argument, unless the pattern is a shape grammar.
function isCallProbe(call: ts.CallExpression, carries: Carries, isGrammar: (pattern: ts.Node) => boolean): boolean {
  const member = calledMember(call);
  const [argument] = call.arguments;
  if (member === undefined) {
    return false;
  }
  const pattern = PATTERN_ON_RECEIVER.has(member.method) ? member.receiver : argument;
  if (pattern !== undefined && PATTERN_PROBES.has(member.method) && isGrammar(pattern)) {
    return false;
  }
  return (STRING_PROBES.has(member.method) && carries(member.receiver)) || (ARGUMENT_PROBES.has(member.method) && argument !== undefined && carries(argument));
}

// The property a member read names, written as a dot or as a string key.
function propertyOf(node: ts.Node): ts.Identifier | ts.StringLiteral | undefined {
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
    return node.name;
  }
  return ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) ? node.argumentExpression : undefined;
}

// The parts a value flows through unchanged into an expression: a conditional's branches, a fallback's two sides and a
// template's embedded values.
function flowParts(node: ts.Node): readonly ts.Node[] {
  if (ts.isConditionalExpression(node)) {
    return [node.whenTrue, node.whenFalse];
  }
  if (
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
  ) {
    return [node.left, node.right];
  }
  return ts.isTemplateExpression(node) ? node.templateSpans.map((span) => span.expression) : [];
}

// The body of a function a call resolves to, or undefined for a declaration without one.
function bodyOf(declaration: ts.Declaration): ts.Node | undefined {
  return ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration) || ts.isArrowFunction(declaration) || ts.isFunctionExpression(declaration)
    ? declaration.body
    : undefined;
}

function anyProbe(root: ts.Node, carries: Carries, isGrammar: (pattern: ts.Node) => boolean): boolean {
  return isProbe(root, carries, isGrammar) || ts.forEachChild(root, (child) => (anyProbe(child, carries, isGrammar) ? true : undefined)) === true;
}

/** Refuses matching an error by its `name` string; steers to the SDK's `isInstance` guard or `instanceof`. */
export const errorNameComparisonRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { program, checker, esTreeNodeToTSNodeMap: toTs, tsNodeToESTreeNodeMap: toEs } = requireTypeServices(context);
    const isLib = (declaration: ts.Declaration): boolean => program.isSourceFileDefaultLibrary(declaration.getSourceFile());
    // Whether a class or interface is the lib `Error`, or extends it at any depth.
    const extendsError = (type: ts.Type, seen: Set<ts.Type>): boolean => {
      if (seen.has(type)) {
        return false;
      }
      seen.add(type);
      const symbol = type.getSymbol();
      if (symbol?.name === ERROR && (symbol.declarations ?? []).some(isLib)) {
        return true;
      }
      return type.isClassOrInterface() && checker.getBaseTypes(type).some((base) => extendsError(base, seen));
    };
    // Whether a `name` declaration sits on `Error` or on a class or interface that extends it, other than `DOMException`.
    const isErrorNameDeclaration = (declaration: ts.Declaration): boolean => {
      const owner = declaration.parent;
      if (!(ts.isInterfaceDeclaration(owner) || ts.isClassLike(owner)) || owner.name?.text === DOM_EXCEPTION) {
        return false;
      }
      const ownerSymbol = owner.name === undefined ? undefined : checker.getSymbolAtLocation(owner.name);
      return ownerSymbol !== undefined && extendsError(checker.getDeclaredTypeOfSymbol(ownerSymbol), new Set());
    };
    const isErrorNameRead = (node: ts.Node): boolean => {
      const property = propertyOf(unwrap(node));
      if (property === undefined || property.text !== NAME) {
        return false;
      }
      const symbol = checker.getSymbolAtLocation(property);
      return (symbol?.declarations ?? []).some(isErrorNameDeclaration);
    };
    // The initializer of the `const` an identifier reads, or undefined for any other name.
    const constInitializer = (node: ts.Node): ts.Expression | undefined => {
      const declaration = ts.isIdentifier(node) ? checker.getSymbolAtLocation(node)?.valueDeclaration : undefined;
      // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript NodeFlags is a compiler-owned bitfield.
      const isConst = declaration !== undefined && ts.isVariableDeclaration(declaration) && (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0;
      return isConst ? declaration.initializer : undefined;
    };
    // Whether an expression holds a value `source` recognises: the read itself, a `const` initialised from it, a branch
    // of a conditional or a fallback, or a template that embeds it.
    const carrying =
      (source: (node: ts.Node) => boolean): Carries =>
      (node) => {
        const at = unwrap(node);
        const next = carrying(source);
        const initializer = constInitializer(at);
        return source(at) || flowParts(at).some(next) || (initializer !== undefined && next(initializer));
      };
    const carriesErrorName = carrying(isErrorNameRead);
    // Whether a pattern operand is a shape-grammar literal, written inline or held by a `const`.
    const isGrammar = (pattern: ts.Node): boolean => {
      const at = unwrap(pattern);
      const literal = ts.isRegularExpressionLiteral(at) ? at : constInitializer(at);
      return literal !== undefined && ts.isRegularExpressionLiteral(literal) && isShapeGrammar(literal);
    };
    // Whether a call hands an error's name to a parameter its callee probes.
    const handsToProbe = (call: ts.CallExpression): boolean => {
      const declaration = checker.getSymbolAtLocation(unwrap(call.expression))?.valueDeclaration;
      const body = declaration === undefined ? undefined : bodyOf(declaration);
      if (declaration === undefined || body === undefined || !ts.isFunctionLike(declaration)) {
        return false;
      }
      return call.arguments.some((argument, index) => {
        const parameter = declaration.parameters[index];
        if (parameter === undefined || !ts.isIdentifier(parameter.name) || !carriesErrorName(argument)) {
          return false;
        }
        const parameterSymbol = checker.getSymbolAtLocation(parameter.name);
        const isParameter = (node: ts.Node): boolean => ts.isIdentifier(node) && checker.getSymbolAtLocation(node) === parameterSymbol;
        return parameterSymbol !== undefined && anyProbe(body, carrying(isParameter), isGrammar);
      });
    };
    const report = (node: ts.Node, message: string): void => {
      context.report({ node: toEs.get(ts.isSwitchStatement(node) ? node.expression : node), message });
    };
    const visit = (node: ts.Node): void => {
      if (isProbe(node, carriesErrorName, isGrammar)) {
        report(node, MESSAGE);
      } else if (ts.isCallExpression(node) && handsToProbe(node)) {
        report(node, CALL_MESSAGE);
      }
      ts.forEachChild(node, visit);
    };
    return {
      Program: (node: TSESTree.Program): void => {
        visit(toTs.get(node));
      },
    };
  },
};
