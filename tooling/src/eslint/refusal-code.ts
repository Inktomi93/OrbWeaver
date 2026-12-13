// A refusal leaves a domain as a coded domain error, and its code is wire vocabulary with one home: the member map or
// constant that declares it (Spine-TypeScript-and-Patterns §1). Two rules hold the shape.
//
// `orb/refusal-code-literal` refuses a string literal or template written at a refusal-code slot. The slot is found by
// type, never by a parameter's name: the kit's `DomainOperationError` stores its first argument as `code`, and
// `DomainForbiddenError` its second. A subclass's constructor reaches a base slot when the argument its `super(...)` call
// passes there reads one of its own parameters (`code`, `ruleRefusalReason(code)`, `` `prefix_${code}` ``) or a
// property of one (`options.code`); that parameter, or that property of the object passed for it, is the subclass's
// slot. The walk follows the class chain to the kit base, so a construction and a `super(...)` call are judged alike.
// A code counts as spelled behind a cast (`as`, `satisfies`, `!`), in a `+` concatenation, and through a const that is
// no home: one declared in a function, or at module level without an export. A class reached through a const alias,
// and arguments passed by spreading an array literal, are judged the same way.
//
// `orb/no-platform-throw` refuses a throw of an error the platform declares (`Error`, `TypeError` and the rest of the
// default library's constructors) in a verb or a persistence module. The transport answers such a throw as an
// unknown server fault: a refusal is a coded domain error, and an invariant is the kit's `DomainInternalFaultError`.
// The construction is followed through a const, either side of `??` or `||`, and a conditional, and
// `Promise.reject(...)` is judged like a throw. Node's globals (`DOMException`) count as the platform's.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { librarySources } from "./library-source.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { posixPath } from "./syntax.ts";

const KIT_ERRORS = "/packages/kit/src/errors/index.ts";
const NODE_TYPES_PACKAGE = "@types/node";
// Past this many hops through consts, casts and aliases a resolution stops: a real chain is a few hops long.
const RESOLVE_DEPTH_MAX = 8;

/** A refusal-code slot of a constructor: the argument at `index`, or the `property` of the object literal passed there. */
interface CodeSlot {
  readonly index: number;
  readonly property?: string;
}

/** The kit bases and the slot each stores as `code`. */
const KIT_CODE_SLOTS: Readonly<Record<string, readonly CodeSlot[]>> = {
  DomainOperationError: [{ index: 0 }],
  DomainForbiddenError: [{ index: 1 }],
};

const LITERAL_MESSAGE =
  "Import the refusal code from its home instead of spelling it at the throw: a refusal code is wire vocabulary with one declaration (Spine-TypeScript-and-Patterns §1).";
const PLATFORM_THROW_MESSAGE =
  "Throw a coded domain error for a refusal, or DomainInternalFaultError for an invariant: the transport answers a platform Error as an unknown server fault.";

// An expression with its casts and parentheses taken off.
function unwrap(expression: ts.Expression): ts.Expression {
  let node = expression;
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node)
  ) {
    node = node.expression;
  }
  return node;
}

// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript SymbolFlags is a compiler-owned bitfield.
const isAlias = (symbol: ts.Symbol): boolean => (symbol.flags & ts.SymbolFlags.Alias) !== 0;

// The symbol an identifier names; a shorthand property names the variable it copies, not the property it declares.
function valueSymbol(checker: ts.TypeChecker, node: ts.Identifier): ts.Symbol | undefined {
  return ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
    ? checker.getShorthandAssignmentValueSymbol(node.parent)
    : checker.getSymbolAtLocation(node);
}

// A module-level declaration its file exports, by modifier or by an export list.
function isExported(checker: ts.TypeChecker, symbol: ts.Symbol, statement: ts.VariableStatement): boolean {
  if (ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true) {
    return true;
  }
  const module = checker.getSymbolAtLocation(statement.getSourceFile());
  return (
    module !== undefined &&
    checker.getExportsOfModule(module).some((exported) => (isAlias(exported) ? checker.getAliasedSymbol(exported) : exported) === symbol)
  );
}

