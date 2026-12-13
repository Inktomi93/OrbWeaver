// A structural matcher (`toEqual`, `toStrictEqual`, `toMatchObject`) on an instance of a class that keeps state in
// `#private` fields goes wrong in two ways. When the expected value names a key the class serves from a getter, a failing
// match reads that getter on a copy and throws `Cannot read private member`, so the test reports a crash instead of the
// mismatch. When the expected value is itself such an instance, the matcher compares own fields only and passes while
// the private state differs, unless the class's own public fields mirror every private field member for member. A
// matcher on the class's own public fields shows its mismatch and stays legal. Received and expected values are judged by the checker's type: the class, a subclass, a union arm or an array element, and the
// same again wherever the received value holds one, in an object field or a generic's type argument (a `Map` value)
// that the expected value names too. `expect.objectContaining` and `expect.arrayContaining` are typed `any`, so the
// expected value they wrap is read from their argument.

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
const ASYMMETRIC_CONTAINERS = new Set(["objectContaining", "arrayContaining"]);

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

// The class keeps state its own public fields do not show: a `#private` field whose type is not an object every member
// of which an own public field of the same name and type holds. A mirrored class compares completely through its fields.
// Both sides are read from the class declaration, so a generic class compares its declared types.
function hidesState(checker: ts.TypeChecker, instance: ts.Type): boolean {
  const classes = (instance.getSymbol()?.declarations ?? []).filter(ts.isClassLike);
  const members = classes.flatMap((declaration) => [...declaration.members]);
  const privateFields = members.filter((member) => member.name !== undefined && ts.isPrivateIdentifier(member.name));
  const fields = new Map(
    members
      .filter((member): member is ts.PropertyDeclaration => ts.isPropertyDeclaration(member) && ts.isIdentifier(member.name))
      .map((member) => [member.name.getText(), checker.getTypeAtLocation(member)] as const),
  );
  const sameType = (left: ts.Type, right: ts.Type): boolean => checker.isTypeAssignableTo(left, right) && checker.isTypeAssignableTo(right, left);
  const mirrored = (privateType: ts.Type): boolean => {
    const held = privateType.isUnionOrIntersection() || checker.isArrayLikeType(privateType) ? [] : checker.getPropertiesOfType(privateType);
    return (
      held.length > 0 &&
      held.every((member) => {
        const field = fields.get(member.getName());
        return field !== undefined && sameType(field, checker.getTypeOfSymbol(member));
      })
    );
  };
  return privateFields.length === 0 || privateFields.some((member) => !(ts.isPropertyDeclaration(member) && mirrored(checker.getTypeAtLocation(member))));
}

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

// The expression whose type says what a matcher names: the argument of `expect.objectContaining(...)` or
// `expect.arrayContaining(...)`, else the expected value itself.
function namedExpected(expected: TSESTree.Expression): TSESTree.Node {
  const node = unwrapped(expected);
  if (node.type !== AST_NODE_TYPES.CallExpression) {
    return node;
  }
  const callee = unwrapped(node.callee);
  const [argument] = node.arguments;
  const asymmetric =
    callee.type === AST_NODE_TYPES.MemberExpression &&
    callee.object.type === AST_NODE_TYPES.Identifier &&
    callee.object.name === EXPECT &&
    ASYMMETRIC_CONTAINERS.has(staticName(callee) ?? "");
  return asymmetric && argument !== undefined && argument.type !== AST_NODE_TYPES.SpreadElement ? argument : node;
}

// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const isObject = (type: ts.Type): boolean => (type.flags & ts.TypeFlags.Object) !== 0;

// The type arguments of a generic reference (`Map<string, Failure>`), empty for any other type.
function referenceArguments(checker: ts.TypeChecker, type: ts.Type): readonly ts.Type[] {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript ObjectFlags is a compiler-owned bitfield.
  return isObject(type) && ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0 ? checker.getTypeArguments(type as ts.TypeReference) : [];
}

// The pairs a match compares one level down: each field both values name, and each type argument of one generic both
// are references to (a `Map`'s keys and values).
function innerPairs(checker: ts.TypeChecker, received: ts.Type, expected: ts.Type): readonly (readonly [ts.Type, ts.Type])[] {
  if (!(isObject(received) && isObject(expected))) {
    return [];
  }
  const receivedArguments = referenceArguments(checker, received);
  const expectedArguments = referenceArguments(checker, expected);
  const sameGeneric = receivedArguments.length > 0 && (received as ts.TypeReference).target === (expected as ts.TypeReference).target;
  const argumentPairs = sameGeneric ? receivedArguments.map((argument, index) => [argument, expectedArguments[index] ?? argument] as const) : [];
  const fieldPairs = checker.getPropertiesOfType(received).flatMap((property) => {
    const named = expected.getProperty(property.getName());
    return named === undefined ? [] : [[checker.getTypeOfSymbol(property), checker.getTypeOfSymbol(named)] as const];
  });
  return [...argumentPairs, ...fieldPairs];
}

// What a matcher of `expected` against one received shape goes wrong on at this level.
function shapeVerdict(checker: ts.TypeChecker, instances: readonly ts.Type[], named: readonly ts.Type[]): string | null {
  if (instances.length === 0) {
    return null;
  }
  if (named.some((shape) => holdsPrivateState(checker, shape) && hidesState(checker, shape))) {
    return INSTANCE_MESSAGE;
  }
  const getters = new Set(instances.flatMap((instance) => getterNames(checker, instance)));
  return named.some((shape) => checker.getPropertiesOfType(shape).some((property) => getters.has(property.getName()))) ? GETTER_MESSAGE : null;
}

// What a matcher of `expected` against a received value goes wrong on, or null when it shows its mismatch: judged at
// this level, then in every field or type argument both values hold. Each received type is walked once.
function matchVerdict(checker: ts.TypeChecker, received: ts.Type, expected: ts.Type, walked = new Set<ts.Type>()): string | null {
  if (walked.has(received)) {
    return null;
  }
  walked.add(received);
  const shapes = shapesOf(checker, received);
  const named = shapesOf(checker, expected);
  const instances = shapes.filter((shape) => holdsPrivateState(checker, shape));
  const here = shapeVerdict(checker, instances, named);
  if (here !== null) {
    return here;
  }
  const pairs = shapes
    .filter((shape) => !instances.includes(shape))
    .flatMap((shape) => named.flatMap((expectedShape) => innerPairs(checker, shape, expectedShape)));
  for (const [inner, innerNamed] of pairs) {
    const verdict = matchVerdict(checker, inner, innerNamed, walked);
    if (verdict !== null) {
      return verdict;
    }
  }
  return null;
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
        const message = matchVerdict(
          checker,
          received.resolves ? (checker.getAwaitedType(type) ?? type) : type,
          checker.getTypeAtLocation(toTs.get(namedExpected(expected))),
        );
        if (message !== null) {
          context.report({ node: call, message });
        }
      },
    };
  },
};
