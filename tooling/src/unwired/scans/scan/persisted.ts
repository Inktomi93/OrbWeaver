// The members a Drizzle JSON column persists. A row already stored keeps every member its shape had when it was
// written, so deleting such a member breaks reading those rows, which no product read in the tree shows.
//
// - A JSON column is a schema column whose drizzle type says `_.dataType` is `json`: text in json mode, a json blob, or
//   a json or jsonb column all count, by the type drizzle declares, never by the builder's name.
// - A column persists its declared data type (`_.data`, which `$type<T>()` sets) and the type of each value a Drizzle
//   store writes to it, so a shape stored into a loosely typed column (`JsonValue`) counts too. The stored value is
//   read by its type, never its spelling: a `key: value` or shorthand key, a spread row, a whole row a helper returns
//   and a list of rows each hand the column the type of the row's member of the column's name.
// - The walk goes through unions, intersections, index signatures (an array's elements) and each member's type, and
//   stops at a member declared outside the tree's own files: a library's or the standard library's members persist
//   nothing a cleanup could delete.

import type { Node } from "@typescript/native/ast";
import { isCallExpression } from "@typescript/native/ast";
import type { APIRequestGenerator, Symbol as NativeSymbol, Type } from "@typescript/native/sync";
import { all } from "@typescript/native/sync";
import { insertSelectWritesAt, storeWritesAt } from "../../engine/boundaries.ts";
import type { DeclKey } from "../../engine/decl-key.ts";
import { schemaTables } from "../../engine/drizzle-rows.ts";
import { libraryNames } from "../../engine/library-names.ts";
import type { NativeWorld } from "../../engine/native.ts";
import { childrenOf, propertyNamed, walkNodes } from "../../engine/native.ts";
import type { Resolver } from "../../engine/resolve.ts";
import { allOf } from "../../engine/resolve.ts";
import { isProduction } from "../../engine/worlds.ts";

// Drizzle's column metadata member and the two facts read off it.
const COLUMN_META = "_";
const DATA_TYPE = "dataType";
const DATA = "data";
const JSON_DATA = "json";

// One JSON column: its `table.column` label, its name, the id of its table's type, and its declared data type.
interface JsonColumn {
  readonly label: string;
  readonly name: string;
  readonly table: number;
  readonly data: Type;
}

// A column's declared data type when drizzle's type says it is stored as JSON, else undefined.
function* jsonData(world: NativeWorld, column: NativeSymbol): APIRequestGenerator<Type | undefined> {
  const { checker } = world;
  // drizzle declares `_`, `dataType` and `data`: library members, so no resolver lookup
  const meta = yield* checker.getPropertyOfType.gen(yield* checker.getTypeOfSymbol.gen(column), COLUMN_META);
  if (meta === undefined) {
    return undefined;
  }
  const metaType = yield* checker.getTypeOfSymbol.gen(meta);
  const [dataType, data] = yield* all(checker.getPropertyOfType.gen(metaType, DATA_TYPE), checker.getPropertyOfType.gen(metaType, DATA));
  const kind = dataType === undefined ? undefined : yield* checker.getTypeOfSymbol.gen(dataType);
  const json = kind?.isStringLiteralType() === true && kind.value === JSON_DATA;
  return json && data !== undefined ? yield* checker.getTypeOfSymbol.gen(data) : undefined;
}

function* jsonColumns(world: NativeWorld): APIRequestGenerator<readonly JsonColumn[]> {
  const { checker } = world;
  const found = yield* allOf(
    schemaTables(world).map(function* ({ binding, definition, columns }): APIRequestGenerator<readonly JsonColumn[]> {
      const table = yield* checker.getTypeAtLocation.gen(definition);
      const symbols = yield* all(...columns.map((name) => propertyNamed(checker, table, name.text)));
      const held = columns.flatMap((name, at) => {
        const symbol = symbols[at];
        return symbol === undefined ? [] : [{ label: `${binding}.${name.text}`, name: name.text, table: table.id, symbol }];
      });
      const datas = yield* all(...held.map(({ symbol }) => jsonData(world, symbol)));
      return held.flatMap((column, at) => {
        const data = datas[at];
        return data === undefined ? [] : [{ label: column.label, name: column.name, table: column.table, data }];
      });
    }),
  );
  return found.flat();
}

// The rows a stored value holds: a list's elements, or the value itself.
function* storedRows(world: NativeWorld, value: Type): APIRequestGenerator<readonly Type[]> {
  const { checker } = world;
  if ((yield* checker.isArrayType.gen(value)) && value.isTypeReference()) {
    return (yield* checker.getTypeArguments.gen(value)).slice(0, 1);
  }
  return [value];
}