/** The initializer of the const an identifier reads, with whether that const is a home: exported from its module. */
function constOf(checker: ts.TypeChecker, node: ts.Identifier): { readonly initializer: ts.Expression; readonly home: boolean } | undefined {
  const symbol = valueSymbol(checker, node);
  const declaration = symbol === undefined || isAlias(symbol) ? undefined : symbol.valueDeclaration;
  if (symbol === undefined || declaration === undefined || !ts.isVariableDeclaration(declaration) || declaration.initializer === undefined) {
    return undefined;
  }
  const list = declaration.parent;
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript NodeFlags is a compiler-owned bitfield.
  if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0) {
    return undefined;
  }
  const statement = list.parent;
  const home = ts.isVariableStatement(statement) && ts.isSourceFile(statement.parent) && isExported(checker, symbol, statement);
  return { initializer: declaration.initializer, home };
}

// The value an expression reads when it is written in this file and is no home: a local const, or a property of one.
function localValue(checker: ts.TypeChecker, expression: ts.Expression): ts.Expression | undefined {
  const node = unwrap(expression);
  if (ts.isIdentifier(node)) {
    const held = constOf(checker, node);
    return held === undefined || held.home ? undefined : held.initializer;
  }
  if (ts.isPropertyAccessExpression(node)) {
    const owner = localValue(checker, node.expression);
    const object = owner === undefined ? undefined : unwrap(owner);
    const property =
      object !== undefined && ts.isObjectLiteralExpression(object)
        ? object.properties.find(
            (candidate): candidate is ts.PropertyAssignment =>
              ts.isPropertyAssignment(candidate) &&
              (ts.isIdentifier(candidate.name) || ts.isStringLiteral(candidate.name)) &&
              candidate.name.text === node.name.text,
          )
        : undefined;
    return property?.initializer;
  }
  return undefined;
}

function classDeclarationOf(checker: ts.TypeChecker, expression: ts.Expression, depth = 0): ts.ClassLikeDeclaration | undefined {
  const node = unwrap(expression);
  const symbol = checker.getSymbolAtLocation(node);
  const target = symbol !== undefined && isAlias(symbol) ? checker.getAliasedSymbol(symbol) : symbol;
  const declared = target?.declarations?.find(ts.isClassLike);
  if (declared !== undefined || depth >= RESOLVE_DEPTH_MAX || !ts.isIdentifier(node)) {
    return declared;
  }
  // A class reached through a const alias (`const Err = AlphaError`).
  const held = constOf(checker, node);
  return held === undefined ? undefined : classDeclarationOf(checker, held.initializer, depth + 1);
}

const isKitFile = (declaration: ts.Node): boolean => posixPath(declaration.getSourceFile().fileName).endsWith(KIT_ERRORS);

