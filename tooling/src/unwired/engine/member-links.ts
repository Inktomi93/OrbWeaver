// Uses no name joins to the member they use, found by declaration syntax: a holder typed `Owner["m"]` and an overload's
// parameter beside its implementation's.
//
// - A member typed `Owner["m"]` derives its value from the owner's member, as a port derived from its owner does: a read
//   of it reads `Owner.m`. So does a member typed by a branded list of the owner's elements,
//   `readonly (Owner["m"][number] & Brand)[]`, written out or through a generic alias the member binds the key of.
// - A parameter or variable typed `Owner["m"]` reads `Owner.m` only when the value it holds is the member's value: its
//   initializer, or an argument some call passes it, is an identifier a literal also writes into `Owner.m`, as a
//   composition root builds a verb once, puts it in the service and hands it to a sibling. The annotation alone credits
//   nothing, since any value of the member's type fits the binding. A call in a program apart from the binding's own
//   (worlds.ts WORLDS_APART) is not joined.
// - An overload's parameter types are what callers write; the implementation reads its own. Each implementation
//   parameter type is the slot of the overload's at the same position, through a returned function type too.

import type {
  CallExpression,
  FunctionDeclaration,
  Identifier,
  Node,
  NodeArray,
  ObjectLiteralExpression,
  ParameterDeclaration,
  TypeNode,
  TypeReferenceNode,
} from "@typescript/native/ast";
import {
  isArrayTypeNode,
  isArrowFunction,
  isCallExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionTypeNode,
  isIdentifier,
  isIndexedAccessTypeNode,
  isIntersectionTypeNode,
  isLiteralTypeNode,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedTypeNode,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertySignatureDeclaration,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeOperatorNode,
  isTypeReferenceNode,
  isVariableDeclaration,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Type } from "@typescript/native/sync";
import type { DeclKey } from "./decl-key.ts";
import { declKeyParts } from "./decl-key.ts";
import { nodeAt } from "./declared.ts";
import type { FlowPair, Flows } from "./flows.ts";
import { addAll, shorthandValuesOf, symbolsAtOf, typesAtOf, unwrap } from "./resolve.ts";
import type { GraphState } from "./state.ts";
import type { FileVisitor, LensVisitor } from "./walk.ts";

const NO_WRITES = (): void => undefined;

// `Owner["m"]` through parentheses: the owner's type node and the member name.
interface Indexed {
  readonly owner: TypeNode;
  readonly name: string;
}

function indexedOwner(type: TypeNode | undefined): Indexed | null {
  let at = type;
  while (at !== undefined && isParenthesizedTypeNode(at)) {
    at = at.type;
  }
  if (at === undefined || !isIndexedAccessTypeNode(at)) {
    return null;
  }
  const name = keyName(at.indexType);
  return name === null ? null : { owner: at.objectType, name };
}

function keyName(index: TypeNode | undefined): string | null {
  const literal = index !== undefined && isLiteralTypeNode(index) ? index.literal : undefined;
  return literal !== undefined && isStringLiteral(literal) ? literal.text : null;
}

// The `Owner[K]` a member's type holds the data of, through the wrappers that keep that data: parentheses, `readonly`,
// a list of it, its element `[number]` and a brand intersected onto it, as `readonly (Owner["ids"][number] & Brand)[]`.
// The key is left as written, so an alias body's type parameter can be bound by its caller.
function heldIndex(type: TypeNode | undefined): { readonly owner: TypeNode; readonly index: TypeNode } | null {
  if (type === undefined) {
    return null;
  }
  if (isParenthesizedTypeNode(type) || (isTypeOperatorNode(type) && type.operator === SyntaxKind.ReadonlyKeyword)) {
    return heldIndex(type.type);
  }
  if (isArrayTypeNode(type)) {
    return heldIndex(type.elementType);
  }
  if (isIntersectionTypeNode(type)) {
    const held = type.types.flatMap((arm) => {
      const found = heldIndex(arm);
      return found === null ? [] : [found];
    });
    return held.length === 1 ? (held[0] ?? null) : null;
  }
  if (!isIndexedAccessTypeNode(type)) {
    return null;
  }
  return type.indexType.kind === SyntaxKind.NumberKeyword ? heldIndex(type.objectType) : { owner: type.objectType, index: type.indexType };
}

