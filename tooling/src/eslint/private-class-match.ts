// A structural matcher (`toEqual`, `toStrictEqual`, `toMatchObject`) walks the received value's members to build its diff.
// On an instance of a class that keeps its state in `#private` fields behind getters, a failing match reads a getter on a
// copy and throws `Cannot read private member`, so the test reports a crash instead of the mismatch it exists to show.
// The received value is judged by the checker's type: the class itself, a subclass, a union arm or an array element.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { staticName, unwrapped } from "./test-derivation.ts";

const MESSAGE =
  "A structural matcher on an instance of a class with `#private` fields throws on the private member when it fails, so the mismatch never shows: assert the class's public reads instead.";
const STRUCTURAL_MATCHERS = new Set(["toEqual", "toStrictEqual", "toMatchObject"]);
// Chain links between `expect(x)` and the matcher that change nothing about what is compared.
const NEGATION = "not";
const RESOLVES = "resolves";
const EXPECT = "expect";
const SOFT = "soft";

// An instance of a class that declares a `#private` member, itself or through a base class.
function declaresPrivateState(checker: ts.TypeChecker, type: ts.Type, seen: Set<ts.Type>): boolean {
  if (seen.has(type)) {
    return false;
  }
  seen.add(type);
  const symbol = type.getSymbol();
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript SymbolFlags is a compiler-owned bitfield.
  if (symbol === undefined || (symbol.flags & ts.SymbolFlags.Class) === 0) {
    return false;
  }
  const own = (symbol.declarations ?? []).some(
    (declaration) => ts.isClassLike(declaration) && declaration.members.some((member) => member.name !== undefined && ts.isPrivateIdentifier(member.name)),
  );
  // A generic class's instance is a reference to its declared class type, which is the one that names its bases.
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript ObjectFlags is a compiler-owned bitfield.
  const reference = (type.flags & ts.TypeFlags.Object) !== 0 && ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0;
  const target = reference ? (type as ts.TypeReference).target : type;
  const bases = target.isClassOrInterface() ? checker.getBaseTypes(target) : [];
  return own || bases.some((base) => declaresPrivateState(checker, base, seen));
}

// The instance types a received value holds: itself, each arm of a union, each element of an array or tuple. A
// recursive alias (`type Json = string | readonly Json[]`) reaches its own type again, so each type is walked once.
function holdsPrivateState(checker: ts.TypeChecker, type: ts.Type, walked = new Set<ts.Type>(), classes = new Set<ts.Type>()): boolean {
  if (walked.has(type)) {
    return false;
  }
  walked.add(type);
  if (type.isUnion()) {
    return type.types.some((arm) => holdsPrivateState(checker, arm, walked, classes));
  }
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    return checker.getTypeArguments(type as ts.TypeReference).some((element) => holdsPrivateState(checker, element, walked, classes));
  }
  return declaresPrivateState(checker, type, classes);
}

// The value `expect(...)` received for this matcher, and whether `.resolves` sits between them; undefined when the
// chain is not rooted at `expect` or `expect.soft`.
function receivedOf(matcher: TSESTree.MemberExpression): { readonly value: TSESTree.Node; readonly resolves: boolean } | undefined {
  let resolves = false;
  let node = unwrapped(matcher.object);
  while (node.type === AST_NODE_TYPES.MemberExpression) {
    const link = staticName(node);
    if (link !== NEGATION && link !== RESOLVES) {
      return undefined;
    }
    resolves ||= link === RESOLVES;
    node = unwrapped(node.object);
  }
  if (node.type !== AST_NODE_TYPES.CallExpression) {
    return undefined;
  }
  const callee = unwrapped(node.callee);
  const rooted =
    (callee.type === AST_NODE_TYPES.Identifier && callee.name === EXPECT) ||
    (callee.type === AST_NODE_TYPES.MemberExpression &&
      callee.object.type === AST_NODE_TYPES.Identifier &&
      callee.object.name === EXPECT &&
      staticName(callee) === SOFT);
  const [value] = node.arguments;
  return rooted && value !== undefined && value.type !== AST_NODE_TYPES.SpreadElement ? { value, resolves } : undefined;
}

/** Refuses `toEqual`, `toStrictEqual` and `toMatchObject` on a received value the checker types as an instance of a
 *  class that declares `#private` members, directly, through a base class, a union arm or an array element. */
export const privateClassMatchRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    return {
      "CallExpression[callee]"(call: TSESTree.CallExpression): void {
        const callee = unwrapped(call.callee);
        if (callee.type !== AST_NODE_TYPES.MemberExpression || !STRUCTURAL_MATCHERS.has(staticName(callee) ?? "")) {
          return;
        }
        const received = receivedOf(callee);
        if (received === undefined) {
          return;
        }
        const type = checker.getTypeAtLocation(toTs.get(received.value));
        if (holdsPrivateState(checker, received.resolves ? (checker.getAwaitedType(type) ?? type) : type)) {
          context.report({ node: call, message: MESSAGE });
        }
      },
    };
  },
};