function baseExpression(declaration: ts.ClassLikeDeclaration): ts.Expression | undefined {
  const heritage = declaration.heritageClauses?.find((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword);
  return heritage?.types[0]?.expression;
}

// The parameter of `ctor` an expression reads, with the property it reads off it, or undefined.
function parameterRead(
  checker: ts.TypeChecker,
  ctor: ts.ConstructorDeclaration,
  expression: ts.Expression,
): { readonly index: number; readonly property?: string } | undefined {
  const indexOf = (node: ts.Node): number => {
    const symbol = ts.isIdentifier(node) ? checker.getSymbolAtLocation(node) : undefined;
    return ctor.parameters.findIndex((parameter) => symbol !== undefined && symbol.valueDeclaration === parameter);
  };
  if (ts.isPropertyAccessExpression(expression) && indexOf(expression.expression) >= 0) {
    return { index: indexOf(expression.expression), property: expression.name.text };
  }
  let found: number | undefined;
  const visit = (node: ts.Node): void => {
    if (found === undefined && indexOf(node) >= 0) {
      found = indexOf(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(expression);
  return found === undefined ? undefined : { index: found };
}

// The arguments by position, with a spread of an array written in this file laid out in place. A spread of anything
// else ends the list: the positions after it are unknown.
function positionalArguments(checker: ts.TypeChecker, args: readonly ts.Expression[]): readonly ts.Expression[] {
  const laid: ts.Expression[] = [];
  for (const argument of args) {
    if (!ts.isSpreadElement(argument)) {
      laid.push(argument);
      continue;
    }
    const spread = unwrap(argument.expression);
    const array = ts.isArrayLiteralExpression(spread) ? spread : localValue(checker, spread);
    const elements = array === undefined ? undefined : unwrap(array);
    if (elements === undefined || !ts.isArrayLiteralExpression(elements)) {
      break;
    }
    laid.push(...positionalArguments(checker, elements.elements));
  }
  return laid;
}

/** The argument or object property a construction passes at `slot`, or undefined when it passes none there. */
function argumentAt(checker: ts.TypeChecker, args: readonly ts.Expression[], slot: CodeSlot): ts.Expression | undefined {
  const argument = positionalArguments(checker, args)[slot.index];
  if (argument === undefined || slot.property === undefined) {
    return argument;
  }
  const written = unwrap(argument);
  const object = ts.isObjectLiteralExpression(written) ? written : localValue(checker, written);
  const literal = object === undefined ? undefined : unwrap(object);
  if (literal === undefined || !ts.isObjectLiteralExpression(literal)) {
    return undefined;
  }
  for (const candidate of literal.properties) {
    if (ts.isPropertyAssignment(candidate) && ts.isIdentifier(candidate.name) && candidate.name.text === slot.property) {
      return candidate.initializer;
    }
    if (ts.isShorthandPropertyAssignment(candidate) && candidate.name.text === slot.property) {
      return candidate.name;
    }
  }
  return undefined;
}

// A value spelled in place: a string, a template, a concatenation with one, a branch or default that is one, or a const
// that is no home holding one.
function isSpelled(checker: ts.TypeChecker, expression: ts.Expression, depth = 0): boolean {
  const node = unwrap(expression);
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
    return true;
  }
  if (depth >= RESOLVE_DEPTH_MAX) {
    return false;
  }
  if (ts.isConditionalExpression(node)) {
    return isSpelled(checker, node.whenTrue, depth + 1) || isSpelled(checker, node.whenFalse, depth + 1);
  }
  if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if (operator === ts.SyntaxKind.QuestionQuestionToken || operator === ts.SyntaxKind.BarBarToken) {
      return isSpelled(checker, node.right, depth + 1);
    }
    if (operator === ts.SyntaxKind.PlusToken) {
      return isSpelled(checker, node.left, depth + 1) || isSpelled(checker, node.right, depth + 1);
    }
    return false;
  }
  const held = localValue(checker, node);
  return held !== undefined && isSpelled(checker, held, depth + 1);
}

const slotsByClass = new WeakMap<ts.ClassLikeDeclaration, readonly CodeSlot[]>();
// Past this many classes the walk stops: an error hierarchy reaches the kit base within a few.
const CLASS_DEPTH_MAX = 8;

// The refusal-code slots of a class's constructor, through its chain to the kit base.
function codeSlots(checker: ts.TypeChecker, declaration: ts.ClassLikeDeclaration, depth: number): readonly CodeSlot[] {
  const held = slotsByClass.get(declaration);
  if (held !== undefined) {
    return held;
  }
  const name = declaration.name?.text;
  const kit = name !== undefined && isKitFile(declaration) ? KIT_CODE_SLOTS[name] : undefined;
  const slots = kit ?? inheritedSlots(checker, declaration, depth);
  slotsByClass.set(declaration, slots);
  return slots;
}

function inheritedSlots(checker: ts.TypeChecker, declaration: ts.ClassLikeDeclaration, depth: number): readonly CodeSlot[] {
  const base = baseExpression(declaration);
  const baseClass = base === undefined || depth >= CLASS_DEPTH_MAX ? undefined : classDeclarationOf(checker, base);
  if (baseClass === undefined) {
    return [];
  }
  const baseSlots = codeSlots(checker, baseClass, depth + 1);
  const ctor = declaration.members.find(ts.isConstructorDeclaration);
  if (ctor === undefined || baseSlots.length === 0) {
    return baseSlots;
  }
  const superCall = superCallOf(ctor);
  if (superCall === undefined) {
    return [];
  }
  return baseSlots.flatMap((slot) => {
    const passed = argumentAt(checker, superCall.arguments, slot);
    const read = passed === undefined ? undefined : parameterRead(checker, ctor, passed);
    return read === undefined ? [] : [read];
  });
}

function superCallOf(ctor: ts.ConstructorDeclaration): ts.CallExpression | undefined {
  let found: ts.CallExpression | undefined;
  const visit = (node: ts.Node): void => {
    if (found === undefined && ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.SuperKeyword) {
      found = node;
    }
    if (found === undefined && !ts.isFunctionLike(node)) {
      ts.forEachChild(node, visit);
    }
  };
  if (ctor.body !== undefined) {
    ts.forEachChild(ctor.body, visit);
  }
  return found;
}

/** Refuses a string literal or template at a refusal-code slot of a domain error's construction or `super(...)` call. */
export const refusalCodeLiteralRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap: toTs, tsNodeToESTreeNodeMap: toEs } = requireTypeServices(context);
    const judge = (declaration: ts.ClassLikeDeclaration | undefined, args: readonly ts.Expression[]): void => {
      for (const slot of declaration === undefined ? [] : codeSlots(checker, declaration, 0)) {
        const passed = argumentAt(checker, args, slot);
        if (passed !== undefined && isSpelled(checker, passed)) {
          context.report({ node: toEs.get(passed), message: LITERAL_MESSAGE });
        }
      }
    };
    return {
      NewExpression: (node: TSESTree.NewExpression): void => {
        const construction = toTs.get(node);
        judge(classDeclarationOf(checker, construction.expression), construction.arguments ?? []);
      },
      "CallExpression[callee.type='Super']": (node: TSESTree.CallExpression): void => {
        const call = toTs.get(node);
        const owner = ts.findAncestor(call, ts.isClassLike);
        const base = owner === undefined ? undefined : baseExpression(owner);
        judge(base === undefined ? undefined : classDeclarationOf(checker, base), call.arguments);
      },
    };
  },
};