// A member typed by a generic alias whose body holds `Owner[K]` for one of its type parameters, as
// `BrandedIds<"sections", Brand>` over `readonly (Caps[Key][number] & Brand)[]`: the reference binds `K` to a key.
function aliasedOwner(alias: Node, reference: TypeReferenceNode): Indexed | null {
  if (!isTypeAliasDeclaration(alias)) {
    return null;
  }
  const held = heldIndex(alias.type);
  if (held === null || !isTypeReferenceNode(held.index) || !isIdentifier(held.index.typeName)) {
    return null;
  }
  const parameter = held.index.typeName.text;
  const at = (alias.typeParameters ?? []).findIndex((declared) => declared.name.text === parameter);
  const name = at < 0 ? null : keyName(reference.typeArguments?.[at]);
  return name === null ? null : { owner: held.owner, name };
}

// A member typed by a reference to a generic alias, `Ids<"sections", Brand>`.
function aliasReference(member: Node): FileFinds["aliased"][number]["reference"] | null {
  const type = isPropertySignatureDeclaration(member) ? member.type : undefined;
  return type !== undefined && isTypeReferenceNode(type) && type.typeArguments !== undefined && isIdentifier(type.typeName)
    ? (type as FileFinds["aliased"][number]["reference"])
    : null;
}

// A member's own `Owner["m"]`, through the wrappers {@link heldIndex} names.
function memberOwner(type: TypeNode | undefined): Indexed | null {
  const held = heldIndex(type);
  const name = held === null ? null : keyName(held.index);
  return held === null || name === null ? null : { owner: held.owner, name };
}

// The identifier a value is, through parentheses, assertions and `!`; null for any other expression.
function identifierOf(node: Node | undefined): Identifier | null {
  const value = unwrap(node);
  return value !== undefined && isIdentifier(value) ? value : null;
}

// The declaration a call of a function resolves to, and its name: a declared function or method itself, or the
// variable an arrow is bound to.
function calleeOf(fn: Node): { readonly declaration: Node; readonly name: string } | null {
  if ((isFunctionDeclaration(fn) || isMethodDeclaration(fn)) && fn.name !== undefined && isIdentifier(fn.name)) {
    return { declaration: fn, name: fn.name.text };
  }
  return (isArrowFunction(fn) || isFunctionExpression(fn)) && isVariableDeclaration(fn.parent) && isIdentifier(fn.parent.name)
    ? { declaration: fn.parent, name: fn.parent.name.text }
    : null;
}

// A parameter or variable typed `Owner["m"]`, with where its value comes from: a variable's initializer, or the function
// a call supplies a parameter of and the parameter's position.
interface DerivedBinding extends Indexed {
  readonly node: Node;
  readonly initializer: Identifier | null;
  readonly callee: { readonly declaration: Node; readonly name: string } | null;
  readonly index: number;
}

function derivedBinding(node: Node): DerivedBinding | null {
  if (!((isParameterDeclaration(node) || isVariableDeclaration(node)) && isIdentifier(node.name))) {
    return null;
  }
  const owned = indexedOwner(node.type);
  if (owned === null) {
    return null;
  }
  if (isVariableDeclaration(node)) {
    return { node, ...owned, initializer: identifierOf(node.initializer), callee: null, index: -1 };
  }
  const fn = node.parent as Node & { readonly parameters: NodeArray<ParameterDeclaration> };
  return { node, ...owned, initializer: null, callee: calleeOf(fn), index: fn.parameters.indexOf(node) };
}

// A call and the name its callee spells: `f(...)` or `x.f(...)`.
function calledName(node: Node): { readonly call: CallExpression; readonly name: Identifier } | null {
  if (!isCallExpression(node)) {
    return null;
  }
  const callee = isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
  return isIdentifier(callee) ? { call: node, name: callee } : null;
}

type Signature = FunctionDeclaration & { readonly name: Identifier };

interface TypeNodePair {
  readonly overload: TypeNode;
  readonly implementation: TypeNode;
}

// Each overload's type node beside the implementation's, by parameter position and through a returned function type.
function overloadPairs(implementation: Signature): readonly TypeNodePair[] {
  const overloads: Signature[] = [];
  implementation.parent.forEachChild((node) => {
    if (isFunctionDeclaration(node) && node.body === undefined && node.name?.text === implementation.name.text) {
      overloads.push(node as Signature);
    }
  });
  return overloads.flatMap((overload) => typePairs(overload, implementation));
}

interface Signed {
  readonly parameters: NodeArray<ParameterDeclaration>;
  readonly type?: TypeNode | undefined;
}

