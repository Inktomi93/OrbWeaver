// An error is matched by its class, never by the string its `name` holds: an SDK's class carries an `isInstance` guard
// that survives a duplicated package copy, and a renamed or re-prefixed class leaves a name match silently false. The
// rule refuses, by the checker's resolution of the `name` read and never by how the operand is spelled, a probe that
// matches an error's `name` against a class name: an equality or a `switch` case against a string literal, a
// membership test in a collection written with string literals, a string method on the name, or a pattern run over
// it. An error's `name` is a read whose property resolves to a declaration on the lib `Error` interface or on a class or
// interface that extends it, read through a dot, a string key or an optional chain on a nullable error, and a `name`
// read off a caught or `unknown` value that only an `in` check narrowed.
//
// The name is followed through a variable that holds it (a `const`, a `let` initialised from it, a destructured
// `{ name }`), a conditional, a fallback and a template that embed it, and one call deep: a call that hands it to a
// parameter its callee probes is refused at the call, whether the callee is a function, a method, an arrow or function
// held by a `const`, an alias of one, or an import.
//
// What passes, and why:
// - A `DOMException` the platform declares (the lib, `@types/node`, `platform-iso.d.ts`): its `name` is its specified
//   error code, the one way the platform tells its exceptions apart. A class elsewhere that calls itself
//   `DOMException` gets no pass.
// - A plain `{ name }` shape that never extends `Error`, such as an error serialized across a worker boundary: data.
// - The base name `"Error"`: no class guard says "this error carries no subclass name", so a display label may test it.
//   An empty string is a presence test, never a class.
// - A `name` read off a value a record guard narrowed (`Record<string, unknown>`): wire data, not an error.
// - A comparison of two names, a dedupe in a collection the code fills itself, a message that mentions the name, and a
//   `test` method that is not a `RegExp`'s: none compares the name with a class name.
// - A class name the code builds rather than writes: a template (`${PREFIX}Error`) or the keys of an object
//   (`Object.keys({ AbortError: 1 })`). The rule reads written literals; a built name is a review question.
// - A pattern whose source spells no word, only classes and quantifiers (`/^[A-Za-z_$][\w$]{0,59}$/`): it checks the
//   name's shape before it is recorded and matches no class.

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
// The base class's own name, which no subclass carries.
const BASE_NAME = "Error";
const REG_EXP = "RegExp";
// The platform exception whose `name` is its specified error code, and the declaration homes outside the lib that
// declare it for a compiler world.
const DOM_EXCEPTION = "DOMException";
const PLATFORM_HOMES = ["/node_modules/@types/node/", "/platform-iso.d.ts"] as const;
// How many aliases a callee is followed through before the rule stops: a chain this long is no helper.
const ALIAS_DEPTH = 8;
const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);
// The string methods that probe the name they are called on (`error.name.startsWith("AI_")`).
const STRING_PROBES = new Set(["startsWith", "endsWith", "includes", "match", "matchAll", "search", "localeCompare"]);
// The collection methods that probe membership of the argument they are handed.
const MEMBERSHIP_PROBES = new Set(["includes", "indexOf", "lastIndexOf", "has"]);
// The string methods whose argument is a pattern, and the `RegExp` methods whose receiver is.
const STRING_PATTERN_PROBES = new Set(["match", "matchAll", "search"]);
const REG_EXP_PROBES = new Set(["test", "exec"]);

// A pattern's source with its character classes, escapes and counted quantifiers removed: what is left of a class
// name a pattern looks for is a run of literal letters.
const CHARACTER_CLASS = /\[(?:\\.|[^\\[\]])*\]/gu;
const ESCAPE = /\\./gu;
const COUNTED = /\{[\d,]*\}/gu;
const WORD = /[A-Za-z]{2}/u;

type Carries = (node: ts.Node) => boolean;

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

function calledMember(call: ts.CallExpression): { readonly receiver: ts.Expression; readonly method: string } | undefined {
  const callee = unwrap(call.expression);
  return ts.isPropertyAccessExpression(callee) ? { receiver: callee.expression, method: callee.name.text } : undefined;
}

// The property a member read names, written as a dot or as a string key, and the value it is read from.
function memberRead(node: ts.Node): { readonly property: ts.Identifier | ts.StringLiteral; readonly receiver: ts.Expression } | undefined {
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
    return { property: node.name, receiver: node.expression };
  }
  return ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression)
    ? { property: node.argumentExpression, receiver: node.expression }
    : undefined;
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

// The function a declaration is: a function, method, arrow or function expression, or undefined for anything else.
function functionOf(declaration: ts.Node): ts.FunctionLikeDeclaration | undefined {
  return ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration) || ts.isArrowFunction(declaration) || ts.isFunctionExpression(declaration)
    ? declaration
    : undefined;
}

// The key a destructured binding reads, or undefined for an element of an array pattern or a computed key.
function bindingKey(element: ts.BindingElement): string | undefined {
  if (!ts.isObjectBindingPattern(element.parent)) {
    return undefined;
  }
  const key = element.propertyName ?? element.name;
  return ts.isIdentifier(key) || ts.isStringLiteral(key) ? key.text : undefined;
}

