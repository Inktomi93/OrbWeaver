// The checker reads the vocabulary rules share: a slot's string-literal values, a collection's member type and a table's
// key names.
import ts from "typescript";

export function isNullish(type: ts.Type): boolean {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
  return (type.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0;
}

export function targetOf(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript SymbolFlags is a compiler-owned bitfield.
  return (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol);
}

/**
 * The string-literal values a slot's type admits, nullish members set aside, or undefined when it admits any other
 * value (a plain `string`, a number, an object): such a slot is open and names no vocabulary.
 */
export function literalValues(checker: ts.TypeChecker, slot: ts.Type): ReadonlySet<string> | undefined {
  const resolved = slot.isTypeParameter() ? (checker.getBaseConstraintOfType(slot) ?? slot) : slot;
  const parts = (resolved.isUnion() ? resolved.types : [resolved]).filter((part) => !isNullish(part));
  if (parts.length === 0) {
    return undefined;
  }
  const values = new Set<string>();
  for (const part of parts) {
    if (!part.isStringLiteral()) {
      return undefined;
    }
    values.add(part.value);
  }
  return values;
}

const KEYED_COLLECTIONS: ReadonlySet<string> = new Set(["Map", "ReadonlyMap", "Set", "ReadonlySet", "WeakMap", "WeakSet"]);

const isReference = (type: ts.Type): type is ts.TypeReference =>
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags and ObjectFlags are compiler-owned bitfields.
  (type.flags & ts.TypeFlags.Object) !== 0 && ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0;

/** The member type a collection probes: an array's element, a set's element or a map's key; undefined for anything else. */
export function probedMemberType(checker: ts.TypeChecker, receiver: ts.Type): ts.Type | undefined {
  const collection = checker.getNonNullableType(receiver);
  if (checker.isArrayLikeType(collection)) {
    return checker.getIndexTypeOfType(collection, ts.IndexKind.Number);
  }
  const name = collection.getSymbol()?.getName();
  return name !== undefined && KEYED_COLLECTIONS.has(name) && isReference(collection) ? checker.getTypeArguments(collection)[0] : undefined;
}

/** Whether an object's type takes any string key: a string index signature on a type that is not an array. */
export function isStringIndexed(checker: ts.TypeChecker, object: ts.Type): boolean {
  const table = checker.getNonNullableType(object);
  return checker.getIndexInfoOfType(table, ts.IndexKind.String) !== undefined && !checker.isArrayLikeType(table);
}

/** The keys an object's type names, or undefined when it takes any string key. */
export function keysOf(checker: ts.TypeChecker, object: ts.Type): ReadonlySet<string> | undefined {
  const table = checker.getNonNullableType(object);
  if (checker.getIndexInfoOfType(table, ts.IndexKind.String) !== undefined || checker.isArrayLikeType(table)) {
    return undefined;
  }
  return new Set(table.getProperties().map((property) => property.getName()));
}
