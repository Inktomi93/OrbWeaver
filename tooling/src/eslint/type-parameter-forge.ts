// A nominal type (a class with a private member) cannot be written as a literal, so the only way to make one without its
// constructor is a cast. A generic helper hides that cast from every rule that judges a cast's target, because it casts to
// its own type parameter (`value as T`, `[value] as T[]`, `Promise.resolve(value) as Promise<T>`), and its caller picks
// the nominal type at the call. The call is the one place the instantiation is visible, so the forge is judged there: a
// type parameter instantiated with the nominal type that no parameter of the callee takes. A parameter that takes it
// means the caller hands in a value of that type, which only its constructor made.
// A type parameter a callee takes only in a callback's own parameter (`(take: (value: T) => void) => T`) counts as taken.

import ts from "typescript";

// Past this many nested type arguments a walk stops: a forged value sits within a container or two.
const TYPE_ARGUMENT_DEPTH_MAX = 4;

function isTypeReference(type: ts.Type): type is ts.TypeReference {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags and ObjectFlags are compiler-owned bitfields.
  return (type.flags & ts.TypeFlags.Object) !== 0 && ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0;
}

/** Whether `type`, a union or intersection member of it, or a type argument it carries (`Promise<X>`, `readonly X[]`)
 *  is a type `nominal` accepts. Object members are not walked: a holder of a nominal value is not one. */
export function holdsNominal(checker: ts.TypeChecker, type: ts.Type, nominal: (type: ts.Type) => boolean, depth = 0): boolean {
  if (nominal(type)) {
    return true;
  }
  const parts = [
    ...(type.isUnionOrIntersection() ? type.types : []),
    ...(type.aliasTypeArguments ?? []),
    ...(isTypeReference(type) ? checker.getTypeArguments(type) : []),
  ];
  return depth < TYPE_ARGUMENT_DEPTH_MAX && parts.some((part) => holdsNominal(checker, part, nominal, depth + 1));
}

function mentions(checker: ts.TypeChecker, node: ts.Node, parameter: ts.Symbol): boolean {
  if (ts.isTypeReferenceNode(node) && checker.getSymbolAtLocation(node.typeName) === parameter) {
    return true;
  }
  return ts.forEachChild(node, (child) => mentions(checker, child, parameter)) === true;
}

/** Whether a call instantiates, with a type `nominal` accepts, a type parameter that no parameter of its callee takes. */
export function forgesThroughTypeParameter(checker: ts.TypeChecker, call: ts.CallExpression, nominal: (type: ts.Type) => boolean): boolean {
  const signature = checker.getResolvedSignature(call);
  const declaration = signature?.getDeclaration();
  const instantiated = signature === undefined ? undefined : checker.getTypeArgumentsForResolvedSignature(signature);
  if (declaration === undefined || instantiated === undefined) {
    return false;
  }
  return (declaration.typeParameters ?? []).some((parameter, index) => {
    const argument = instantiated[index];
    const symbol = checker.getSymbolAtLocation(parameter.name);
    return (
      argument !== undefined &&
      symbol !== undefined &&
      holdsNominal(checker, argument, nominal) &&
      !declaration.parameters.some((taken) => taken.type !== undefined && mentions(checker, taken.type, symbol))
    );
  });
}