/** Refuses matching an error by its `name` string; steers to the SDK's `isInstance` guard or `instanceof`. */
export const errorNameComparisonRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { program, checker, esTreeNodeToTSNodeMap: toTs, tsNodeToESTreeNodeMap: toEs } = requireTypeServices(context);
    const isLib = (node: ts.Node): boolean => program.isSourceFileDefaultLibrary(node.getSourceFile());
    const isPlatformHome = (node: ts.Node): boolean => isLib(node) || PLATFORM_HOMES.some((home) => node.getSourceFile().fileName.includes(home));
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
    const ownerOf = (declaration: ts.Declaration): ts.InterfaceDeclaration | ts.ClassLikeDeclaration | undefined => {
      const owner = declaration.parent;
      return ts.isInterfaceDeclaration(owner) || ts.isClassLike(owner) ? owner : undefined;
    };
    // Whether a `name` declaration sits on `Error` or on a class or interface that extends it, other than the platform's
    // own `DOMException`.
    const isErrorNameDeclaration = (declaration: ts.Declaration): boolean => {
      const owner = ownerOf(declaration);
      if (owner === undefined || (owner.name?.text === DOM_EXCEPTION && isPlatformHome(owner))) {
        return false;
      }
      const ownerSymbol = owner.name === undefined ? undefined : checker.getSymbolAtLocation(owner.name);
      return ownerSymbol !== undefined && extendsError(checker.getDeclaredTypeOfSymbol(ownerSymbol), new Set());
    };
    // The declarations of a value's `name` property: through the read itself, or through the value's non-nullable type
    // when the checker gives an optional bracket read no symbol.
    const nameDeclarations = (property: ts.Node, receiver: ts.Node): readonly ts.Declaration[] => {
      const direct = checker.getSymbolAtLocation(property)?.declarations;
      if (direct !== undefined && direct.length > 0) {
        return direct;
      }
      return checker.getNonNullableType(checker.getTypeAtLocation(receiver)).getProperty(NAME)?.declarations ?? [];
    };
    // A value whose own declared type is `unknown` or `any`, such as a caught error, that an `in` check narrowed to
    // carry a `name`: the name it reads is an error's, unless a class or interface outside `Error` declares it. A record
    // guard narrows to an index signature, which carries no `name` property, so a wire record's name stays data.
    const isInNarrowed = (receiver: ts.Node): boolean => {
      const at = unwrap(receiver);
      const symbol = ts.isIdentifier(at) ? checker.getSymbolAtLocation(at) : undefined;
      // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
      const untyped = symbol !== undefined && (checker.getTypeOfSymbol(symbol).flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) !== 0;
      return untyped && checker.getNonNullableType(checker.getTypeAtLocation(at)).getProperty(NAME) !== undefined;
    };
    const isErrorNameRead = (node: ts.Node): boolean => {
      const read = memberRead(node);
      if (read === undefined || read.property.text !== NAME) {
        return false;
      }
      const declarations = nameDeclarations(read.property, read.receiver);
      return (
        declarations.some(isErrorNameDeclaration) || (isInNarrowed(read.receiver) && !declarations.some((declaration) => ownerOf(declaration) !== undefined))
      );
    };
    // A destructured `{ name }` binding off an error.
    const isErrorNameBinding = (element: ts.BindingElement): boolean =>
      bindingKey(element) === NAME && (checker.getTypeAtLocation(element.parent).getProperty(NAME)?.declarations ?? []).some(isErrorNameDeclaration);
    // The declaration an identifier reads, an import followed to what it imports.
    const declarationOf = (node: ts.Node): ts.Declaration | undefined => {
      const symbol = checker.getSymbolAtLocation(node);
      // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript SymbolFlags is a compiler-owned bitfield.
      const resolved = symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
      return resolved?.valueDeclaration;
    };
    // The value a variable holds: the initializer of the `const`, `let` or `var` an identifier reads.
    const heldValue = (node: ts.Node): ts.Expression | undefined => {
      const declaration = ts.isIdentifier(node) ? declarationOf(node) : undefined;
      return declaration !== undefined && ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
    };
    // Whether an expression holds a value `source` recognises: the read itself, a variable initialised from it, a
    // destructured binding `binding` recognises, a branch of a conditional or a fallback, or a template that embeds it.
    const carrying =
      (source: Carries, binding: (element: ts.BindingElement) => boolean = () => false): Carries =>
      (node) => {
        const at = unwrap(node);
        const next = carrying(source, binding);
        const held = heldValue(at);
        const declaration = ts.isIdentifier(at) ? declarationOf(at) : undefined;
        return (
          source(at) ||
          flowParts(at).some(next) ||
          (held !== undefined && next(held)) ||
          (declaration !== undefined && ts.isBindingElement(declaration) && binding(declaration))
        );
      };
    const carriesErrorName = carrying(isErrorNameRead, isErrorNameBinding);
    // A literal or a value held in a variable, unwrapped to what it is written as.
    const written = (node: ts.Node): ts.Node => {
      const at = unwrap(node);
      const held = heldValue(at);
      return held === undefined ? at : written(held);
    };
    // Whether a value is a class name a probe could match: a string literal type other than the base name and the empty
    // string, written inline or held by a variable whatever type the variable is annotated with.
    const isClassNameLiteral = (node: ts.Node): boolean => {
      const type = checker.getTypeAtLocation(written(node));
      const members = type.isUnion() ? type.types : [type];
      return members.some((member) => member.isStringLiteral() && member.value !== BASE_NAME && member.value !== "");
    };
    // Whether a collection is written with class-name literals: an array literal, or a `Set` or `Map` built from one.
    const isLiteralCollection = (node: ts.Node): boolean => {
      const at = written(node);
      const elements = ts.isNewExpression(at) ? at.arguments?.[0] : at;
      const list = elements === undefined ? undefined : written(elements);
      return list !== undefined && ts.isArrayLiteralExpression(list) && list.elements.some(isClassNameLiteral);
    };
    // Whether a value is a `RegExp`, and whether a pattern operand is a shape grammar.
    const isRegExp = (node: ts.Node): boolean => checker.getNonNullableType(checker.getTypeAtLocation(node)).getSymbol()?.name === REG_EXP;
    const isGrammar = (pattern: ts.Node): boolean => {
      const literal = written(pattern);
      return ts.isRegularExpressionLiteral(literal) && isShapeGrammar(literal);
    };
    // A method call that probes a carried value: a string method on the name, a membership test in a literal
    // collection, or a pattern that spells a word run over it.
    const isCallProbe = (call: ts.CallExpression, carries: Carries): boolean => {
      const member = calledMember(call);
      const [argument] = call.arguments;
      if (member === undefined) {
        return false;
      }
      const { receiver, method } = member;
      if (REG_EXP_PROBES.has(method)) {
        return argument !== undefined && isRegExp(receiver) && !isGrammar(receiver) && carries(argument);
      }
      if (STRING_PATTERN_PROBES.has(method) && argument !== undefined && isGrammar(argument)) {
        return false;
      }
      return (
        (STRING_PROBES.has(method) && carries(receiver)) ||
        (MEMBERSHIP_PROBES.has(method) && argument !== undefined && isLiteralCollection(receiver) && carries(argument))
      );
    };
    // Whether `node` is a refused probe of a value `carries` recognises; the node is the one to report.
    const isProbe = (node: ts.Node, carries: Carries): boolean => {
      if (ts.isBinaryExpression(node) && EQUALITY.has(node.operatorToken.kind)) {
        return (carries(node.left) && isClassNameLiteral(node.right)) || (carries(node.right) && isClassNameLiteral(node.left));
      }
      if (ts.isSwitchStatement(node)) {
        return carries(node.expression) && node.caseBlock.clauses.some((clause) => ts.isCaseClause(clause) && isClassNameLiteral(clause.expression));
      }
      return ts.isCallExpression(node) && isCallProbe(node, carries);
    };
    const anyProbe = (root: ts.Node, carries: Carries): boolean =>
      isProbe(root, carries) || ts.forEachChild(root, (child) => (anyProbe(child, carries) ? true : undefined)) === true;
    // The function a callee names: a declared function or method, or an arrow or function a variable holds, through
    // aliases and imports.
    const calleeFunction = (callee: ts.Node, depth = 0): ts.FunctionLikeDeclaration | undefined => {
      const declaration = ts.isIdentifier(callee) || ts.isPropertyAccessExpression(callee) ? declarationOf(callee) : undefined;
      if (declaration === undefined || depth > ALIAS_DEPTH) {
        return undefined;
      }
      const held = ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
      if (held === undefined) {
        return functionOf(declaration);
      }
      const value = unwrap(held);
      return functionOf(value) ?? calleeFunction(value, depth + 1);
    };
    // Whether a call hands an error's name to a parameter its callee probes.
    const handsToProbe = (call: ts.CallExpression): boolean => {
      const callee = calleeFunction(unwrap(call.expression));
      const body = callee?.body;
      if (callee === undefined || body === undefined) {
        return false;
      }
      return call.arguments.some((argument, index) => {
        const parameter = callee.parameters[index];
        if (parameter === undefined || !ts.isIdentifier(parameter.name) || !carriesErrorName(argument)) {
          return false;
        }
        const parameterSymbol = checker.getSymbolAtLocation(parameter.name);
        const isParameter = (node: ts.Node): boolean => ts.isIdentifier(node) && checker.getSymbolAtLocation(node) === parameterSymbol;
        return parameterSymbol !== undefined && anyProbe(body, carrying(isParameter));
      });
    };
    const report = (node: ts.Node, message: string): void => {
      context.report({ node: toEs.get(ts.isSwitchStatement(node) ? node.expression : node), message });
    };
    const visit = (node: ts.Node): void => {
      if (isProbe(node, carriesErrorName)) {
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
