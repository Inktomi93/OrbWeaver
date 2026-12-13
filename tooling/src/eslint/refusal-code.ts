// A refusal leaves a domain as a coded domain error, and its code is wire vocabulary with one home: the member map or
// constant that declares it (Spine-TypeScript-and-Patterns §1). Two rules hold the shape.
//
// `orb/refusal-code-literal` refuses a string literal or template written at a refusal-code slot. The slot is found by
// type, never by a parameter's name: the kit's `DomainOperationError` stores its first argument as `code`, and
// `DomainForbiddenError` its second. A subclass's constructor reaches a base slot when the argument its `super(...)` call
// passes there reads one of its own parameters (`code`, `ruleRefusalReason(code)`, `` `prefix_${code}` ``) or a
// property of one (`options.code`); that parameter, or that property of the object passed for it, is the subclass's
// slot. The walk follows the class chain to the kit base, so a construction and a `super(...)` call are judged alike.
//
// `orb/no-platform-throw` refuses a throw of an error the platform declares (`Error`, `TypeError` and the rest of the
// default library's constructors) in a verb or a persistence module. The transport answers such a throw as an
// unknown server fault: a refusal is a coded domain error, and an invariant is the kit's `DomainInternalFaultError`.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { librarySources } from "./library-source.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { posixPath } from "./syntax.ts";

const KIT_ERRORS = "/packages/kit/src/errors/index.ts";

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

function classDeclarationOf(checker: ts.TypeChecker, expression: ts.Expression): ts.ClassLikeDeclaration | undefined {
  const symbol = checker.getSymbolAtLocation(expression);
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript SymbolFlags is a compiler-owned bitfield.
  const target = symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
  return target?.declarations?.find(ts.isClassLike);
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

/** The argument or object property a construction passes at `slot`, or undefined when it passes none there. */
function argumentAt(args: readonly ts.Expression[], slot: CodeSlot): ts.Expression | undefined {
  const argument = args[slot.index];
  if (argument === undefined || slot.property === undefined) {
    return argument;
  }
  const object = ts.skipPartiallyEmittedExpressions(argument);
  if (!ts.isObjectLiteralExpression(object)) {
    return undefined;
  }
  const property = object.properties.find(
    (candidate): candidate is ts.PropertyAssignment =>
      ts.isPropertyAssignment(candidate) && ts.isIdentifier(candidate.name) && candidate.name.text === slot.property,
  );
  return property?.initializer;
}

// A value spelled in place: a string, a template, or a branch or default that is one.
function isSpelled(expression: ts.Expression): boolean {
  const node = ts.isParenthesizedExpression(expression) ? expression.expression : expression;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
    return true;
  }
  if (ts.isConditionalExpression(node)) {
    return isSpelled(node.whenTrue) || isSpelled(node.whenFalse);
  }
  if (
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
  ) {
    return isSpelled(node.right);
  }
  return false;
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
    const passed = argumentAt(superCall.arguments, slot);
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
        const passed = argumentAt(args, slot);
        if (passed !== undefined && isSpelled(passed)) {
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

// The constructions a thrown expression can evaluate to: itself, or either branch of a conditional.
function constructions(thrown: ts.Expression): readonly (ts.NewExpression | ts.CallExpression)[] {
  const node = ts.isParenthesizedExpression(thrown) ? thrown.expression : thrown;
  if (ts.isConditionalExpression(node)) {
    return [...constructions(node.whenTrue), ...constructions(node.whenFalse)];
  }
  return ts.isNewExpression(node) || ts.isCallExpression(node) ? [node] : [];
}

/** Refuses a throw of an error the platform declares. */
export const noPlatformThrowRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { program, checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const sources = librarySources(program, context.cwd);
    const isPlatformError = (construction: ts.NewExpression | ts.CallExpression): boolean => {
      const declarations = checker.getSymbolAtLocation(construction.expression)?.declarations ?? [];
      return declarations.length > 0 && declarations.every((declaration) => sources.isDefaultLibrary(declaration.getSourceFile()));
    };
    return {
      ThrowStatement: (node: TSESTree.ThrowStatement): void => {
        if (constructions(toTs.get(node).expression).some(isPlatformError)) {
          context.report({ node: node.argument, message: PLATFORM_THROW_MESSAGE });
        }
      },
    };
  },
};