function typePairs(overload: Signed, implementation: Signed): readonly TypeNodePair[] {
  const pairs = overload.parameters.flatMap((parameter, at) => {
    const own = implementation.parameters[at]?.type;
    return parameter.type === undefined || own === undefined ? [] : [{ overload: parameter.type, implementation: own }];
  });
  const { type: returned } = overload;
  const { type: implemented } = implementation;
  return returned !== undefined && implemented !== undefined && isFunctionTypeNode(returned) && isFunctionTypeNode(implemented)
    ? [...pairs, ...typePairs(returned, implemented)]
    : pairs;
}

// The names the program's derived bindings take their values from, read once from syntax over every file: the functions
// whose parameters they are, and the identifiers handed to those functions or initializing the variables.
export interface Spellings {
  readonly callees: ReadonlySet<string>;
  readonly values: ReadonlySet<string>;
}

/** The spellings of every file a walk hands it. Which calls hand values on is known only once every callee is, so the
 *  walk keeps each call's identifier arguments by its callee's name and keeps those of a callee at the end. */
export function spellingsVisitor(): LensVisitor<Spellings> {
  const callees = new Set<string>();
  const values = new Set<string>();
  const handed = new Map<string, string[]>();
  const visit = (node: Node): void => {
    const binding = derivedBinding(node);
    if (binding?.callee !== null && binding?.callee !== undefined) {
      callees.add(binding.callee.name);
    }
    if (binding?.initializer !== null && binding?.initializer !== undefined) {
      values.add(binding.initializer.text);
    }
    const called = calledName(node);
    for (const argument of called === null ? [] : called.call.arguments) {
      const value = identifierOf(argument);
      if (value !== null && called !== null) {
        handed.getOrInsert(called.name.text, []).push(value.text);
      }
    }
  };
  const done = (): Spellings => {
    for (const callee of callees) {
      for (const value of handed.get(callee) ?? []) {
        values.add(value);
      }
    }
    return { callees, values };
  };
  return { enter: () => visit, done };
}

// What one file's syntax holds for the links.
interface FileFinds {
  readonly members: (Indexed & { readonly member: Node })[];
  /** A member typed by a generic alias reference, whose declaration says whether it holds an owner's member. */
  readonly aliased: { readonly member: Node; readonly reference: TypeReferenceNode & { readonly typeName: Identifier } }[];
  readonly bindings: DerivedBinding[];
  readonly implementations: Signature[];
  readonly supplies: { readonly callee: Identifier; readonly index: number; readonly value: Identifier }[];
  /** `value` is the key itself for a shorthand, whose value the checker answers apart from its property. */
  readonly writes: { readonly literal: ObjectLiteralExpression; readonly name: string; readonly value: Node; readonly shorthand: boolean }[];
}

// A literal key whose value is an identifier a derived binding may take: `{ bundle }` or `{ bundle: verb }`.
function keyWrite(node: Node, values: ReadonlySet<string>): FileFinds["writes"][number] | null {
  if (!((isShorthandPropertyAssignment(node) || isPropertyAssignment(node)) && isObjectLiteralExpression(node.parent) && isIdentifier(node.name))) {
    return null;
  }
  const shorthand = isShorthandPropertyAssignment(node);
  const value = shorthand ? node.name : identifierOf(node.initializer);
  return value !== null && values.has(value.text) ? { literal: node.parent, name: node.name.text, value: shorthand ? node : value, shorthand } : null;
}

// Each identifier argument a call hands to a function a derived parameter belongs to, by the argument's position.
function suppliesAt(node: Node, callees: ReadonlySet<string>): FileFinds["supplies"] {
  const called = calledName(node);
  if (called === null || !callees.has(called.name.text)) {
    return [];
  }
  return called.call.arguments.flatMap((argument, index) => {
    const value = identifierOf(argument);
    return value === null ? [] : [{ callee: called.name, index, value }];
  });
}

function findsVisit(finds: FileFinds, { callees, values }: Spellings): (node: Node) => void {
  return (node) => {
    const owned = isPropertySignatureDeclaration(node) ? memberOwner(node.type) : null;
    if (owned !== null) {
      finds.members.push({ member: node, ...owned });
    }
    const reference = owned === null ? aliasReference(node) : null;
    if (reference !== null) {
      finds.aliased.push({ member: node, reference });
    }
    const binding = derivedBinding(node);
    if (binding !== null) {
      finds.bindings.push(binding);
    }
    if (isFunctionDeclaration(node) && node.body !== undefined && node.name !== undefined) {
      finds.implementations.push(node as Signature);
    }
    finds.supplies.push(...suppliesAt(node, callees));
    const write = keyWrite(node, values);
    if (write !== null) {
      finds.writes.push(write);
    }
  };
}