// The constructions a thrown expression can evaluate to: itself, either branch of a conditional, either side of `??` or
// `||`, or the initializer of a const it reads.
function constructions(checker: ts.TypeChecker, thrown: ts.Expression, depth = 0): readonly (ts.NewExpression | ts.CallExpression)[] {
  const node = unwrap(thrown);
  if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
    return [node];
  }
  if (depth >= RESOLVE_DEPTH_MAX) {
    return [];
  }
  if (ts.isConditionalExpression(node)) {
    return [...constructions(checker, node.whenTrue, depth + 1), ...constructions(checker, node.whenFalse, depth + 1)];
  }
  if (
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
  ) {
    return [...constructions(checker, node.left, depth + 1), ...constructions(checker, node.right, depth + 1)];
  }
  const held = ts.isIdentifier(node) ? constOf(checker, node) : undefined;
  return held === undefined ? [] : constructions(checker, held.initializer, depth + 1);
}

/** Refuses a throw of an error the platform declares. */
export const noPlatformThrowRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { program, checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const sources = librarySources(program, context.cwd);
    const isPlatform = (expression: ts.Expression): boolean => {
      const declarations = checker.getSymbolAtLocation(expression)?.declarations ?? [];
      return (
        declarations.length > 0 &&
        declarations.every(
          (declaration) => sources.isDefaultLibrary(declaration.getSourceFile()) || sources.packageOf(declaration.getSourceFile())?.name === NODE_TYPES_PACKAGE,
        )
      );
    };
    // Global augmentations merge interface declarations into `Promise`, so the receiver is judged by the value it names.
    const isPlatformPromise = (expression: ts.Expression): boolean => {
      const declaration = checker.getSymbolAtLocation(expression)?.valueDeclaration;
      return declaration !== undefined && sources.isDefaultLibrary(declaration.getSourceFile());
    };
    const judge = (thrown: ts.Expression, node: TSESTree.Node): void => {
      if (constructions(checker, thrown).some((construction) => isPlatform(construction.expression))) {
        context.report({ node, message: PLATFORM_THROW_MESSAGE });
      }
    };
    return {
      ThrowStatement: (node: TSESTree.ThrowStatement): void => {
        judge(toTs.get(node).expression, node.argument);
      },
      // A rejected promise reaches the caller as a throw does.
      "CallExpression[callee.type='MemberExpression'][callee.property.name='reject']": (node: TSESTree.CallExpression): void => {
        const call = toTs.get(node);
        const [reason] = call.arguments;
        const [first] = node.arguments;
        if (ts.isPropertyAccessExpression(call.expression) && isPlatformPromise(call.expression.expression) && reason !== undefined && first !== undefined) {
          judge(reason, first);
        }
      },
    };
  },
};