// The value each production Drizzle store writes to a JSON column, with that column: the type of the stored row's member
// of the column's name, whatever spelling built the row.
function* storedValues(world: NativeWorld, columns: readonly JsonColumn[]): APIRequestGenerator<readonly { readonly label: string; readonly value: Type }[]> {
  const names = libraryNames(world);
  const stores: { readonly table: Node; readonly value: Node }[] = [];
  for (const file of world.files.filter((source) => isProduction(world.fileOfSource(source)))) {
    const visit = (node: Node): boolean => {
      // only a call can be a store; testing first spares the two empty lists every other node would allocate
      if (isCallExpression(node)) {
        stores.push(...storeWritesAt(node, names), ...insertSelectWritesAt(node, names));
      }
      return true;
    };
    walkNodes(childrenOf(file), visit);
  }
  const byTable = Map.groupBy(columns, ({ table }) => table);
  const { checker } = world;
  const found = yield* allOf(
    stores.map(function* ({ table, value }): APIRequestGenerator<readonly { readonly label: string; readonly value: Type }[]> {
      const json = byTable.get((yield* checker.getTypeAtLocation.gen(table)).id) ?? [];
      if (json.length === 0) {
        return [];
      }
      const rows = yield* storedRows(world, yield* checker.getTypeAtLocation.gen(value));
      const members = yield* all(...rows.flatMap((row) => json.map(({ name }) => propertyNamed(checker, row, name))));
      const labels = rows.flatMap(() => json.map(({ label }) => label));
      const held = members.flatMap((member, at) => (member === undefined ? [] : [{ label: labels[at] ?? "", member }]));
      const types = yield* all(...held.map(({ member }) => checker.getTypeOfSymbol.gen(member)));
      return held.flatMap(({ label }, at) => {
        const type = types[at];
        return type === undefined ? [] : [{ label, value: type }];
      });
    }),
  );
  return found.flat();
}

// What one type gives the walk: the in-tree members it declares and the types one step below it.
function* stepOf(world: NativeWorld, type: Type): APIRequestGenerator<{ readonly members: readonly NativeSymbol[]; readonly next: readonly Type[] }> {
  const { checker } = world;
  if (type.isUnionType() || type.isIntersectionType()) {
    return { members: [], next: yield* type.getTypes.gen() };
  }
  if (!type.isObjectType()) {
    return { members: [], next: [] };
  }
  const [properties, indexes] = yield* all(checker.getPropertiesOfType.gen(type), checker.getIndexInfosOfType.gen(type));
  const members = properties.filter((property) => property.declarations.some((handle) => world.fileOf(handle) !== null));
  const types = yield* all(...members.map((member) => checker.getTypeOfSymbol.gen(member)));
  return { members, next: [...types, ...indexes.map(({ valueType }) => valueType)] };
}

// What the walk keeps of one type: its in-tree members and the ids of the types one step below it.
interface Step {
  readonly members: readonly NativeSymbol[];
  readonly next: readonly number[];
}

// Every type reachable from `roots`, stepped once in batched rounds however many columns reach it, by type id.
function* stepsFrom(world: NativeWorld, roots: readonly Type[]): APIRequestGenerator<ReadonlyMap<number, Step>> {
  const steps = new Map<number, Step>();
  let frontier = roots;
  while (frontier.length > 0) {
    const fresh = [...new Map(frontier.filter(({ id }) => !steps.has(id)).map((type) => [type.id, type])).values()];
    const stepped = yield* allOf(fresh.map((type) => stepOf(world, type)));
    for (const [at, type] of fresh.entries()) {
      const { members = [], next = [] } = stepped[at] ?? {};
      steps.set(type.id, { members, next: next.map(({ id }) => id) });
    }
    frontier = stepped.flatMap(({ next }) => next);
  }
  return steps;
}

// The in-tree members reachable from one root type, by symbol id.
function reachedMembers(steps: ReadonlyMap<number, Step>, root: Type): ReadonlyMap<number, NativeSymbol> {
  const reached = new Map<number, NativeSymbol>();
  const seen = new Set<number>();
  const pending = [root.id];
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    const step = seen.has(id) ? undefined : steps.get(id);
    seen.add(id);
    for (const member of step?.members ?? []) {
      reached.set(member.id, member);
    }
    pending.push(...(step?.next ?? []));
  }
  return reached;
}

/** Each member declaration a JSON column persists, with the `table.column` labels of the columns that persist it. */
export function* persistedMembers(world: NativeWorld, resolver: Resolver): APIRequestGenerator<ReadonlyMap<DeclKey, readonly string[]>> {
  const columns = yield* jsonColumns(world);
  const roots = [...columns.map(({ label, data }) => ({ label, value: data })), ...(yield* storedValues(world, columns))];
  const steps = yield* stepsFrom(
    world,
    roots.map(({ value }) => value),
  );
  const symbols = new Map<number, NativeSymbol>();
  const labelsOf = new Map<number, Set<string>>();
  for (const { label, value } of roots) {
    for (const [id, member] of reachedMembers(steps, value)) {
      symbols.set(id, member);
      labelsOf.set(id, (labelsOf.get(id) ?? new Set()).add(label));
    }
  }
  const ids = [...symbols.keys()];
  const decls = yield* resolver.declarationsOf([...symbols.values()]);
  const persisted = new Map<DeclKey, Set<string>>();
  for (const [at, id] of ids.entries()) {
    for (const decl of decls[at] ?? []) {
      const labels = persisted.getOrInsertComputed(decl, () => new Set());
      for (const label of labelsOf.get(id) ?? []) {
        labels.add(label);
      }
    }
  }
  return new Map([...persisted].map(([decl, labels]) => [decl, [...labels].sort()]));
}