// A derived binding's resolved facts, kept past the file's answers.
interface HeldBinding {
  readonly key: DeclKey;
  readonly members: readonly DeclKey[];
  readonly initializer: readonly DeclKey[];
  readonly callee: DeclKey | null;
  readonly index: number;
}

/** The links one program's walk adds by declaration syntax, file by file, with the bindings settled after the walk. */
export class MemberLinks {
  readonly #state: GraphState;
  readonly #flows: Flows;
  #spellings: Spellings = { callees: new Set(), values: new Set() };
  // Each judged file's syntax for the links, kept on the build's walk until the file's links pass reads it.
  readonly #finds = new Map<string, FileFinds>();
  readonly #bindings: HeldBinding[] = [];
  // The identifiers each call hands a derived parameter, by `callee#index`, and the members each identifier is written into.
  readonly #supplied = new Map<string, Set<DeclKey>>();
  readonly #holds = new Map<DeclKey, Set<DeclKey>>();

  constructor(state: GraphState, flows: Flows) {
    this.#state = state;
    this.#flows = flows;
  }

  /** The program's spellings, from the build's pre-pass; the walk's visitor matches every file against them. */
  spell(spellings: Spellings): void {
    this.#spellings = spellings;
  }

  /** The visitor that keeps each file of `judged` its syntax for the links, on the build's walk. */
  visitor(judged: ReadonlySet<string>): FileVisitor {
    return {
      enter: (file): ((node: Node) => void) | null => {
        if (!judged.has(file)) {
          return null;
        }
        const finds: FileFinds = { members: [], aliased: [], bindings: [], implementations: [], supplies: [], writes: [] };
        this.#finds.set(file, finds);
        return findsVisit(finds, this.#spellings);
      },
    };
  }

  /** The file's indexed members, overloads, derived bindings, their supplies and the identifiers literals write, as a
   *  request generator: its writes come back for the caller to run in walk order. Call {@link Flows.readyLinks} first. */
  *fileOf(file: string): APIRequestGenerator<() => void> {
    const finds = this.#finds.get(file);
    if (finds === undefined) {
      return NO_WRITES;
    }
    this.#finds.delete(file);
    const members = yield* this.#membersOf([...finds.members, ...(yield* this.#aliasedMembersOf(finds.aliased))]);
    const bindings = yield* this.#bindingsOf(finds.bindings);
    const supplies = yield* this.#suppliesOf(finds.supplies);
    const writes = yield* this.#writesOf(finds.writes);
    yield* this.#overloadsOf(finds.implementations, file);
    return (): void => {
      members();
      bindings();
      supplies();
      writes();
    };
  }

  // Each entry beside the type its `owner` names.
  *#ownedOf<T extends Indexed>(found: readonly T[]): APIRequestGenerator<readonly (T & { readonly type: Type })[]> {
    const owners = yield* typesAtOf(
      this.#state.world,
      found.map(({ owner }) => owner),
    );
    return found.flatMap((entry, at) => {
      const type = owners[at];
      return type === undefined ? [] : [{ ...entry, type }];
    });
  }

