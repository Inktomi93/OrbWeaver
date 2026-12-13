// A structural matcher (`toEqual`, `toStrictEqual`, `toMatchObject`) on an instance of a class that keeps state in
// `#private` fields goes wrong in two ways. When the expected value names a key the class serves from a getter, a failing
// match reads that getter on a copy and throws `Cannot read private member`, so the test reports a crash instead of the
// mismatch. When the expected value is itself such an instance, the matcher compares own fields only and passes while
// the private state differs. A matcher on the class's own public fields shows its mismatch and stays legal. Received and
// expected values are judged by the checker's type: the class, a subclass, a union arm or an array element.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { staticName, unwrapped } from "./test-derivation.ts";

const GETTER_MESSAGE =
  "A structural matcher that names a getter of a class with `#private` fields throws on the private member when it fails, so the mismatch never shows: assert the getter's value directly.";
const INSTANCE_MESSAGE =
  "A structural matcher between instances of a class with `#private` fields compares own fields only and passes while the private state differs: compare by identity or assert the class's public reads.";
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

// The shapes a value holds: itself, each arm of a union, each element of an array or tuple. A recursive alias
// (`type Json = string | readonly Json[]`) reaches its own type again, so each type is walked once.
function shapesOf(checker: ts.TypeChecker, type: ts.Type, walked = new Set<ts.Type>()): readonly ts.Type[] {
  if (walked.has(type)) {
    return [];
  }
  walked.add(type);
  if (type.isUnion()) {
    return type.types.flatMap((arm) => shapesOf(checker, arm, walked));
  }
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    return checker.getTypeArguments(type as ts.TypeReference).flatMap((element) => shapesOf(checker, element, walked));
  }
  return [type];
}

const holdsPrivateState = (checker: ts.TypeChecker, type: ts.Type): boolean => declaresPrivateState(checker, type, new Set());

// The names an instance serves from a getter, its base classes' included.
const getterNames = (checker: ts.TypeChecker, instance: ts.Type): readonly string[] =>
  checker
    .getPropertiesOfType(instance)
    .filter((property) => (property.declarations ?? []).some(ts.isGetAccessorDeclaration))
    .map((property) => property.getName());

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

// What a matcher of `expected` against a received value goes wrong on, or null when it shows its mismatch.
function matchVerdict(checker: ts.TypeChecker, received: ts.Type, expected: ts.Type): string | null {
  const instances = shapesOf(checker, received).filter((shape) => holdsPrivateState(checker, shape));
  if (instances.length === 0) {
    return null;
  }
  const named = shapesOf(checker, expected);
  if (named.some((shape) => holdsPrivateState(checker, shape))) {
    return INSTANCE_MESSAGE;
  }
  const getters = new Set(instances.flatMap((instance) => getterNames(checker, instance)));
  return named.some((shape) => checker.getPropertiesOfType(shape).some((property) => getters.has(property.getName()))) ? GETTER_MESSAGE : null;
}

/** Refuses `toEqual`, `toStrictEqual` and `toMatchObject` on an instance of a class that declares `#private` members when
 *  the expected value names one of its getters or is itself such an instance. */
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
        const [expected] = call.arguments;
        if (expected === undefined || expected.type === AST_NODE_TYPES.SpreadElement) {
          return;
        }
        const type = checker.getTypeAtLocation(toTs.get(received.value));
        const message = matchVerdict(checker, received.resolves ? (checker.getAwaitedType(type) ?? type) : type, checker.getTypeAtLocation(toTs.get(expected)));
        if (message !== null) {
          context.report({ node: call, message });
        }
      },
    };
  },
};