  *#membersOf(found: FileFinds["members"]): APIRequestGenerator<() => void> {
    const state = this.#state;
    const owned = yield* this.#ownedOf(found);
    const targets = yield* state.slotMembersOf(owned);
    return (): void => {
      for (const [at, { member }] of owned.entries()) {
        const key = state.resolver.keyOf(member);
        for (const target of (targets[at] ?? []).filter((decl) => decl !== key)) {
          state.derivations.push([key, target]);
        }
      }
    };
  }

  // Each alias-typed member whose alias body holds an owner's member for the key its reference binds, through an import.
  *#aliasedMembersOf(found: FileFinds["aliased"]): APIRequestGenerator<FileFinds["members"]> {
    const state = this.#state;
    const keys = yield* state.declarationsOf(
      yield* symbolsAtOf(
        state.world,
        found.map(({ reference }) => reference.typeName),
      ),
    );
    return found.flatMap(({ member, reference }, at) =>
      (keys[at] ?? []).flatMap((key) => {
        const parts = declKeyParts(key);
        const source = state.world.source(parts.file);
        const alias = source === undefined ? undefined : nodeAt(source, parts);
        const owned = alias === undefined ? null : aliasedOwner(alias, reference);
        return owned === null ? [] : [{ member, ...owned }];
      }),
    );
  }

  *#bindingsOf(found: FileFinds["bindings"]): APIRequestGenerator<() => void> {
    const state = this.#state;
    const owned = yield* this.#ownedOf(found);
    const members = yield* state.slotMembersOf(owned);
    const initializers = yield* this.#keysAtOf(owned.map(({ initializer }) => initializer));
    return (): void => {
      for (const [at, binding] of owned.entries()) {
        this.#bindings.push({
          key: state.resolver.keyOf(binding.node),
          members: members[at] ?? [],
          initializer: initializers[at] ?? [],
          callee: binding.callee === null ? null : state.resolver.keyOf(binding.callee.declaration),
          index: binding.index,
        });
      }
    };
  }

  *#suppliesOf(found: FileFinds["supplies"]): APIRequestGenerator<() => void> {
    const callees = yield* this.#keysAtOf(found.map(({ callee }) => callee));
    const values = yield* this.#keysAtOf(found.map(({ value }) => value));
    return (): void => {
      for (const [at, { index }] of found.entries()) {
        for (const callee of callees[at] ?? []) {
          addAll(this.#supplied, `${callee}#${String(index)}`, values[at] ?? []);
        }
      }
    };
  }

  *#writesOf(found: FileFinds["writes"]): APIRequestGenerator<() => void> {
    const state = this.#state;
    const slots = yield* state.contextualTypesOf(found.map(({ literal }) => literal));
    const asks = found.flatMap(({ name }, at) => {
      const type = slots[at];
      return type === undefined ? [] : [{ type, name, at }];
    });
    const members = yield* state.slotMembersOf(asks);
    const shorthands = found.filter(({ shorthand }) => shorthand);
    const plain = found.filter(({ shorthand }) => !shorthand);
    const shorthandValues = yield* state.declarationsOf(
      yield* shorthandValuesOf(
        state.world,
        shorthands.map(({ value }) => value),
      ),
    );
    const plainValues = yield* state.declarationsOf(
      yield* symbolsAtOf(
        state.world,
        plain.map(({ value }) => value),
      ),
    );
    const keysOf = new Map([
      ...shorthands.map((write, at) => [write, shorthandValues[at]] as const),
      ...plain.map((write, at) => [write, plainValues[at]] as const),
    ]);
    const values = found.map((write) => keysOf.get(write) ?? []);
    return (): void => {
      for (const [y, { at }] of asks.entries()) {
        for (const value of values[at] ?? []) {
          addAll(this.#holds, value, members[y] ?? []);
        }
      }
    };
  }

  // Each node's declarations, an import followed; empty where the node is absent.
  *#keysAtOf(nodes: readonly (Node | null)[]): APIRequestGenerator<readonly (readonly DeclKey[])[]> {
    const state = this.#state;
    const present = nodes.flatMap((node) => (node === null ? [] : [node]));
    const resolved = yield* state.declarationsOf(yield* symbolsAtOf(state.world, present));
    let next = 0;
    return nodes.map((node) => (node === null ? [] : (resolved[next++] ?? [])));
  }

  *#overloadsOf(implementations: readonly Signature[], file: string): APIRequestGenerator<void> {
    const pairs = implementations.flatMap(overloadPairs);
    if (pairs.length === 0) {
      return;
    }
    const types = yield* typesAtOf(
      this.#state.world,
      pairs.flatMap(({ overload, implementation }) => [implementation, overload]),
    );
    const flowPairs = pairs.flatMap(({ implementation }, at): FlowPair[] => {
      const slot = types[2 * at];
      const value = types[2 * at + 1];
      return slot === undefined || value === undefined ? [] : [{ slot, value, site: implementation.pos }];
    });
    yield* this.#flows.linkFileOf(flowPairs, file);
  }

  /** Each derived binding whose value some initializer or call takes from its member reads that member. */
  settle(): void {
    for (const { key, members, initializer, callee, index } of this.#bindings) {
      const values = [...initializer, ...(callee === null ? [] : (this.#supplied.get(`${callee}#${String(index)}`) ?? []))];
      for (const member of members.filter((candidate) => values.some((value) => this.#holds.get(value)?.has(candidate) === true))) {
        this.#state.derivations.push([key, member]);
      }
    }
  }
}
