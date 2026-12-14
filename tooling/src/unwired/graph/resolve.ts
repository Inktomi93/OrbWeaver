// The one resolver of the unwired scans: a name or a key to the members it means, a symbol to its declarations, and the
// walks that find a home for a member the checker built without one. Every scan that asks which member a name or key
// names, or turns a checker answer into "what does this name mean", asks here ({@link Resolver.keys} from a node,
// {@link Resolver.named} from a holder type), so an alias chain, a renamed re-export, a merged declaration or an
// instantiated symbol is followed to its end in one place and no scan matches a member by its name text.
//
// - A key is placed by steps, each run only on what the steps before it left: the checker's symbol when it has
//   declarations; find-references for a string key the checker gives no symbol (it does not follow a string-literal key,
//   TypeScript issues 45549 and 11997); the origin walk below for a declaration-less member (a non-homomorphic mapped
//   property has none, issue 25607); a key slot declared `keyof X`; a generic call's target signature, where the slot's
//   `keyof T` names the parameter whose argument gives `T`; a TanStack form's data type, walked one dotted-path segment
//   at a time. A key none of them places is unresolved, with its reason.
// - An object literal no slot types takes its slots from where its value goes: an unannotated variable it initializes
//   (through `as const`, `satisfies` and parentheses) is typed at each use by the slot that use is handed to, so
//   `const input = { k: 1 } as const; send(input)` looks `k` up on `send`'s parameter.
//
// - A declaration is keyed by its file, span and kind (`DeclKey`, ./decl-key.ts): the public node type carries no index, so a handle is
//   resolved to its node and keyed the same way a walked declaration is.
// - Symbol ids are near 2^48, so an alias walk keys its visited set by the exact id per position, never by arithmetic.
// - A mapped member's declaration is the `[K in …]` node that minted it, never the member's home, so the origin walk
//   passes over it; a branch whose member a library declares ends there, and the other branches walk on. A name whose
//   other branches run out of types after one stopped at a library is the library's.
// - A read the type walk loses is answered from what the receiver's declaration spells: its annotation (through
//   `typeof X` to X's own), what its initializer spells (an `as`, an awaited call's return), a call's argument for a
//   type parameter the return keys by, the holder's type argument for a generic container's parameter, the member a
//   destructured name stands for, and a spread source's member. `T["k"]` keys land on T's member k, `z.infer<typeof S>`
//   keys on the tuple `S = z.enum(T)` is built from. A member only a library declares is the library's.
// - A `typeof X` key is X's own literal; an interface's key set is its heritage clause's; a generic holder spelled as a
//   union with null binds through its reference arm; a member none of ours declares has the value its holder's
//   spelling gives it (`names.held` over `Readonly<Record<…, Names>>` keys by Names).
// - A Drizzle row member is placed on its column through the table the checker ties its row type to (../drizzle-rows.ts).
import type {
  CallExpression,
  Expression,
  ExpressionWithTypeArguments,
  Identifier,
  IndexedAccessTypeNode,
  JsxAttribute,
  LiteralTypeNode,
  MappedTypeNode,
  MemberName,
  NewExpression,
  Node,
  NoSubstitutionTemplateLiteral,
  ObjectLiteralExpression,
  StringLiteral,
  TemplateExpression,
  TypeNode,
  TypeReferenceNode,
} from "@typescript/native/ast";
import {
  isArrayLiteralExpression,
  isArrayTypeNode,
  isArrowFunction,
  isAsExpression,
  isAwaitExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionTypeNode,
  isIdentifier,
  isIndexedAccessTypeNode,
  isInterfaceDeclaration,
  isIntersectionTypeNode,
  isJsxAttribute,
  isJsxAttributes,
  isJsxExpression,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isLiteralTypeNode,
  isMappedTypeNode,
  isMethodDeclaration,
  isMethodSignatureDeclaration,
  isNewExpression,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isParenthesizedTypeNode,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isPropertySignatureDeclaration,
  isQualifiedName,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isStringLiteral,
  isTemplateExpression,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isTypeOperatorNode,
  isTypeQueryNode,
  isTypeReferenceNode,
  isUnionTypeNode,
  isVariableDeclaration,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Checker, Symbol as NativeSymbol, NodeHandle, Signature, Type } from "@typescript/native/sync";
import { all, ObjectFlags, SymbolFlags, TypeFlags } from "@typescript/native/sync";
import type { Site } from "../classify.ts";
import type { RowTable } from "../drizzle-rows.ts";
import { rowTables, rowTablesOf } from "../drizzle-rows.ts";
import type { NativeWorld, PropertyName } from "../native.ts";
import {
  aliasTarget,
  childrenOf,
  constituents,
  hasFlag,
  isNamedMember,
  isPlatform,
  isPropertyName,
  propertiesNamed,
  propertyNamed,
  resolvedSymbol,
  slotProperties,
  walkNodes,
  walkTree,
} from "../native.ts";
import type { DeclKey } from "./decl-key.ts";
import type { LibraryNames } from "./library-names.ts";
import {
  ARRAY_TYPES,
  FORM_CORE,
  FORM_FIELDS,
  FORM_NAME,
  FORM_WRITES,
  KEY_ARGUMENT,
  KEY_TRANSPARENT,
  libraryNames,
  PLATFORM,
  RECORD,
  ZOD_ENUM,
  ZOD_ENUM_DOORS,
  ZOD_INFERS,
  ZOD_PACKAGE,
} from "./library-names.ts";
import type { SyntaxRole } from "./roles.ts";

/** A walk's answer: the declarations it found, the level that found them, and how it ended. */
export interface OriginWalk {
  readonly decls: readonly DeclKey[];
  readonly depth: number;
  /** At a kept home, at a library's own declaration (the read is the library's), or out of types. */
  readonly end: "home" | "library" | "exhausted";
  /** At a library end: the library's own declarations of the name, where each branch stopped. */
  readonly stops: readonly NodeHandle[];
}

/** A walk that found no home and met no library declaration. */
export const EXHAUSTED: OriginWalk = { decls: [], depth: -1, end: "exhausted", stops: [] };

// What an alias declared in the tree spells as keys: a key set is a type, so the checker hands a walk the literals
// `keyof typeof X` or `(typeof T)[number]` evaluate to and never says which value spelled them; the alias's own syntax
// still does. `queried` are the types a `typeof X` or `keyof X` names (their properties are the keys' homes); each tuple
// is a `(typeof T)[number]` with the literals it yields and T's declarations, the home of every one of those keys.
interface Spelled {
  readonly queried: readonly Type[];
  readonly tuples: readonly SpelledTuple[];
}

interface SpelledTuple {
  readonly keys: ReadonlySet<string>;
  readonly homes: readonly DeclKey[];
}

// A type node a declaration spells its value with, read in a key position.
interface SpellingRoot {
  readonly owner: DeclKey;
  readonly node: TypeNode;
}

// One piece of type syntax to read for keys, the declaration it belongs to, and whether it sits in a key position.
interface SpellingItem {
  readonly owner: DeclKey;
  readonly type: Node;
  readonly key: boolean;
}

const NOTHING: Spelled = { queried: [], tuples: [] };

// What a value is spelled with: the type syntax to read, and the key sets a call's arguments answered directly.
interface ValueSpelling {
  readonly roots: readonly SpellingRoot[];
  readonly tuples: readonly SpelledTuple[];
}

const NO_VALUE_SPELLING: ValueSpelling = { roots: [], tuples: [] };

// `all` takes its requests as arguments; a walk over many names and types can ask more than a call's argument limit.
const CHUNK = 8192;

/** Every request generator's answer, in order, chunked under the batch's argument limit. */
export function* allOf<T>(gens: readonly APIRequestGenerator<T>[]): APIRequestGenerator<T[]> {
  const out: T[] = [];
  for (let at = 0; at < gens.length; at += CHUNK) {
    out.push(...(yield* all(...gens.slice(at, at + CHUNK))));
  }
  return out;
}

const NO_REQUESTS: readonly never[] = [];

/** A request generator that asks nothing and returns `value`, for a slot of a batch that needs no answer. */
export function* answer<T>(value: T): APIRequestGenerator<T> {
  yield* NO_REQUESTS;
  return value;
}

// The NativeWorld batch helpers as request generators, so a walker asks them inside a batch of its callers. One list
// is one array-form request; a list a caller builds per file or per site stays far under the wire's page.

/** `NativeWorld.typesAt` inside a request generator. */
export function* typesAtOf(world: NativeWorld, nodes: readonly Node[]): APIRequestGenerator<Type[]> {
  return nodes.length === 0 ? [] : yield* world.checker.getTypeAtLocation.gen(nodes);
}

/** `NativeWorld.typedAt` inside a request generator: each item with the type at the node it names. */
export function* typedAtOf<T>(
  world: NativeWorld,
  items: readonly T[],
  nodeOf: (item: T) => Node,
): APIRequestGenerator<{ readonly item: T; readonly type: Type }[]> {
  const types = yield* typesAtOf(world, items.map(nodeOf));
  return items.flatMap((item, at) => {
    const type = types[at];
    return type === undefined ? [] : [{ item, type }];
  });
}

/** `NativeWorld.symbolsAt` inside a request generator: each node's symbol, an import alias followed. */
export function* symbolsAtOf(world: NativeWorld, nodes: readonly Node[]): APIRequestGenerator<(NativeSymbol | undefined)[]> {
  const found = nodes.length === 0 ? [] : yield* world.checker.getSymbolAtLocation.gen(nodes);
  return yield* allOf(found.map((symbol) => aliasTarget(world.checker, symbol)));
}

/** `NativeWorld.contextualTypes` inside a request generator. */
export function* contextualTypesOf(world: NativeWorld, nodes: readonly Expression[]): APIRequestGenerator<(Type | undefined)[]> {
  return yield* allOf(nodes.map((node) => world.checker.getContextualType.gen(node)));
}

/** `NativeWorld.shorthandValues` inside a request generator. */
export function* shorthandValuesOf(world: NativeWorld, nodes: readonly Node[]): APIRequestGenerator<(NativeSymbol | undefined)[]> {
  const { checker } = world;
  return yield* allOf(
    nodes.map(function* (node): APIRequestGenerator<NativeSymbol | undefined> {
      return yield* aliasTarget(checker, yield* checker.getShorthandAssignmentValueSymbol.gen(node));
    }),
  );
}

/** Whether any of the declarations was loaded from the package `name`: one entry of `NativeWorld.fromPackage`. */
export function* fromPackageOf(world: NativeWorld, handles: readonly NodeHandle[], name: string): APIRequestGenerator<boolean> {
  return (yield* allOf(handles.map((handle) => world.packageOf(handle)))).includes(name);
}

/** A type node with its parentheses removed. */
export const unparenType = (node: TypeNode): TypeNode => {
  let at = node;
  while (isParenthesizedTypeNode(at)) {
    at = at.type;
  }
  return at;
};

// The `typeof T` an index chain such as `(typeof T)[number]["key"]` is rooted at.
function chainRoot(node: TypeNode): Node | undefined {
  let at = node;
  while (isIndexedAccessTypeNode(at)) {
    at = unparenType(at.objectType);
  }
  return isTypeQueryNode(at) ? at : undefined;
}

/** An expression with its parentheses and non-null assertions removed. */
export function unwrapExpression(node: Expression): Expression;
export function unwrapExpression(node: Node): Node;
export function unwrapExpression(node: Node | undefined): Node | undefined;
export function unwrapExpression(node: Node | undefined): Node | undefined {
  let at = node;
  while (at !== undefined && (isParenthesizedExpression(at) || isNonNullExpression(at))) {
    at = at.expression;
  }
  return at;
}

// A declaration's own type annotation: a variable's, a member's, a parameter's, an alias's, a function's return.
function annotationOf(node: Node): TypeNode | undefined {
  if (
    isTypeAliasDeclaration(node) ||
    isVariableDeclaration(node) ||
    isPropertyDeclaration(node) ||
    isPropertySignatureDeclaration(node) ||
    isParameterDeclaration(node) ||
    isFunctionDeclaration(node) ||
    isMethodDeclaration(node) ||
    isMethodSignatureDeclaration(node) ||
    isArrowFunction(node) ||
    isFunctionExpression(node) ||
    isFunctionTypeNode(node)
  ) {
    return node.type;
  }
  return undefined;
}

/** An expression through its parentheses, non-null assertions, `as` and `satisfies`: the value the wrappers hold. */
export function unwrap(node: Expression): Expression;
export function unwrap(node: Node): Node;
export function unwrap(node: Node | undefined): Node | undefined;
export function unwrap(node: Node | undefined): Node | undefined {
  let at = node;
  while (at !== undefined && (isParenthesizedExpression(at) || isAsExpression(at) || isSatisfiesExpression(at) || isNonNullExpression(at))) {
    at = at.expression;
  }
  return at;
}

// A declaration's initializer through its parentheses and assertions: `z.enum(T) satisfies …` is the call.
function unassertedInitializer(node: Node): Expression | undefined {
  const initializer = initializerOf(node);
  return initializer === undefined ? undefined : unwrap(initializer);
}

// A declaration's initializer: a variable's, a class field's, a parameter's or a binding's default.
function initializerOf(node: Node): Expression | undefined {
  return isVariableDeclaration(node) || isPropertyDeclaration(node) || isParameterDeclaration(node) || isBindingElement(node) ? node.initializer : undefined;
}

// Each name still walking, with the ids of the types on the current level it rides.
type LiveNames = ReadonlyMap<string, ReadonlySet<number>>;

interface LevelHomes {
  readonly carries: Set<string>[];
  readonly found: Map<string, Set<DeclKey>>;
  readonly ended: Map<string, Set<number>>;
  /** The library declarations that ended a name's branches on this level. */
  readonly stops: Map<string, Set<NodeHandle>>;
  spelled: readonly Spelled[];
}

/** Add each value to the set a map keeps under `key`. */
export function addAll<K, T>(into: Map<K, Set<T>>, key: K, values: Iterable<T>): void {
  const set = into.get(key) ?? new Set<T>();
  for (const value of values) {
    set.add(value);
  }
  into.set(key, set);
}

// What one walk has settled so far, and the library declarations each name's branches stopped at.
interface WalkSoFar {
  readonly out: Map<string, OriginWalk>;
  readonly stopped: ReadonlyMap<string, ReadonlySet<NodeHandle>>;
}

// Settle each live name the level answered, and keep the rest walking. A type that names the property with a real
// declaration is that branch's origin; one outside the tree (a library's own member, such as a query builder's `where`)
// ends the branch, and the other branches walk on.
// A name with no branch left: the library's when a branch stopped at one, on this level or an earlier one (another name
// riding the same walk can keep it going after this name's branches ran out), else exhausted.
function spentWalk(depth: number, stoppedHere: boolean, stops: ReadonlySet<NodeHandle> | undefined): OriginWalk {
  const library = stoppedHere || (stops?.size ?? 0) > 0;
  return { decls: [], depth, end: library ? "library" : "exhausted", stops: library ? [...(stops ?? [])] : [] };
}

function settleNames(live: LiveNames, homes: LevelHomes, depth: number, walk: WalkSoFar): LiveNames {
  const { out, stopped } = walk;
  const next = new Map<string, ReadonlySet<number>>();
  for (const [name, on] of live) {
    const found = homes.found.get(name);
    if (found !== undefined && found.size > 0) {
      out.set(name, { decls: [...found], depth, end: "home", stops: [] });
      continue;
    }
    const stop = homes.ended.get(name);
    const kept = [...on].filter((id) => stop?.has(id) !== true);
    if (kept.length === 0) {
      out.set(name, spentWalk(depth, (stop?.size ?? 0) > 0, stopped.get(name)));
    } else {
      next.set(name, new Set(kept));
    }
  }
  return next;
}

// The tuple a `z.enum(T)` initializer hands zod: `schema = z.enum(T)`, through any assertion.
function enumArgumentOf(declaration: Node, names: LibraryNames): readonly Node[] {
  const call = unassertedInitializer(declaration);
  if (call === undefined || !isCallExpression(call)) {
    return [];
  }
  const callee = unwrapExpression(call.expression);
  const [tuple] = call.arguments;
  return isPropertyAccessExpression(callee) && callee.name.text === ZOD_ENUM && names.declaredBy(callee.name, ZOD_PACKAGE) && tuple !== undefined
    ? [tuple]
    : [];
}

// The type names a type node spells in a key position.
function keyRefNames(node: TypeNode, names: LibraryNames): ReadonlySet<string> {
  const sink: SpellingSink = { owner: null, inline: new Map(), queries: [], tuples: [], refs: [], evaluated: [], names };
  spellKeys(node, true, sink);
  return new Set(sink.refs.flatMap((ref) => (isIdentifier(ref) ? [ref.text] : [])));
}

// The positions of a function's parameters whose annotation spells, in a key position, a type parameter of the
// function that its return spells keys with.
function boundParameters(fn: Node, returned: ReadonlySet<string>, names: LibraryNames): readonly number[] {
  const own = new Set(typeParametersOf(fn).filter((name) => returned.has(name)));
  const parameters = isFunctionDeclaration(fn) || isArrowFunction(fn) || isFunctionExpression(fn) || isMethodDeclaration(fn) ? fn.parameters : [];
  return parameters.flatMap((parameter, at) => {
    const refs = parameter.type === undefined ? new Set<string>() : keyRefNames(parameter.type, names);
    return [...own].some((name) => refs.has(name)) ? [at] : [];
  });
}

function typeParametersOf(node: Node): readonly string[] {
  const list =
    isFunctionDeclaration(node) ||
    isArrowFunction(node) ||
    isFunctionExpression(node) ||
    isMethodDeclaration(node) ||
    isInterfaceDeclaration(node) ||
    isTypeAliasDeclaration(node)
      ? node.typeParameters
      : undefined;
  return (list ?? []).map((parameter) => parameter.name.text);
}

// The type parameters of the interface, or the type alias's type literal, a member is declared in.
function containerTypeParameters(member: Node): readonly string[] {
  // a module symbol's declaration is its source file, which has no parent
  if (isSourceFile(member)) {
    return [];
  }
  const { parent } = member;
  if (isInterfaceDeclaration(parent)) {
    return typeParametersOf(parent);
  }
  // a type alias's literal can sit inside an intersection or a union (`type T<K> = { … } & ( … )`)
  let at: Node = parent;
  while (isTypeLiteralNode(at) || isIntersectionTypeNode(at) || isUnionTypeNode(at) || isParenthesizedTypeNode(at)) {
    at = at.parent;
  }
  return isTypeAliasDeclaration(at) ? typeParametersOf(at) : [];
}

/** A literal key's text: an identifier, a string or numeric literal, or a computed key holding a string. */
export function keyText(name: Node | undefined): string | undefined {
  if (name === undefined) {
    return undefined;
  }
  if (isIdentifier(name) || isPrivateIdentifier(name) || isStringLiteral(name) || isNumericLiteral(name) || isNoSubstitutionTemplateLiteral(name)) {
    return name.text;
  }
  if (name.kind === SyntaxKind.TrueKeyword) {
    return "true";
  }
  return isComputedPropertyName(name) && (isStringLiteral(name.expression) || isNoSubstitutionTemplateLiteral(name.expression))
    ? name.expression.text
    : undefined;
}

// The name a receiver is read through: `a.b`'s `b`, or a bare identifier.
function receiverName(at: Node | undefined): Node | undefined {
  if (at !== undefined && isPropertyAccessExpression(at)) {
    return at.name;
  }
  return at !== undefined && isIdentifier(at) ? at : undefined;
}

// One step toward what a symbol means: an alias's target (aliasTarget), or, for a symbol the checker built without
// declarations (an instantiated member), the target it was instantiated from; undefined where the symbol is its own
// end or an import nothing resolves.
function* meaningStep(checker: Checker, symbol: NativeSymbol): APIRequestGenerator<NativeSymbol | undefined> {
  if (hasFlag(symbol.flags, SymbolFlags.Alias)) {
    return yield* aliasTarget(checker, symbol);
  }
  return symbol.declarations.length === 0 ? yield* checker.getTargetSymbol.gen(symbol) : undefined;
}

/** What a symbol means at the end of its alias and instantiation chain, the one walk {@link Resolver.declarations} takes too;
 *  undefined for an import nothing resolves. */
export function* meaningOf(checker: Checker, symbol: NativeSymbol | undefined): APIRequestGenerator<NativeSymbol | undefined> {
  const seen = new Set<number>();
  let at = symbol;
  while (at !== undefined && !seen.has(at.id)) {
    seen.add(at.id);
    const next = yield* meaningStep(checker, at);
    if (next === undefined) {
      return hasFlag(at.flags, SymbolFlags.Alias) ? undefined : at;
    }
    at = next;
  }
  return at;
}

/** The declarations, origin walks and key spellings of one program. Answers depend only on the snapshot, so every
 *  cache lives for the build. */
export class Resolver {
  readonly #world: NativeWorld;
  readonly #handleKeys = new WeakMap<NodeHandle, DeclKey | null>();
  // Each symbol's declarations, by the API's symbol object, as long as the world's answers live.
  readonly #declared: Map<NativeSymbol, readonly DeclKey[]>;
  readonly #related = new Map<string, readonly Type[]>();
  readonly #spelledByAlias = new Map<string, Spelled>();
  readonly #spelledByType = new Map<number, Spelled>();
  // Read before any walk, so the origin walk's generators read a settled table; NativeWorld.batch refuses a batch run
  // from inside a generator. The library names settle in the constructor for the same reason.
  readonly #rows: ReadonlyMap<RowTable, ReadonlyMap<string, readonly DeclKey[]>>;
  // False under `--ablate=spelling`: no alias's syntax is read for the keys it spells.
  readonly #spelling: boolean;

  constructor(world: NativeWorld, { spelling }: { readonly spelling: boolean } = { spelling: true }) {
    this.#world = world;
    this.#declared = world.answerTable();
    this.#spelling = spelling;
    this.#rows = this.#rowTables();
    libraryNames(world);
  }

  /** A walked declaration's key. */
  keyOf(node: Node): DeclKey {
    return `${this.#world.fileOfSource(node.getSourceFile())}#${node.pos}-${node.end}.${node.kind}`;
  }

  /** Whether a declaration sits in the tree's own sources. */
  ours(handle: NodeHandle): boolean {
    return this.#world.fileOf(handle) !== null;
  }

  /** The key of each handle in the tree's own sources, in order; a library's handle has none. */
  handleKeys(handles: readonly NodeHandle[]): DeclKey[] {
    const [keys = []] = this.#world.batch([this.handleKeysOf(handles)]);
    return keys;
  }

  /** {@link Resolver.handleKeys} inside a request generator. */
  *handleKeysOf(handles: readonly NodeHandle[]): APIRequestGenerator<DeclKey[]> {
    const missing = [...new Set(handles.filter((handle) => this.ours(handle) && !this.#handleKeys.has(handle)))];
    const nodes = yield* allOf(missing.map((handle) => handle.resolve.gen()));
    for (const [at, handle] of missing.entries()) {
      const node = nodes[at];
      this.#handleKeys.set(handle, node === undefined ? null : this.keyOf(node));
    }
    return handles.flatMap((handle) => {
      const key = this.#handleKeys.get(handle);
      return key === undefined || key === null ? [] : [key];
    });
  }

  /** A handle's key inside a request generator. */
  *handleKey(handle: NodeHandle): APIRequestGenerator<DeclKey | null> {
    if (!this.ours(handle)) {
      return null;
    }
    const known = this.#handleKeys.get(handle);
    if (known !== undefined) {
      return known;
    }
    const node = yield* handle.resolve.gen();
    const key = node === undefined ? null : this.keyOf(node);
    this.#handleKeys.set(handle, key);
    return key;
  }

  /**
   * Every declaration each symbol means: its own, its alias targets (getAliasedSymbol follows the whole chain, so a
   * barrel of renames lands on the original), and, for a symbol the checker built without declarations (an
   * instantiated member), the target it was instantiated from.
   */
  declarations(symbols: readonly (NativeSymbol | undefined)[]): DeclKey[][] {
    const [keys = []] = this.#world.batch([this.declarationsOf(symbols)]);
    return keys;
  }

  /** {@link Resolver.declarations} inside a request generator. */
  *declarationsOf(symbols: readonly (NativeSymbol | undefined)[]): APIRequestGenerator<DeclKey[][]> {
    const missing = [...new Set(symbols.filter((symbol) => symbol !== undefined && !this.#declared.has(symbol)))];
    const found = missing.length === 0 ? [] : yield* this.#declarationsWalkOf(missing);
    for (const [at, symbol] of missing.entries()) {
      this.#declared.set(symbol as NativeSymbol, found[at] ?? []);
    }
    return symbols.map((symbol) => (symbol === undefined ? [] : [...(this.#declared.get(symbol) ?? [])]));
  }

  *#declarationsWalkOf(symbols: readonly (NativeSymbol | undefined)[]): APIRequestGenerator<DeclKey[][]> {
    const handles = symbols.map((): NodeHandle[] => []);
    let pending = symbols.flatMap((symbol, at) => (symbol === undefined ? [] : [{ at, symbol, seen: new Set<number>() }]));
    const { checker } = this.#world;
    while (pending.length > 0) {
      pending = pending.filter(({ symbol, seen }) => {
        if (seen.has(symbol.id)) {
          return false;
        }
        seen.add(symbol.id);
        return true;
      });
      for (const { at, symbol } of pending) {
        handles[at]?.push(...symbol.declarations.filter((handle) => this.ours(handle)));
      }
      const steps = yield* allOf(pending.map(({ symbol }) => meaningStep(checker, symbol)));
      pending = pending.flatMap(({ at, symbol, seen }, step) => {
        const next = steps[step];
        return next === undefined || next.id === symbol.id ? [] : [{ at, symbol: next, seen }];
      });
    }
    yield* allOf([...new Set(handles.flat())].map((handle) => this.handleKey(handle)));
    return handles.map((list) => [...new Set(list.flatMap((handle) => this.#cachedKey(handle)))]);
  }

  #cachedKey(handle: NodeHandle): readonly DeclKey[] {
    const key = this.#handleKeys.get(handle);
    return key === undefined || key === null ? [] : [key];
  }

  /** The column declarations by name of each Drizzle table the checker ties `type` to as its row; none for any other
   *  type. */
  *rowHomesOf(type: Type): APIRequestGenerator<readonly ReadonlyMap<string, readonly DeclKey[]>[]> {
    if (this.#rows.size === 0) {
      return [];
    }
    const tables = yield* rowTablesOf(this.#world, type);
    return tables.flatMap((table) => {
      const homes = this.#rows.get(table);
      return homes === undefined ? [] : [homes];
    });
  }

  #rowTables(): ReadonlyMap<RowTable, ReadonlyMap<string, readonly DeclKey[]>> {
    const tables = rowTables(this.#world);
    this.handleKeys(tables.flatMap(({ columns }) => [...columns.values()].flat().flatMap((symbol) => symbol.declarations)));
    return new Map(
      tables.map((table) => [
        table,
        new Map(
          [...table.columns].map(([name, symbols]) => [name, symbols.flatMap((symbol) => symbol.declarations.flatMap((handle) => this.#cachedKey(handle)))]),
        ),
      ]),
    );
  }

  /**
   * The types a type was built from, asked only where its kind has that relation: an alias's arguments, a reference's
   * target and arguments, a union or intersection's members, a mapped type's template and key constraint, an indexed
   * access's object, a conditional's branches, a `keyof T`'s T, a class or interface's bases, and its apparent type. `args` asks only the
   * type arguments, for an object type that does not carry the name: it is not the origin, but what it was
   * instantiated with may be (a variants literal inside a tv() return type).
   */
  *relatedTypes(type: Type, mode: "full" | "args"): APIRequestGenerator<readonly Type[]> {
    const key = `${String(type.id)}${mode}`;
    const known = this.#related.get(key);
    if (known !== undefined) {
      return known;
    }
    const { checker } = this.#world;
    const out: Type[] = [...(yield* type.getAliasTypeArguments.gen())];
    if (type.isTypeReference()) {
      out.push(...(yield* checker.getTypeArguments.gen(type)));
    }
    if (mode === "full") {
      out.push(...(yield* this.#builtFrom(type)));
    }
    this.#related.set(key, out);
    return out;
  }

  // The relations of a type's own kind, each asked only where the kind has it.
  *#builtFrom(type: Type): APIRequestGenerator<readonly Type[]> {
    const out: Type[] = [];
    if (type.isUnionType() || type.isIntersectionType()) {
      out.push(...(yield* type.getTypes.gen()));
    }
    if (type.isMappedType()) {
      out.push(yield* type.getTemplateType.gen(), yield* type.getConstraintType.gen());
    }
    if (type.isIndexedAccessType()) {
      out.push(yield* type.getObjectType.gen());
    }
    if (type.isConditionalType()) {
      out.push(yield* type.getTrueType.gen(), yield* type.getFalseType.gen());
    }
    if (type.isIndexType()) {
      out.push(yield* type.getTarget.gen());
    }
    if (type.isTypeReference()) {
      out.push(yield* type.getTarget.gen());
    }
    if (type.isClassOrInterface()) {
      out.push(...((yield* type.getBaseTypes.gen()) ?? []));
    }
    out.push(yield* this.#world.checker.getApparentType.gen(type));
    return out;
  }

  /**
   * What the given declarations' type syntax spells as keys, read through every alias a key position names (imports
   * followed). Only a key position counts (a record's or a selection's key argument, a mapped type's constraint, a
   * `keyof`, and the root itself), so a literal that types a value (`kind: "a"`) never answers a read of `.a`.
   */
  *readSpelling(starts: readonly NodeHandle[], roots: readonly SpellingRoot[] = []): APIRequestGenerator<Spelled> {
    if (!this.#spelling) {
      return NOTHING;
    }
    const { checker } = this.#world;
    const inline = new Map<string, Set<DeclKey>>();
    const queries: Node[] = [];
    const tuples: TypeNode[] = [];
    const evaluated: TypeNode[] = [];
    const seen = new Set<DeclKey>();
    let todo = starts;
    let pendingRoots = roots;
    while (todo.length > 0 || pendingRoots.length > 0) {
      const refs: Node[] = [];
      const items: SpellingItem[] = [
        ...pendingRoots.map((root) => ({ owner: root.owner, type: root.node, key: true })),
        ...(yield* this.#spellingItems(todo, seen)),
      ];
      pendingRoots = [];
      for (const item of items) {
        spellKeys(item.type, item.key, { owner: item.owner, inline, queries, tuples, refs, evaluated, names: libraryNames(this.#world) });
      }
      todo = refs.length > 0 ? yield* this.#aliasDeclarations(refs) : [];
    }
    const queried = queries.length > 0 ? yield* checker.getTypeAtLocation.gen(queries) : [];
    const found = [
      ...(yield* this.#tupleKeys(tuples)),
      ...(yield* this.#evaluatedKeys(evaluated)),
      ...[...inline].map(([key, owners]) => ({ keys: new Set([key]), homes: [...owners] })),
    ];
    return queried.length > 0 || found.length > 0 ? { queried, tuples: found } : NOTHING;
  }

  // Each declaration not yet read, as the type syntax it spells: a mapped type node is its own spelling; an alias or an
  // annotated declaration spells its type, the key set itself.
  *#spellingItems(todo: readonly NodeHandle[], seen: Set<DeclKey>): APIRequestGenerator<readonly SpellingItem[]> {
    const items: SpellingItem[] = [];
    for (const handle of todo) {
      const owner = yield* this.handleKey(handle);
      if (owner === null || seen.has(owner)) {
        continue;
      }
      seen.add(owner);
      const declaration = yield* handle.resolve.gen();
      if (declaration !== undefined && isMappedTypeNode(declaration)) {
        items.push({ owner, type: declaration, key: false });
        continue;
      }
      if (declaration !== undefined && isInterfaceDeclaration(declaration)) {
        items.push(...(declaration.heritageClauses ?? []).flatMap((clause) => clause.types.map((type) => ({ owner, type, key: true }))));
        continue;
      }
      const annotation = declaration === undefined ? undefined : annotationOf(declaration);
      if (annotation !== undefined) {
        items.push({ owner, type: annotation, key: true });
      }
    }
    return items;
  }

  // The type alias and interface declarations of ours that the references name, imports followed.
  *#aliasDeclarations(refs: readonly Node[]): APIRequestGenerator<readonly NodeHandle[]> {
    const { checker } = this.#world;
    const symbols = yield* checker.getSymbolAtLocation.gen(refs);
    const targets = yield* allOf(symbols.map((symbol) => aliasTarget(checker, symbol)));
    return targets.flatMap((symbol) =>
      (symbol?.declarations ?? []).filter(
        (handle) => (handle.kind === SyntaxKind.TypeAliasDeclaration || handle.kind === SyntaxKind.InterfaceDeclaration) && this.ours(handle),
      ),
    );
  }

  // Each tuple a key position yields from: its string keys and the declarations of the value it is read from.
  *#tupleKeys(tuples: readonly TypeNode[]): APIRequestGenerator<readonly SpelledTuple[]> {
    if (tuples.length === 0) {
      return [];
    }
    const { checker } = this.#world;
    const yields = yield* checker.getTypeAtLocation.gen(tuples);
    const names = tuples.map((tuple) => {
      const root = chainRoot(tuple);
      return root !== undefined && isTypeQueryNode(root) ? root.exprName : root;
    });
    const symbols = yield* checker.getSymbolAtLocation.gen(names.flatMap((name) => (name === undefined ? [] : [name])));
    const found: SpelledTuple[] = [];
    for (const [at, yielded] of yields.entries()) {
      const members = yield* constituents(yielded);
      const keys = new Set(members.flatMap((member) => (member.isStringLiteralType() ? [member.value] : [])));
      const homes = (yield* allOf((symbols[at]?.declarations ?? []).map((handle) => this.handleKey(handle)))).flatMap((home) => (home === null ? [] : [home]));
      if (keys.size > 0 && homes.length > 0) {
        found.push({ keys, homes });
      }
    }
    return found;
  }

  // Each key set a key-position node evaluates to, with the declarations that spell it: a member's for `T["k"]`, and for
  // `z.infer<typeof S>` the tuple `S = z.enum(T)` is built from.
  *#evaluatedKeys(nodes: readonly TypeNode[]): APIRequestGenerator<readonly SpelledTuple[]> {
    if (nodes.length === 0) {
      return [];
    }
    const types = yield* this.#world.checker.getTypeAtLocation.gen(nodes);
    const found: SpelledTuple[] = [];
    for (const [at, node] of nodes.entries()) {
      const type = types[at];
      const keys = type === undefined ? [] : ((yield* literalStrings(type)) ?? []);
      const homes = keys.length === 0 ? [] : yield* this.#evaluatedHomes(node);
      if (homes.length > 0) {
        found.push({ keys: new Set(keys), homes });
      }
    }
    return found;
  }

  *#evaluatedHomes(node: TypeNode): APIRequestGenerator<readonly DeclKey[]> {
    return isIndexedAccessTypeNode(node) ? yield* this.#indexedHomes(node) : yield* this.#zodHomes(node);
  }

  // `T["k"]`: the declarations of T's member k.
  *#indexedHomes(node: IndexedAccessTypeNode): APIRequestGenerator<readonly DeclKey[]> {
    const { checker } = this.#world;
    const index = unparenType(node.indexType);
    if (!(isLiteralTypeNode(index) && isStringLiteral(index.literal))) {
      return [];
    }
    const holder = yield* checker.getTypeAtLocation.gen(node.objectType);
    const members = yield* this.named(holder, index.literal.text);
    return yield* this.#keysOf(members.flatMap((member) => member.declarations));
  }

  // `z.infer<typeof S>` over `S = z.enum(T)`: T's declarations, or S's own for an inline array.
  *#zodHomes(node: TypeNode): APIRequestGenerator<readonly DeclKey[]> {
    const { checker } = this.#world;
    const [query] = isTypeReferenceNode(node) ? (node.typeArguments ?? []) : [];
    const schema = query !== undefined && isTypeQueryNode(query) ? yield* checker.getSymbolAtLocation.gen(query.exprName) : undefined;
    const homes: DeclKey[] = [];
    for (const { owner, declaration } of yield* this.#ownDeclarations(schema)) {
      for (const tuple of enumArgumentOf(declaration, libraryNames(this.#world))) {
        const named = isIdentifier(tuple) ? yield* checker.getSymbolAtLocation.gen(tuple) : undefined;
        homes.push(...(named === undefined ? [owner] : yield* this.#keysOf(named.declarations)));
      }
    }
    return homes;
  }

  *#keysOf(handles: readonly NodeHandle[]): APIRequestGenerator<readonly DeclKey[]> {
    return (yield* allOf(handles.map((handle) => this.handleKey(handle)))).flatMap((key) => (key === null ? [] : [key]));
  }

  // What one type spells, through its alias's declaration or an inline mapped type's own node.
  *#spelledOf(type: Type): APIRequestGenerator<Spelled> {
    const known = this.#spelledByType.get(type.id);
    if (known !== undefined) {
      return known;
    }
    const owners: NativeSymbol[] = [];
    const alias = yield* type.getAliasSymbol.gen();
    if (alias !== undefined) {
      owners.push(alias);
    }
    if (type.isMappedType()) {
      const own = yield* type.getSymbol.gen();
      if (own !== undefined) {
        owners.push(own);
      }
    }
    const starts = owners.flatMap((owner) => owner.declarations).filter((handle) => this.ours(handle));
    let found = NOTHING;
    if (starts.length > 0) {
      const key = starts
        .map((handle) => `${handle.path}#${String(handle.index)}`)
        .sort()
        .join(",");
      found = this.#spelledByAlias.get(key) ?? (yield* this.readSpelling(starts));
      this.#spelledByAlias.set(key, found);
    }
    this.#spelledByType.set(type.id, found);
    return found;
  }

  /**
   * The declarations property names have on the types `start` was built from, every name in one walk: a mapped type
   * (`Pick`, `Partial`, `Record<keyof T, V>`, a row inferred from a table) gives its members no declarations, so the
   * walk follows the relations back level by level until a level names the property with a kept declaration. A type's
   * relations do not depend on the name, so the names share each level's expansion; each name keeps its own end. Type
   * ids already seen stop cycles, so the depth is the data's. `startCounts` lets the start's own declarations answer.
   */
  *originsOf(start: Type, names: readonly string[], startCounts = false): APIRequestGenerator<OriginWalk[]> {
    const out = new Map<string, OriginWalk>();
    // a branch can stop at a library on any level, so a name's stops gather over the whole walk
    const stopped = new Map<string, Set<NodeHandle>>();
    const seen = new Set<number>([start.id]);
    let level: readonly Type[] = [start];
    let live: LiveNames = new Map(names.map((name) => [name, new Set<number>([start.id])]));
    for (let depth = 0; level.length > 0 && live.size > 0; depth++) {
      const homes = yield* this.#levelHomes(level, live, depth > 0 || startCounts);
      for (const [name, handles] of homes.stops) {
        addAll(stopped, name, handles);
      }
      live = settleNames(live, homes, depth, { out, stopped });
      if (live.size === 0) {
        break;
      }
      const grown = yield* this.#grow(level, live, homes.carries, depth);
      const children = new Map<number, number[]>();
      const nextLevel: Type[] = [];
      for (const [at, type] of level.entries()) {
        const kids = [...(grown[at] ?? []), ...(homes.spelled[at]?.queried ?? [])];
        for (const child of kids.filter((kid) => !seen.has(kid.id))) {
          seen.add(child.id);
          nextLevel.push(child);
        }
        children.set(
          type.id,
          kids.map((child) => child.id),
        );
      }
      // a name follows only the branches it is still live on
      live = new Map([...live].map(([name, on]) => [name, new Set([...on].flatMap((id) => children.get(id) ?? []))]));
      level = nextLevel;
    }
    // a name whose other branches ran out of types after one stopped at a library's declaration is the library's
    return names.map((name) => {
      const stops = stopped.get(name);
      return out.get(name) ?? (stops === undefined || stops.size === 0 ? EXHAUSTED : { decls: [], depth: -1, end: "library", stops: [...stops] });
    });
  }

  // What one level of the walk answers for each live name: the declarations a type on the level names it with, the
  // table a row on the level is, and the tuple an alias on the level spells it in; and where each name's branch ended.
  *#levelHomes(level: readonly Type[], live: LiveNames, ownCount: boolean): APIRequestGenerator<LevelHomes> {
    const { checker } = this.#world;
    const riders = ridersByType(live);
    const asks = level.flatMap((type, at) => (riders.get(type.id) ?? []).map((name) => ({ type, at, name })));
    const props = yield* allOf(asks.map((ask) => propertyNamed(checker, ask.type, ask.name)));
    const homes: LevelHomes = { carries: level.map(() => new Set<string>()), found: new Map(), ended: new Map(), stops: new Map(), spelled: [] };
    for (const [x, ask] of asks.entries()) {
      const declared = (props[x]?.declarations ?? []).filter((declaration) => declaration.kind !== SyntaxKind.MappedType);
      if (props[x] !== undefined) {
        homes.carries[ask.at]?.add(ask.name);
      }
      if (declared.length > 0) {
        addAll(homes.ended, ask.name, [ask.type.id]);
        addAll(
          homes.stops,
          ask.name,
          declared.filter((handle) => !this.ours(handle)),
        );
      }
      const keys = ownCount ? yield* allOf(declared.map((handle) => this.handleKey(handle))) : [];
      addAll(
        homes.found,
        ask.name,
        keys.flatMap((key) => (key === null ? [] : [key])),
      );
    }
    yield* this.#rowHomes(level, homes);
    homes.spelled = yield* allOf(level.map((type) => this.#spelledOf(type)));
    // a key that a tuple an alias on this level spells yields lands on the tuple: no declaration names one key alone
    for (const [name, on] of live) {
      for (const [at, type] of level.entries()) {
        const tuples = on.has(type.id) ? (homes.spelled[at]?.tuples ?? []) : [];
        addAll(
          homes.found,
          name,
          tuples.flatMap((tuple) => (tuple.keys.has(name) ? tuple.homes : [])),
        );
      }
    }
    return homes;
  }

  // A type carrying a name that the checker ties to a table as its row: the name is that table's column.
  *#rowHomes(level: readonly Type[], homes: LevelHomes): APIRequestGenerator<void> {
    const carriers = level.flatMap((type, at) => ((homes.carries[at]?.size ?? 0) > 0 ? [{ type, at }] : []));
    const tables = yield* allOf(carriers.map(({ type }) => this.rowHomesOf(type)));
    for (const [x, { at }] of carriers.entries()) {
      for (const table of tables[x] ?? []) {
        for (const name of homes.carries[at] ?? []) {
          addAll(homes.found, name, table.get(name) ?? []);
        }
      }
    }
  }

  // Expand each live type once: in full where a live name still rides it or it composes types, else its arguments.
  *#grow(level: readonly Type[], live: LiveNames, carries: readonly ReadonlySet<string>[], depth: number): APIRequestGenerator<readonly (readonly Type[])[]> {
    const riders = ridersByType(live);
    return yield* allOf(
      level.map((type, at) => {
        const riding = riders.get(type.id) ?? [];
        if (riding.length === 0) {
          return answer<readonly Type[]>([]);
        }
        const full = depth === 0 || riding.some((name) => carries[at]?.has(name) === true) || composes(type);
        return this.relatedTypes(type, full ? "full" : "args");
      }),
    );
  }

  /**
   * A read whose receiver's type has lost the key's home (a lib `Record` over a collapsed key union) is answered from
   * the receiver's own declaration, by what its syntax spells: its annotation; an `as` or `satisfies` its initializer
   * ends in; the return annotation of the function its initializer calls; or, taught by hand, zod's enum door, where
   * `schema.enum.k` on `schema = z.enum(T)` reads T's member. Each spelled home is the answer and each queried type is
   * walked as a start.
   */
  *annotationOrigin(receiver: Node, name: string): APIRequestGenerator<OriginWalk> {
    const unwrapped = unwrapExpression(receiver);
    const door =
      isPropertyAccessExpression(unwrapped) && ZOD_ENUM_DOORS.has(unwrapped.name.text) && libraryNames(this.#world).declaredBy(unwrapped.name, ZOD_PACKAGE)
        ? unwrapExpression(unwrapped.expression)
        : undefined;
    const nameNode = receiverName(door ?? unwrapped);
    if (nameNode === undefined) {
      // a receiver that is itself a value expression (`(await rows()).k`) is answered by what it spells
      const spelled = yield* this.#valueSpelling(this.keyOf(unwrapped), unwrapped, new Set());
      return yield* this.#spelledHome(spelled.roots, name, spelled.tuples);
    }
    const symbol = yield* resolvedSymbol(this.#world, nameNode);
    const declarations = yield* this.#bindingSources(yield* this.#ownDeclarations(symbol));
    if (door !== undefined) {
      return yield* this.#enumHomes(
        declarations.flatMap(({ declaration }) => enumArgumentOf(declaration, libraryNames(this.#world))),
        symbol,
        name,
      );
    }
    if (declarations.length === 0) {
      const undeclared = yield* this.#undeclaredHome(unwrapped, name, symbol?.declarations ?? []);
      if (undeclared.end !== "exhausted") {
        return undeclared;
      }
    }
    const spelled: ValueSpelling[] = [];
    for (const { owner, declaration } of declarations) {
      spelled.push(yield* this.#spellingRoot(owner, declaration, new Set()), yield* this.#holderBinding(declaration, unwrapped));
    }
    const home = yield* this.#spelledHome(
      spelled.flatMap(({ roots }) => roots),
      name,
      spelled.flatMap(({ tuples }) => tuples),
    );
    return home.end === "exhausted" ? yield* this.#spreadHome(declarations, name) : home;
  }

  // A receiver member no declaration of ours spells (`names.held` over a mapped holder) has the value its holder
  // spells; failing that, a member only a library declares spells its keys there, and the read is the library's.
  *#undeclaredHome(receiver: Node | undefined, name: string, declared: readonly NodeHandle[]): APIRequestGenerator<OriginWalk> {
    const held = receiver !== undefined && isPropertyAccessExpression(receiver) ? yield* this.#expressionSpelling(receiver, new Set()) : NO_VALUE_SPELLING;
    const home = held.roots.length === 0 ? EXHAUSTED : yield* this.#spelledHome(held.roots, name, held.tuples);
    if (home.end !== "exhausted" || declared.length === 0) {
      return home;
    }
    return { decls: [], depth: 0, end: "library", stops: declared };
  }

  // What an expression's value is spelled with: its declarations' spelling, or for a member none of ours declares the
  // value its holder's spelling gives that member.
  *#expressionSpelling(expression: Node | undefined, seen: Set<Node>): APIRequestGenerator<ValueSpelling> {
    const value = unwrapExpression(expression);
    if (value === undefined || seen.has(value)) {
      return NO_VALUE_SPELLING;
    }
    seen.add(value);
    const nameNode = receiverName(value);
    if (nameNode === undefined) {
      return yield* this.#valueSpelling(this.keyOf(value), value, new Set());
    }
    const symbol = yield* resolvedSymbol(this.#world, nameNode);
    const declarations = yield* this.#bindingSources(yield* this.#ownDeclarations(symbol));
    if (declarations.length > 0) {
      const roots: SpellingRoot[] = [];
      const tuples: SpelledTuple[] = [];
      for (const { owner, declaration } of declarations) {
        for (const spelled of [yield* this.#spellingRoot(owner, declaration, new Set()), yield* this.#holderBinding(declaration, value)]) {
          roots.push(...spelled.roots);
          tuples.push(...spelled.tuples);
        }
      }
      return { roots, tuples };
    }
    if (!isPropertyAccessExpression(value)) {
      return NO_VALUE_SPELLING;
    }
    const holder = yield* this.#expressionSpelling(value.expression, seen);
    const member = value.name.text;
    const names = libraryNames(this.#world);
    return { roots: holder.roots.flatMap(({ owner, node }) => memberValues(node, member, names).map((type) => ({ owner, node: type }))), tuples: [] };
  }

  // A symbol's declarations in the tree's own sources, each resolved with its key.
  *#ownDeclarations(symbol: NativeSymbol | undefined): APIRequestGenerator<readonly { readonly owner: DeclKey; readonly declaration: Node }[]> {
    const out: { readonly owner: DeclKey; readonly declaration: Node }[] = [];
    for (const handle of (symbol?.declarations ?? []).filter((declaration) => this.ours(declaration))) {
      const [declaration, owner] = yield* all(handle.resolve.gen(), this.handleKey(handle));
      if (declaration !== undefined && owner !== null) {
        out.push({ owner, declaration });
      }
    }
    return out;
  }

  // The type syntax a declaration spells its value with: its annotation, or what its initializer spells.
  *#spellingRoot(owner: DeclKey, declaration: Node, seen: Set<Node>): APIRequestGenerator<ValueSpelling> {
    const annotation = annotationOf(declaration);
    if (annotation === undefined) {
      return yield* this.#valueSpelling(owner, initializerOf(declaration), seen);
    }
    // `typeof X` spells what X's own declaration spells
    const queried = isTypeQueryNode(annotation) && !seen.has(annotation) ? yield* this.#world.checker.getSymbolAtLocation.gen(annotation.exprName) : undefined;
    seen.add(annotation);
    const roots: SpellingRoot[] = [{ owner, node: annotation }];
    const tuples: SpelledTuple[] = [];
    for (const target of yield* this.#ownDeclarations(queried)) {
      const spelled = yield* this.#spellingRoot(target.owner, target.declaration, seen);
      roots.push(...spelled.roots);
      tuples.push(...spelled.tuples);
    }
    return { roots, tuples };
  }

  // What an expression's value is spelled with: the `as` or `satisfies` it ends in, what an awaited value spells, or the
  // return annotation of our function it calls, with each key set that return takes from a type parameter answered by
  // the call's argument for it.
  *#valueSpelling(owner: DeclKey, expression: Node | undefined, seen: Set<Node>): APIRequestGenerator<ValueSpelling> {
    const value = unwrapExpression(expression);
    if (value === undefined || seen.has(value)) {
      return NO_VALUE_SPELLING;
    }
    seen.add(value);
    if (isAsExpression(value) || isSatisfiesExpression(value)) {
      return { roots: [{ owner, node: value.type }], tuples: [] };
    }
    if (isAwaitExpression(value)) {
      return yield* this.#valueSpelling(owner, value.expression, seen);
    }
    if (!isCallExpression(value)) {
      return NO_VALUE_SPELLING;
    }
    const target = (yield* this.#world.checker.getResolvedSignature.gen(value)).declaration;
    const fn = target !== undefined && this.ours(target) ? yield* target.resolve.gen() : undefined;
    const returned = fn === undefined ? undefined : annotationOf(fn);
    const fnOwner = target === undefined ? null : yield* this.handleKey(target);
    if (fn === undefined || returned === undefined || fnOwner === null) {
      return NO_VALUE_SPELLING;
    }
    const bound = yield* this.#argumentKeys(fn, returned, value, seen);
    return { roots: [{ owner: fnOwner, node: returned }, ...bound.roots], tuples: bound.tuples };
  }

  // A call's arguments for the type parameters its function's return spells keys with: an object literal argument's
  // properties are the homes of their keys; another argument spells what its own value spells.
  *#argumentKeys(fn: Node, returned: TypeNode, call: CallExpression, seen: Set<Node>): APIRequestGenerator<ValueSpelling> {
    const names = libraryNames(this.#world);
    const bound = boundParameters(fn, keyRefNames(returned, names), names);
    const roots: SpellingRoot[] = [];
    const tuples: SpelledTuple[] = [];
    for (const at of bound) {
      const spelled = yield* this.#argumentSpelling(unwrapExpression(call.arguments[at]), seen);
      roots.push(...spelled.roots);
      tuples.push(...spelled.tuples);
    }
    return { roots, tuples };
  }

  // One bound argument: an object literal's properties, or what a named value's declarations spell.
  *#argumentSpelling(argument: Node | undefined, seen: Set<Node>): APIRequestGenerator<ValueSpelling> {
    if (argument === undefined) {
      return NO_VALUE_SPELLING;
    }
    if (isObjectLiteralExpression(argument)) {
      return { roots: [], tuples: this.#literalKeys(argument) };
    }
    const symbol = isIdentifier(argument) ? yield* this.#world.checker.getSymbolAtLocation.gen(argument) : undefined;
    const roots: SpellingRoot[] = [];
    const tuples: SpelledTuple[] = [];
    for (const { owner, declaration } of yield* this.#ownDeclarations(symbol)) {
      const own = annotationOf(declaration);
      const initial = unassertedInitializer(declaration);
      const spelled = own === undefined ? yield* this.#valueSpelling(owner, initial, seen) : { roots: [{ owner, node: own }], tuples: [] };
      roots.push(...spelled.roots);
      tuples.push(...spelled.tuples, ...(initial !== undefined && isObjectLiteralExpression(initial) ? this.#literalKeys(initial) : []));
    }
    return { roots, tuples };
  }

  // Each named property of an object literal as the home of its own key.
  #literalKeys(literal: ObjectLiteralExpression): readonly SpelledTuple[] {
    return literal.properties.flatMap((property) => {
      const name = isPropertyAssignment(property) || isShorthandPropertyAssignment(property) ? keyText(property.name) : undefined;
      const home = name === undefined ? null : this.keyOf(property);
      return name === undefined || home === null ? [] : [{ keys: new Set([name]), homes: [home] }];
    });
  }

  // A member of a generic interface or type alias that spells keys with the container's type parameter: the holder it
  // is read from names that parameter's argument where it spells its own type, and the argument spells the keys.
  *#holderBinding(declaration: Node, receiver: Node | undefined): APIRequestGenerator<ValueSpelling> {
    const annotation = annotationOf(declaration);
    const parameters = containerTypeParameters(declaration);
    if (annotation === undefined || parameters.length === 0 || receiver === undefined || !isPropertyAccessExpression(receiver)) {
      return NO_VALUE_SPELLING;
    }
    const refs = keyRefNames(annotation, libraryNames(this.#world));
    const bound = parameters.flatMap((parameter, at) => (refs.has(parameter) ? [at] : []));
    if (bound.length === 0) {
      return NO_VALUE_SPELLING;
    }
    // the holder's own spelling names the arguments: its annotation, or the return its initializer's call spells
    const holderName = receiverName(unwrapExpression(receiver.expression));
    const holder = holderName === undefined ? undefined : yield* this.#world.checker.getSymbolAtLocation.gen(holderName);
    const roots: SpellingRoot[] = [];
    for (const { owner, declaration: held } of yield* this.#ownDeclarations(holder)) {
      for (const root of (yield* this.#spellingRoot(owner, held, new Set())).roots) {
        for (const reference of referenceArms(root.node)) {
          const args = reference.typeArguments ?? [];
          roots.push(...bound.flatMap((at) => (args[at] === undefined ? [] : [{ owner: root.owner, node: args[at] }])));
        }
      }
    }
    return { roots, tuples: [] };
  }

  // The declarations a destructured name stands for: the member of the value it is destructured from.
  *#bindingSources(
    declarations: readonly { readonly owner: DeclKey; readonly declaration: Node }[],
  ): APIRequestGenerator<readonly { readonly owner: DeclKey; readonly declaration: Node }[]> {
    const out: { readonly owner: DeclKey; readonly declaration: Node }[] = [];
    for (const entry of declarations) {
      const { declaration } = entry;
      const member = isBindingElement(declaration) ? keyText(declaration.propertyName ?? declaration.name) : undefined;
      if (member === undefined || !isBindingElement(declaration)) {
        out.push(entry);
        continue;
      }
      const { checker } = this.#world;
      const source = yield* checker.getTypeAtLocation.gen(declaration.parent);
      for (const symbol of yield* this.named(source, member)) {
        out.push(...(yield* this.#ownDeclarations(symbol)));
      }
    }
    return out;
  }

  // A name a declaration's object literal takes from a spread: the spread value's member is its home, or a library's.
  *#spreadHome(declarations: readonly { readonly declaration: Node }[], name: string): APIRequestGenerator<OriginWalk> {
    const { checker } = this.#world;
    for (const { declaration } of declarations) {
      const literal = unassertedInitializer(declaration);
      const spreads = literal !== undefined && isObjectLiteralExpression(literal) ? literal.properties.filter((property) => isSpreadAssignment(property)) : [];
      for (const spread of spreads) {
        const members = yield* this.named(yield* checker.getTypeAtLocation.gen(spread.expression), name);
        const declared = yield* this.#declaredWalk(members.flatMap((member) => member.declarations));
        // a spread value whose own member has no declaration is answered the way a read of it would be
        const walk = declared.end === "exhausted" ? yield* this.annotationOrigin(spread.expression, name) : declared;
        if (walk.end !== "exhausted") {
          return walk;
        }
      }
    }
    return EXHAUSTED;
  }

  // A member's own declarations as a walk's end: a home where the tree declares it, a library's stop where only a
  // library does.
  *#declaredWalk(handles: readonly NodeHandle[]): APIRequestGenerator<OriginWalk> {
    const homes = yield* this.#keysOf(handles);
    if (homes.length > 0) {
      return { decls: [...new Set(homes)], depth: 0, end: "home", stops: [] };
    }
    return handles.length > 0 ? { decls: [], depth: 0, end: "library", stops: handles } : EXHAUSTED;
  }

  // The home a name has in what the roots spell: a tuple that yields it, else the origin of a type they query.
  *#spelledHome(roots: readonly SpellingRoot[], name: string, bound: readonly SpelledTuple[] = []): APIRequestGenerator<OriginWalk> {
    if (roots.length === 0 && bound.length === 0) {
      return EXHAUSTED;
    }
    const spelled = yield* this.readSpelling([], roots);
    const homes = [...spelled.tuples, ...bound].filter((tuple) => tuple.keys.has(name)).flatMap((tuple) => tuple.homes);
    if (homes.length > 0) {
      return { decls: [...new Set(homes)], depth: 0, end: "home", stops: [] };
    }
    for (const queried of spelled.queried) {
      const [walk] = yield* this.originsOf(queried, [name], true);
      if (walk !== undefined && walk.decls.length > 0) {
        return { decls: walk.decls, depth: walk.depth + 1, end: "home", stops: [] };
      }
    }
    return EXHAUSTED;
  }

  // The homes of `z.enum(T)`'s keys: a named tuple's declarations, or the schema's own for an inline array literal. Only
  // a tuple that holds the name read answers: `schema.enum.x` for an x the tuple lacks is no key of it.
  *#enumHomes(tuples: readonly Node[], schema: NativeSymbol | undefined, name: string): APIRequestGenerator<OriginWalk> {
    const { checker } = this.#world;
    const homes: DeclKey[] = [];
    const [symbols, types] = yield* all(checker.getSymbolAtLocation.gen(tuples), checker.getTypeAtLocation.gen(tuples));
    for (const [at, tuple] of tuples.entries()) {
      const type = types[at];
      const members = type?.isTypeReference() === true ? yield* checker.getTypeArguments.gen(type) : [];
      if (!members.some((member) => member.isStringLiteralType() && member.value === name)) {
        continue;
      }
      const declarations = isIdentifier(tuple) ? (symbols[at]?.declarations ?? []) : (schema?.declarations ?? []);
      for (const handle of declarations) {
        const home = yield* this.handleKey(handle);
        if (home !== null) {
          homes.push(home);
        }
      }
    }
    return homes.length > 0 ? { decls: [...new Set(homes)], depth: 0, end: "home", stops: [] } : EXHAUSTED;
  }

  /**
   * Why a read has no home by design, or null when it is a real loss: `narrowed` is the `Record<"k", unknown>` a
   * `"k" in x` check intersects in (the key was never declared anywhere), `synthetic` a member the checker makes for a
   * tuple (`length`) or a class (`prototype`).
   */
  *unbackedReason(type: Type, name: string, symbol: NativeSymbol): APIRequestGenerator<"narrowed" | "synthetic" | null> {
    // a class's `prototype` is a member the checker makes for every class
    if (hasFlag(symbol.flags, SymbolFlags.Prototype)) {
      return "synthetic";
    }
    const parts = type.isIntersectionType() ? yield* type.getTypes.gen() : [type];
    for (const part of parts) {
      const alias = yield* part.getAliasSymbol.gen();
      // the checker's narrowing intersects lib's own Record; a Record of ours is a declared type like any other
      if (alias?.name !== RECORD || !(yield* allOf(alias.declarations.map((handle) => isPlatform(this.#world, handle)))).every(Boolean)) {
        continue;
      }
      const [key] = yield* part.getAliasTypeArguments.gen();
      if (key?.isStringLiteralType() === true && key.value === name) {
        return "narrowed";
      }
    }
    if (name === TUPLE_LENGTH) {
      const members = yield* constituents(type);
      const targets = yield* allOf(members.map((member) => (member.isTypeReference() ? member.getTarget.gen() : answer<Type | undefined>(undefined))));
      if (targets.length > 0 && targets.every((target) => target?.isObjectType() === true && hasFlag(target.objectFlags, ObjectFlags.Tuple))) {
        return "synthetic";
      }
    }
    return null;
  }

  /** The members `name` names on a holder type: the whole type's member, else each union arm's. */
  *named(holder: Type, name: string): APIRequestGenerator<readonly NativeSymbol[]> {
    return yield* slotProperties(this.#world.checker, holder, name);
  }

  /** Place every key request, by position, on its members and their declarations in the tree; a node that is neither a
   *  property-position name nor a string key in a key slot answers null. Every checker query goes through the world's
   *  batch, and each later step sees only what the steps before it left. */
  keys(requests: readonly KeyRequest[]): (KeyResolution | null)[] {
    const [keys = []] = this.#world.batch([this.keysOf(requests)]);
    return keys;
  }

  /** {@link Resolver.keys} inside a request generator. */
  *keysOf(requests: readonly KeyRequest[]): APIRequestGenerator<(KeyResolution | null)[]> {
    const placed = yield* this.#placed(requests, (synthetic, place) => this.#syntheticPass(synthetic, place));
    const members = placed.map((entry) => (entry?.outcome.outcome === "members" ? entry.outcome.members : []));
    const declared = yield* this.declarationsOf(members.flat());
    let next = 0;
    return placed.map((entry, at) => {
      if (entry === null) {
        return null;
      }
      const base = this.#base(entry.pending);
      const { outcome } = entry;
      if (outcome.outcome !== "members") {
        return { ...base, ...outcome };
      }
      const walked = (members[at] ?? []).flatMap(() => declared[next++] ?? []);
      const { homes, ...placedMembers } = outcome;
      return { ...base, ...placedMembers, decls: [...new Set([...walked, ...homes])] };
    });
  }

  /** The checker's members each key request names, by the same steps as {@link Resolver.keys} short of the origin
   *  walk: a declaration-less member is answered as itself, beside its declared arm-mates, with no home looked up. For a
   *  scan that keys members by their own declarations and has no use for a home. */
  keyMembers(requests: readonly KeyRequest[]): (KeyMembers | null)[] {
    const [members = []] = this.#world.batch([this.keyMembersOf(requests)]);
    return members;
  }

  /** {@link Resolver.keyMembers} inside a request generator. */
  *keyMembersOf(requests: readonly KeyRequest[]): APIRequestGenerator<(KeyMembers | null)[]> {
    const placed = yield* this.#placed(requests, function* (synthetic, place): APIRequestGenerator<void> {
      yield* NO_REQUESTS;
      for (const { pending, declared, bare } of synthetic) {
        place(pending, { outcome: "members", step: "origin", members: [...declared, ...bare], homes: [] });
      }
    });
    return placed.map((entry) => {
      if (entry === null) {
        return null;
      }
      const { outcome } = entry;
      if (outcome.outcome !== "members") {
        return { ...this.#base(entry.pending), ...outcome };
      }
      const { homes: _, ...placedMembers } = outcome;
      return { ...this.#base(entry.pending), ...placedMembers };
    });
  }

  // The passes every key request runs, in order, with the declaration-less members settled by `settle`.
  *#placed(
    requests: readonly KeyRequest[],
    settle: (synthetic: Left["synthetic"], place: Place) => APIRequestGenerator<void>,
  ): APIRequestGenerator<(Placed | null)[]> {
    const world = this.#world;
    const placed: (Placed | null)[] = requests.map(() => null);
    const place: Place = (pending, outcome) => {
      placed[pending.request] = { pending, outcome };
    };
    const left: Left = { unnamed: [], synthetic: [] };
    const properties = namedRequests(requests);
    yield* propertyPass(world, properties, place, left);
    const named = new Set(properties.map(({ at }) => at));
    yield* slotPass(
      world,
      requests.flatMap((request, at) => (named.has(at) ? [] : [{ at, request }])),
      place,
      left,
    );
    yield* referencesPass(world, left.unnamed, place);
    yield* settle(left.synthetic, place);
    return placed;
  }

  #base({ at, name, own, holders, slotRole }: Pending): ResolutionBase {
    return { site: this.#world.siteOf(at), name, own, holders, slotRole };
  }

  // Step three: a declaration-less member's homes through the origin walk, which follows a mapped template, an indexed
  // access, a conditional's branches and a Drizzle row's columns. A walk that ends at a library's own declaration
  // leaves the member the library's, with no home in the tree.
  *#syntheticPass(synthetic: Left["synthetic"], place: Place): APIRequestGenerator<void> {
    const walked = yield* allOf(synthetic.map(({ pending, holders }) => this.#syntheticHomes(holders, pending.name)));
    for (const [index, { pending, declared }] of synthetic.entries()) {
      const { homes, library, members } = walked[index] ?? { homes: [], library: false, members: [] };
      if (homes.length > 0) {
        // A union of a declared member and a mapped one keeps both.
        place(pending, { outcome: "members", step: "origin", members: [...declared, ...members], homes });
      } else if (declared.length > 0) {
        place(pending, { outcome: "members", step: "symbol", members: declared, homes: [] });
      } else if (library) {
        place(pending, { outcome: "members", step: "origin", members, homes: [] });
      } else {
        place(pending, { outcome: "unresolved", reason: "synthetic" });
      }
    }
  }

  // Each holder arm's declaration-less member of the name, walked to its homes one arm at a time: a walk settles a
  // name on the first level that names it, so a union's declared arm would end the walk before a mapped arm's origin.
  *#syntheticHomes(
    holders: readonly Type[],
    name: string,
  ): APIRequestGenerator<{ readonly homes: readonly DeclKey[]; readonly library: boolean; readonly members: readonly NativeSymbol[] }> {
    const { checker } = this.#world;
    const homes: DeclKey[] = [];
    const members: NativeSymbol[] = [];
    let library = false;
    for (const holder of holders) {
      for (const part of yield* constituents(holder)) {
        const property = yield* propertyNamed(checker, part, name);
        if (property === undefined || property.declarations.length > 0) {
          continue;
        }
        members.push(property);
        const [walk = EXHAUSTED] = yield* this.originsOf(part, [name]);
        homes.push(...walk.decls);
        library ||= walk.end === "library";
      }
    }
    return { homes, library, members };
  }

  /** A TanStack Form field path: the member each dotted segment of `key` walks, in order, and whether the path stores
   *  into the field (a form write method), reads it, or binds it (a field component's `name`); null for a key in no
   *  form path slot. A segment that names no member ends the walk with nothing found. */
  *formPath(
    key: StringLiteral | NoSubstitutionTemplateLiteral | TemplateExpression,
  ): APIRequestGenerator<{ readonly members: readonly NativeSymbol[]; readonly role: SyntaxRole; readonly binds: boolean } | null> {
    const world = this.#world;
    const { checker } = world;
    const form = formPathOf(slotOf(key));
    const data = form === null ? undefined : yield* formData(world, form.form);
    if (form === null || data === undefined) {
      return null;
    }
    const text = isTemplateExpression(key) ? yield* templateText(checker, key) : key.text;
    const members = text === undefined ? null : yield* walkPath(checker, data, text);
    return { members: members ?? [], role: form.role, binds: form.binds };
  }
}

const TUPLE_LENGTH = "length";

// A type's string-literal members, or null when it holds none.
function* literalStrings(type: Type): APIRequestGenerator<readonly string[] | null> {
  const members = (yield* constituents(type)).flatMap((member) => (member.isStringLiteralType() ? [member.value] : []));
  return members.length > 0 ? members : null;
}

// A type that composes other types: its members are its parts', so a walk always expands it.
const composes = (type: Type): boolean =>
  type.isUnionType() || type.isIntersectionType() || type.isIndexType() || type.isIndexedAccessType() || type.isConditionalType() || type.isMappedType();

interface SpellingSink {
  /** The declaration an inline literal key lands on; null where only the key positions' type names are wanted. */
  readonly owner: DeclKey | null;
  readonly inline: Map<string, Set<DeclKey>>;
  readonly queries: Node[];
  readonly tuples: TypeNode[];
  readonly refs: Node[];
  /** Key-position nodes the checker evaluates to a literal set: `T["k"]`, `z.infer<typeof S>`. */
  readonly evaluated: TypeNode[];
  readonly names: LibraryNames;
}

// A spelling's next nodes to read, and whether they sit in a key position.
type Spell = (nodes: readonly Node[], key: boolean) => void;

// The key spelling of a type node and everything under it, on an explicit stack: each node's reads write the sink before
// they name the nodes below, so reading those after it, in order, keeps the order a recursion would.
function spellKeys(node: Node, key: boolean, sink: SpellingSink): void {
  const stack: (readonly [Node, boolean])[] = [[node, key]];
  for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
    const next: (readonly [Node, boolean])[] = [];
    spellOne(at[0], at[1], sink, (children, childKey) => {
      next.push(...children.map((child) => [child, childKey] as const));
    });
    stack.push(...next.toReversed());
  }
}

// One type node's key spelling. `key` says whether the node sits in a key position.
function spellOne(node: Node, key: boolean, sink: SpellingSink, next: Spell): void {
  if (isUnionTypeNode(node) || isIntersectionTypeNode(node) || isParenthesizedTypeNode(node)) {
    next(childrenOf(node), key);
    return;
  }
  if (isTypeOperatorNode(node) && node.operator === SyntaxKind.KeyOfKeyword) {
    sink.queries.push(node.type);
    return;
  }
  if (isMappedTypeNode(node)) {
    spellMapped(node, next);
    return;
  }
  if (key && isIndexedAccessTypeNode(node)) {
    spellIndexed(node, sink, next);
    return;
  }
  if (isTypeQueryNode(node)) {
    if (key) {
      // `typeof X` keys by X's value: a literal const is the home of its key, any other value is queried
      sink.queries.push(node);
      sink.tuples.push(node);
    }
    return;
  }
  if (isLiteralTypeNode(node)) {
    spellLiteral(node, key, sink);
    return;
  }
  if (isTypeReferenceNode(node)) {
    spellReference(node, key, sink, next);
    return;
  }
  if (isExpressionWithTypeArguments(node)) {
    spellHeritage(node, sink, next);
    return;
  }
  next(childrenOf(node), false);
}

// An index chain rooted at a value query (`(typeof T)[number]`) yields T's literals.
function spellIndexed(node: IndexedAccessTypeNode, sink: SpellingSink, next: Spell): void {
  if (chainRoot(node) !== undefined) {
    sink.tuples.push(node);
    return;
  }
  // `T["k"]` is evaluated for k's member; its parts still spell what they spell (`{ [K in Keys]: … }[Keys]`)
  sink.evaluated.push(node);
  next(childrenOf(node), false);
}

function spellLiteral(node: LiteralTypeNode, key: boolean, sink: SpellingSink): void {
  if (key && isStringLiteral(node.literal) && sink.owner !== null) {
    addAll(sink.inline, node.literal.text, [sink.owner]);
  }
}

// A mapped type's constraint is a key position; its template types values.
function spellMapped(node: MappedTypeNode, next: Spell): void {
  if (node.typeParameter.constraint !== undefined) {
    next([node.typeParameter.constraint], true);
  }
  if (node.type !== undefined) {
    next([node.type], false);
  }
}

// The type syntax a spelled type gives one member's value: a type literal's property, a record's value argument, through
// unions, intersections and the key-transparent wrappers. A named alias is not followed here: its own spelling is read
// where it is a root.
function memberValues(start: TypeNode, member: string, names: LibraryNames): readonly TypeNode[] {
  const out: TypeNode[] = [];
  walkTree<TypeNode, null>([start], {
    top: null,
    children: (node) => memberValueSteps(node, names),
    enter: (node) => {
      if (isTypeLiteralNode(node)) {
        out.push(
          ...node.members.flatMap((signature) =>
            isPropertySignatureDeclaration(signature) && keyText(signature.name) === member && signature.type !== undefined ? [signature.type] : [],
          ),
        );
      }
      const value = isTypeReferenceNode(node) ? recordValue(node, names) : undefined;
      if (value !== undefined) {
        out.push(value);
      }
      return null;
    },
  });
  return out;
}

// The type nodes a member's value is read on through: a union's or an intersection's arms, a parenthesized type, the
// argument of a key-transparent wrapper.
function memberValueSteps(node: TypeNode, names: LibraryNames): readonly TypeNode[] {
  if (isUnionTypeNode(node) || isIntersectionTypeNode(node)) {
    return node.types;
  }
  if (isParenthesizedTypeNode(node)) {
    return [node.type];
  }
  if (!isTypeReferenceNode(node)) {
    return [];
  }
  const nameNode = isQualifiedName(node.typeName) ? node.typeName.right : node.typeName;
  const [first] = node.typeArguments ?? [];
  return KEY_TRANSPARENT.has(nameNode.text) && names.declaredBy(nameNode, PLATFORM) && first !== undefined ? [first] : [];
}

// lib's `Record<K, V>`'s value argument.
function recordValue(node: TypeReferenceNode, names: LibraryNames): TypeNode | undefined {
  const nameNode = isQualifiedName(node.typeName) ? node.typeName.right : node.typeName;
  const [, second] = node.typeArguments ?? [];
  return nameNode.text === RECORD && second !== undefined && names.declaredBy(nameNode, PLATFORM) ? second : undefined;
}

// The references a type names through its union arms: `Tones<H> | null` names `Tones<H>`.
function referenceArms(start: Node): readonly TypeReferenceNode[] {
  const arms: TypeReferenceNode[] = [];
  walkNodes([start], (node) => {
    if (isTypeReferenceNode(node)) {
      arms.push(node);
    }
    return isUnionTypeNode(node) || isParenthesizedTypeNode(node);
  });
  return arms;
}

function spellReference(node: TypeReferenceNode, key: boolean, sink: SpellingSink, next: Spell): void {
  const id = isQualifiedName(node.typeName) ? node.typeName.right : node.typeName;
  const args = node.typeArguments ?? [];
  const [first] = args;
  if (key && ZOD_INFERS.has(id.text) && sink.names.declaredBy(id, ZOD_PACKAGE) && first !== undefined && isTypeQueryNode(first)) {
    sink.evaluated.push(node);
    return;
  }
  spellNamed({ id, args, key }, sink, next);
}

// An interface's heritage clause spells its keys the way a reference does: `extends Readonly<Record<K, V>>` keys by K.
function spellHeritage(node: ExpressionWithTypeArguments, sink: SpellingSink, next: Spell): void {
  const { expression } = node;
  const id = isPropertyAccessExpression(expression) ? expression.name : expression;
  if (isIdentifier(id)) {
    spellNamed({ id, args: node.typeArguments ?? [], key: true }, sink, next);
  }
}

// A named type's spelling: `key` says whether the reference sits in a key position.
function spellNamed(
  { id, args, key }: { readonly id: MemberName; readonly args: readonly TypeNode[]; readonly key: boolean },
  sink: SpellingSink,
  next: Spell,
): void {
  const keyAt = KEY_ARGUMENT.get(id.text);
  if (keyAt !== undefined && sink.names.declaredBy(id, PLATFORM)) {
    for (const [at, argument] of args.entries()) {
      next([argument], at === keyAt);
    }
    return;
  }
  if (KEY_TRANSPARENT.has(id.text) && sink.names.declaredBy(id, PLATFORM)) {
    for (const [at, argument] of args.entries()) {
      next([argument], at === 0 && key);
    }
    return;
  }
  if (key) {
    sink.refs.push(id);
  }
  next(args, false);
}

// --- Keys ------------------------------------------------------------------------------------------------------------

const RESOLVER_STEPS = ["symbol", "references", "origin", "keyof", "generic", "form-path"] as const;
/** The step that placed a key. */
type ResolverStep = (typeof RESOLVER_STEPS)[number];

const UNRESOLVED_REASONS = ["untyped", "absent", "synthetic", "no-holder", "path"] as const;
/** Why no step placed a key. `untyped`: the holder is `any` or an error type. `absent`: the holder is a closed type
 *  with no member of that name. `synthetic`: the checker's member has no declaration and no walk reaches one.
 *  `no-holder`: the checker gives the key no type to look it up on. `path`: a form path segment names no member. */
type UnresolvedReason = (typeof UNRESOLVED_REASONS)[number];

/** What the resolver is asked about: a name in the tree, or a key named on the contextual type of an expression, as
 *  a library fills a member no caller spells (`at` is the site the key is credited at). */
export type KeyRequest = { readonly node: Node } | { readonly key: string; readonly holder: Expression; readonly at: Node };

interface ResolutionBase {
  readonly site: Site;
  readonly name: string;
  /** An object literal key's own symbol: what a read through the literal's kept type resolves to. */
  readonly own: NativeSymbol | undefined;
  /** The types the key was looked up on; a removed key's sender is a write whose holder is the shape that dropped it. */
  readonly holders: readonly Type[];
  /** The role of a string key outside a property position, which no syntax gives it: a key slot names the member
   *  for whoever reads it, and a form write method stores into it. Null for a property-position name. */
  readonly slotRole: SyntaxRole | null;
}

// Where a request lands: the members it names, an open slot (an index signature, `unknown` or `object`), or the reason
// no step placed it.
type Landing =
  | { readonly outcome: "members"; readonly step: ResolverStep; readonly members: readonly NativeSymbol[] }
  | { readonly outcome: "open" }
  | { readonly outcome: "unresolved"; readonly reason: UnresolvedReason };

/** One request's members, before any home is looked up ({@link Resolver.keyMembers}). */
export type KeyMembers = ResolutionBase & Landing;

/** One request's answer: the members it resolves to with their declarations in the tree (`decls`, empty for a member
 *  only a library declares), an open slot it lands in, or the reason no step placed it. */
export type KeyResolution = ResolutionBase &
  (Exclude<Landing, { readonly outcome: "members" }> | (Extract<Landing, { readonly outcome: "members" }> & { readonly decls: readonly DeclKey[] }));

const isKeyName = isPropertyName;
const isStringKey = (node: Node): node is StringLiteral | NoSubstitutionTemplateLiteral => isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node);

// A slot no member names a key in: `unknown`, `object`, a type parameter bounded by one, or a type with an index
// signature such as `JSONObject` or `Record<string, unknown>`. An unbounded type parameter takes the value's own type.
function* isOpenType(checker: Checker, type: Type): APIRequestGenerator<boolean> {
  if (hasFlag(type.flags, TypeFlags.Unknown) || hasFlag(type.flags, TypeFlags.NonPrimitive)) {
    return true;
  }
  if (hasFlag(type.flags, TypeFlags.TypeParameter)) {
    const bound = yield* checker.getBaseConstraintOfType.gen(type);
    return bound !== undefined && bound.id !== type.id && (yield* isOpenType(checker, bound));
  }
  const members = yield* constituents(type);
  const infos = yield* all(...members.map((member) => checker.getIndexInfosOfType.gen(member)));
  return infos.some((list) => list.length > 0);
}

// How a property-position name is looked up: its own symbol, or the property of its name on a node's contextual or
// plain type. A class member is looked up on itself and on every type its class extends or implements.
type Lookup =
  | { readonly by: "symbol"; readonly node: Node }
  | { readonly by: "contextual"; readonly node: Expression; readonly literalKey: Node | null }
  | { readonly by: "type"; readonly node: Node };

// A name the checker resolves straight to the property it means.
function isDirectPropertySite(node: Node): boolean {
  const { parent } = node;
  if (isPropertyAccessExpression(parent)) {
    return parent.name === node;
  }
  if (isElementAccessExpression(parent)) {
    return parent.argumentExpression === node && isStringKey(node);
  }
  if (isBindingElement(parent)) {
    return parent.propertyName === node;
  }
  const declares =
    isPropertySignatureDeclaration(parent) ||
    isMethodSignatureDeclaration(parent) ||
    isPropertyDeclaration(parent) ||
    (isMethodDeclaration(parent) && !isObjectLiteralExpression(parent.parent));
  return declares && parent.name === node;
}

function lookupsOf(node: PropertyName): readonly Lookup[] {
  const { parent } = node;
  const own: readonly Lookup[] = isDirectPropertySite(node) ? [{ by: "symbol", node }] : [];
  if (isNamedMember(parent, node) && isObjectLiteralExpression(parent.parent)) {
    return [{ by: "contextual", node: parent.parent, literalKey: node }];
  }
  if (isJsxAttribute(parent) && parent.name === node && isJsxAttributes(parent.parent)) {
    return [{ by: "contextual", node: parent.parent, literalKey: null }];
  }
  // `"key" in value` reads the property of that name on the value's type.
  if (isBinaryExpression(parent) && parent.left === node && !isIdentifier(node) && parent.operatorToken.kind === SyntaxKind.InKeyword) {
    return [{ by: "type", node: parent.right }];
  }
  if (isBindingElement(parent) && parent.propertyName === undefined && parent.name === node && isObjectBindingPattern(parent.parent)) {
    return [{ by: "type", node: parent.parent }];
  }
  if (isNamedMember(parent, node) && (isClassDeclaration(parent.parent) || isClassExpression(parent.parent))) {
    const bases = (parent.parent.heritageClauses ?? []).flatMap((clause) => [...clause.types]);
    return [...own, ...bases.map((base): Lookup => ({ by: "type", node: base }))];
  }
  return own;
}

// The expression whose type holds the member a `symbol` lookup names: a property access's or element access's
// receiver, or a binding pattern.
function lookupReceiver(node: Node): Node | null {
  const { parent } = node;
  if (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) {
    return parent.expression;
  }
  return isBindingElement(parent) ? parent.parent : null;
}

// The holders a lookup reads: the contextual type, else, for an object literal no slot types, the slots its variable is
// handed to; or the receiver's or the named node's own type.
function* holdersOf(world: NativeWorld, lookup: Lookup): APIRequestGenerator<readonly Type[]> {
  const { checker } = world;
  if (lookup.by === "contextual") {
    const contextual = yield* checker.getContextualType.gen(lookup.node);
    if (contextual !== undefined) {
      return [contextual];
    }
    return lookup.literalKey === null ? [] : yield* usedSlots(world, lookup.node, new Set());
  }
  const receiver = lookup.by === "type" ? lookup.node : lookupReceiver(lookup.node);
  return receiver === null ? [] : [yield* checker.getNonNullableType.gen(yield* checker.getTypeAtLocation.gen(receiver))];
}

// The name of the unannotated variable a value initializes, through parentheses, `as` and `satisfies`; null for a value
// in any other place, or a variable whose own type annotation is the value's slot.
function heldBy(value: Node): Identifier | null {
  let at = value;
  while (isParenthesizedExpression(at.parent) || isAsExpression(at.parent) || isSatisfiesExpression(at.parent)) {
    at = at.parent;
  }
  const { parent } = at;
  return isVariableDeclaration(parent) && parent.initializer === at && parent.type === undefined && isIdentifier(parent.name) ? parent.name : null;
}

// The slots a value no slot types is handed to through the variable it initializes: the contextual type at each use of
// the variable, and through a use that initializes another such variable, that variable's slots. `seen` holds the
// variables already followed, so a cycle of copies ends.
function* usedSlots(world: NativeWorld, value: Node, seen: Set<string>): APIRequestGenerator<readonly Type[]> {
  const name = heldBy(value);
  const at = name === null ? null : world.siteOf(name);
  const visited = at === null ? "" : `${at.file}:${String(at.position)}`;
  if (name === null || at === null || seen.has(visited)) {
    return [];
  }
  seen.add(visited);
  const groups = yield* world.referencedSymbolsOf(name);
  const handles = groups.flatMap(({ references }) => references.filter((handle) => world.fileOf(handle) !== null));
  const nodes = yield* all(...handles.map((handle) => handle.resolve.gen()));
  const uses = nodes.filter((use): use is Identifier => {
    if (use === undefined || !isIdentifier(use)) {
      return false;
    }
    const site = world.siteOf(use);
    return !(site.file === at.file && site.position === at.position);
  });
  const contextual = yield* all(...uses.map((use) => world.checker.getContextualType.gen(use)));
  const slots: Type[] = [];
  for (const [index, use] of uses.entries()) {
    const type = contextual[index];
    slots.push(...(type === undefined ? yield* usedSlots(world, use, seen) : [type]));
  }
  return slots;
}

// --- Key slots ---------------------------------------------------------------------------------------------------

/** One step from a string key up to the slot that types it: an array element, or the value of a named property. */
type Segment = { readonly kind: "element" } | { readonly kind: "property"; readonly name: string };

/** Where a string key's climb ends: a call argument, a JSX attribute value, or a typed declaration's initializer. */
type SlotRoot =
  | { readonly kind: "argument"; readonly call: CallExpression | NewExpression; readonly index: number }
  | { readonly kind: "attribute"; readonly attribute: JsxAttribute }
  | { readonly kind: "annotated"; readonly type: TypeNode };

interface Slot {
  readonly root: SlotRoot | null;
  /** Segments from the root down to the key. */
  readonly path: readonly Segment[];
  /** The object literal holding the key's own property value, with that property's name. */
  readonly property: { readonly literal: ObjectLiteralExpression; readonly name: string } | null;
}

// The climb from a string key through arrays, object literal values, parentheses and assertions to its root.
function slotOf(key: Node): Slot {
  const path: Segment[] = [];
  let property: Slot["property"] = null;
  let at = key;
  while (true) {
    const { parent } = at;
    if (isArrayLiteralExpression(parent)) {
      path.unshift({ kind: "element" });
    } else if (isPropertyAssignment(parent) && parent.initializer === at && isObjectLiteralExpression(parent.parent) && isKeyName(parent.name)) {
      path.unshift({ kind: "property", name: parent.name.text });
      property ??= { literal: parent.parent, name: parent.name.text };
      at = parent;
    } else if (!(isParenthesizedExpression(parent) || isAsExpression(parent) || isSatisfiesExpression(parent) || isObjectLiteralExpression(parent))) {
      return { root: rootOf(at, parent), path, property };
    }
    at = at.parent;
  }
}

// The live names riding each type, in the names' order: a level asks per type, not per name and type.
function ridersByType(live: LiveNames): ReadonlyMap<number, readonly string[]> {
  const riders = new Map<number, string[]>();
  for (const [name, on] of live) {
    for (const id of on) {
      riders.getOrInsertComputed(id, () => []).push(name);
    }
  }
  return riders;
}

function rootOf(at: Node, parent: Node): SlotRoot | null {
  const argumentList: readonly Node[] = isCallExpression(parent) || isNewExpression(parent) ? (parent.arguments ?? []) : [];
  const index = argumentList.indexOf(at);
  if ((isCallExpression(parent) || isNewExpression(parent)) && index >= 0) {
    return { kind: "argument", call: parent, index };
  }
  if (isJsxAttribute(parent) && parent.initializer === at) {
    return { kind: "attribute", attribute: parent };
  }
  if (isJsxExpression(parent) && isJsxAttribute(parent.parent)) {
    return { kind: "attribute", attribute: parent.parent };
  }
  const typed = parent as { readonly initializer?: Node; readonly type?: TypeNode };
  if (
    (isVariableDeclaration(parent) || isPropertyDeclaration(parent) || isParameterDeclaration(parent)) &&
    typed.initializer === at &&
    typed.type !== undefined
  ) {
    return { kind: "annotated", type: typed.type };
  }
  return null;
}

// A TanStack form instance holds its data at `state.values`: the type its field paths walk.
const FORM_STATE = "state";
const FORM_VALUES = "values";
// The field methods every form instance has beside its state, which TanStack's form core declares.
const FORM_IDENTITY: readonly string[] = ["setFieldValue", "getFieldValue"];
// A dotted path's segments: `items[0].name` is `items`, an element, `name`.
const PATH_SEGMENT = /[^.[\]]+|\[\d+\]/gu;

/** A form path site: the receiver whose type is the form, and the role the path plays. A field component's `name`
 *  `binds` the member's input: the member is shown and written by the user's edits. */
interface FormPath {
  readonly form: Node;
  readonly role: SyntaxRole;
  readonly binds: boolean;
}

function formPathOf(slot: Slot): FormPath | null {
  const { root } = slot;
  if (root === null || slot.path.length > 0) {
    return null;
  }
  if (root.kind === "argument" && root.index === 0 && isPropertyAccessExpression(root.call.expression)) {
    return { form: root.call.expression.expression, role: FORM_WRITES.has(root.call.expression.name.text) ? "write" : "read", binds: false };
  }
  if (root.kind !== "attribute" || !isIdentifier(root.attribute.name) || root.attribute.name.text !== FORM_NAME) {
    return null;
  }
  const element = root.attribute.parent.parent;
  const tag = isJsxOpeningElement(element) || isJsxSelfClosingElement(element) ? element.tagName : undefined;
  return tag !== undefined && isPropertyAccessExpression(tag) && FORM_FIELDS.has(tag.name.text) ? { form: tag.expression, role: "read", binds: true } : null;
}

// The form data type a form instance carries: `state.values`. A form's type is read by its members, never by the alias
// it is spelled under, because a project alias over the hook's return (`AppFormInstance<T>`) or an `Omit` of it hides
// the form type's own alias. An object is a form only when it also stores and reads fields by the members TanStack's
// form core declares, so a store that merely holds `state.values`, or one of ours with methods of those names, takes no
// path.
function* formData(world: NativeWorld, form: Node): APIRequestGenerator<Type | undefined> {
  const { checker } = world;
  const type = yield* checker.getNonNullableType.gen(yield* checker.getTypeAtLocation.gen(form));
  const state = yield* propertyNamed(checker, type, FORM_STATE);
  if (state === undefined) {
    return undefined;
  }
  for (const name of FORM_IDENTITY) {
    const declarations = (yield* propertyNamed(checker, type, name))?.declarations ?? [];
    const packages = yield* all(...declarations.map((handle) => world.packageOf(handle)));
    if (packages.length === 0 || !packages.every((pkg) => pkg === FORM_CORE)) {
      return undefined;
    }
  }
  const values = yield* propertyNamed(checker, yield* checker.getNonNullableType.gen(yield* checker.getTypeOfSymbol.gen(state)), FORM_VALUES);
  return values === undefined ? undefined : yield* checker.getTypeOfSymbol.gen(values);
}

// A template path's text with each index substitution spelled `0`: `macros[${index}].name`. A substitution is an index
// only inside brackets and only when the checker types it a number; any other substitution names no segment the form's
// type could confirm, so the path is unread.
function* templateText(checker: Checker, key: TemplateExpression): APIRequestGenerator<string | undefined> {
  // one array-form request for every substitution's type
  const types = yield* checker.getTypeAtLocation.gen(key.templateSpans.map((span) => span.expression));
  let text = key.head.text;
  for (const [at, span] of key.templateSpans.entries()) {
    const type = types[at];
    if (!(type !== undefined && text.endsWith("[") && span.literal.text.startsWith("]") && hasFlag(type.flags, TypeFlags.NumberLike))) {
      return undefined;
    }
    text += `0${span.literal.text}`;
  }
  return text;
}

// An array's element type, or undefined for a type that is no array.
function* elementOf(checker: Checker, type: Type): APIRequestGenerator<Type | undefined> {
  const plain = yield* checker.getNonNullableType.gen(type);
  return (yield* checker.isArrayType.gen(plain)) && plain.isTypeReference() ? (yield* checker.getTypeArguments.gen(plain))[0] : undefined;
}

// Each segment's member down a dotted path, or null when a segment names nothing. A segment through a union names the
// member of each option that declares it, as `actions[0].speakerCharacterId` names the one action option's.
function* walkPath(checker: Checker, data: Type, path: string): APIRequestGenerator<readonly NativeSymbol[] | null> {
  const members: NativeSymbol[] = [];
  let types: readonly Type[] = [data];
  for (const segment of path.match(PATH_SEGMENT) ?? []) {
    if (segment.startsWith("[")) {
      types = (yield* all(...types.map((type) => elementOf(checker, type)))).filter((element) => element !== undefined);
      continue;
    }
    const plain = yield* all(...types.map((type) => checker.getNonNullableType.gen(type)));
    const properties = (yield* all(...plain.map((type) => slotProperties(checker, type, segment)))).flat();
    if (properties.length === 0) {
      return null;
    }
    members.push(...properties);
    types = yield* all(...properties.map((property) => checker.getTypeOfSymbol.gen(property)));
  }
  return members;
}

// The operands of every `keyof X` a type node spells at its top, through unions, intersections and parentheses.
function keyofOperands(node: TypeNode): readonly TypeNode[] {
  if (isTypeOperatorNode(node) && node.operator === SyntaxKind.KeyOfKeyword) {
    return [node.type];
  }
  if (isUnionTypeNode(node) || isIntersectionTypeNode(node)) {
    return node.types.flatMap(keyofOperands);
  }
  return isParenthesizedTypeNode(node) ? keyofOperands(node.type) : [];
}

// The type node a path reaches inside a type node: an array's element, a type literal's member.
function* typeNodeAt(world: NativeWorld, node: TypeNode, path: readonly Segment[]): APIRequestGenerator<readonly TypeNode[]> {
  const [segment, ...rest] = path;
  if (segment === undefined) {
    return [node];
  }
  if (isParenthesizedTypeNode(node) || (isTypeOperatorNode(node) && node.operator === SyntaxKind.ReadonlyKeyword)) {
    return yield* typeNodeAt(world, node.type, path);
  }
  if (isUnionTypeNode(node) || isIntersectionTypeNode(node)) {
    return (yield* all(...node.types.map((member) => typeNodeAt(world, member, path)))).flat();
  }
  const below = segment.kind === "element" ? yield* elementNode(world, node) : memberNodes(node, segment.name);
  return (yield* all(...below.map((child) => typeNodeAt(world, child, rest)))).flat();
}

// An array type node's element: `T[]`, or the platform's `Array<T>` or `ReadonlyArray<T>`. The node may sit in a
// library's declarations, outside the tree's files, so its name is resolved here rather than by the library-names pass.
function* elementNode(world: NativeWorld, node: TypeNode): APIRequestGenerator<readonly TypeNode[]> {
  if (isArrayTypeNode(node)) {
    return [node.elementType];
  }
  if (!(isTypeReferenceNode(node) && isIdentifier(node.typeName) && ARRAY_TYPES.has(node.typeName.text))) {
    return [];
  }
  const handles = (yield* resolvedSymbol(world, node.typeName))?.declarations ?? [];
  const platform = yield* all(...handles.map((handle) => isPlatform(world, handle)));
  const [element] = platform.length > 0 && platform.every(Boolean) ? (node.typeArguments ?? []) : [];
  return element === undefined ? [] : [element];
}

// A type literal's member type nodes of one name.
function memberNodes(node: TypeNode, name: string): readonly TypeNode[] {
  return isTypeLiteralNode(node)
    ? node.members.flatMap((member) =>
        isPropertySignatureDeclaration(member) && isKeyName(member.name) && member.name.text === name && member.type !== undefined ? [member.type] : [],
      )
    : [];
}

// The objects `keyof` names in a declared slot, a type parameter through its constraint.
function* keyofTargets(checker: Checker, nodes: readonly TypeNode[]): APIRequestGenerator<readonly Type[]> {
  const targets: Type[] = [];
  for (const operand of nodes.flatMap(keyofOperands)) {
    const type = yield* checker.getTypeFromTypeNode.gen(operand);
    const bound = type.isTypeParameter() ? yield* checker.getConstraintOfTypeParameter.gen(type) : type;
    if (bound !== undefined) {
      targets.push(...(yield* constituents(bound)));
    }
  }
  return targets;
}

// The declared type nodes of a key slot: the annotation of its root, the parameter its call passes it to, or the member
// of the object literal's contextual type its property value fills. The path below each is walked to the key.
function* declaredSlots(world: NativeWorld, slot: Slot): APIRequestGenerator<readonly TypeNode[]> {
  const { checker } = world;
  const { root, path, property } = slot;
  if (property !== null) {
    const contextual = yield* checker.getContextualType.gen(property.literal);
    const members = contextual === undefined ? [] : yield* propertiesNamed(checker, contextual, property.name);
    const below = path.slice(path.findLastIndex((segment) => segment.kind === "property") + 1);
    const nodes: TypeNode[] = [];
    for (const handle of members.flatMap((member) => member?.declarations ?? [])) {
      const declaration = yield* handle.resolve.gen();
      const type = declaration === undefined ? undefined : (declaration as { readonly type?: TypeNode }).type;
      nodes.push(...(type === undefined ? [] : yield* typeNodeAt(world, type, below)));
    }
    return nodes;
  }
  if (root?.kind === "annotated") {
    return yield* typeNodeAt(world, root.type, path);
  }
  if (root?.kind !== "argument") {
    return [];
  }
  const signature = yield* checker.getResolvedSignature.gen(root.call);
  const declaration = signature.declaration === undefined ? undefined : yield* signature.declaration.resolve.gen();
  const parameter = (declaration as { readonly parameters?: readonly { readonly type?: TypeNode }[] } | undefined)?.parameters?.[root.index]?.type;
  return parameter === undefined ? [] : yield* typeNodeAt(world, parameter, path);
}

const BIND_DEPTH = 4;

// The type `parameter` is bound to: where the declared type is the type parameter itself, the instantiated type at the
// same place, through type arguments.
function* boundAt(
  checker: Checker,
  { declared, actual }: { readonly declared: Type; readonly actual: Type },
  parameter: Type,
  depth: number,
): APIRequestGenerator<Type | undefined> {
  if (declared.id === parameter.id) {
    return actual;
  }
  if (depth > BIND_DEPTH || !(declared.isTypeReference() && actual.isTypeReference())) {
    return undefined;
  }
  const [from, to] = yield* all(checker.getTypeArguments.gen(declared), checker.getTypeArguments.gen(actual));
  for (const [at, argument] of from.entries()) {
    const target = to[at];
    const found = target === undefined ? undefined : yield* boundAt(checker, { declared: argument, actual: target }, parameter, depth + 1);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

function* bindTypeParameter(checker: Checker, resolved: Signature, target: Signature, parameter: Type): APIRequestGenerator<Type | undefined> {
  for (const at of target.parameters.keys()) {
    const [declared, actual] = yield* all(checker.getParameterType.gen(target, at), checker.getParameterType.gen(resolved, at));
    const found = yield* boundAt(checker, { declared, actual }, parameter, 0);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

// The type a path reaches from a parameter type, a type parameter through its declared constraint.
function* typeAtPath(checker: Checker, start: Type, path: readonly Segment[]): APIRequestGenerator<Type | undefined> {
  let type: Type | undefined = start;
  for (const segment of path) {
    if (type === undefined) {
      return undefined;
    }
    type = segment.kind === "element" ? yield* elementOf(checker, type) : yield* checker.getTypeOfPropertyOfType.gen(type, segment.name);
  }
  return type?.isTypeParameter() === true ? yield* checker.getConstraintOfTypeParameter.gen(type) : type;
}

// A union's or an intersection's parts, or the type itself.
function* typeParts(type: Type): APIRequestGenerator<readonly Type[]> {
  return type.isUnionType() || type.isIntersectionType() ? yield* type.getTypes.gen() : [type];
}

// The objects a generic call's key slot names: the target signature's parameter type walked down the path to the
// key, its `keyof T` parts, and each `T` bound from the argument that instantiates it. Null when the slot is no key.
function* genericTargets(checker: Checker, slot: Slot): APIRequestGenerator<readonly Type[] | null> {
  const { root, path } = slot;
  if (root?.kind !== "argument") {
    return null;
  }
  const resolved = yield* checker.getResolvedSignature.gen(root.call);
  const target = yield* resolved.getTarget.gen();
  if (target === undefined || target.id === resolved.id || root.index >= target.parameters.length) {
    return null;
  }
  const type = yield* typeAtPath(checker, yield* checker.getParameterType.gen(target, root.index), path);
  const indexes = type === undefined ? [] : (yield* typeParts(type)).filter((part) => part.isIndexType());
  if (indexes.length === 0) {
    return null;
  }
  const objects: Type[] = [];
  for (const index of indexes) {
    const named = yield* index.getTarget.gen();
    const bound = named.isTypeParameter() ? yield* bindTypeParameter(checker, resolved, target, named) : named;
    objects.push(...(bound === undefined ? [] : yield* constituents(yield* checker.getNonNullableType.gen(bound))));
  }
  return objects;
}

function* namedOn(checker: Checker, holders: readonly Type[], name: string): APIRequestGenerator<readonly NativeSymbol[]> {
  const found = yield* all(...holders.map((holder) => propertyNamed(checker, holder, name)));
  return found.filter((symbol) => symbol !== undefined);
}

// --- The key passes --------------------------------------------------------------------------------------------------

const withDeclarations = (symbols: readonly (NativeSymbol | undefined)[]): readonly NativeSymbol[] =>
  symbols.filter((symbol): symbol is NativeSymbol => symbol !== undefined && symbol.declarations.length > 0);

/** What the first pass learned about one property-position request. */
interface Looked {
  readonly symbols: readonly (NativeSymbol | undefined)[];
  readonly holders: readonly Type[];
  readonly own: NativeSymbol | undefined;
  readonly open: boolean;
  readonly untyped: boolean;
}

function* lookedUp(world: NativeWorld, name: string, lookups: readonly Lookup[]): APIRequestGenerator<Looked> {
  const { checker } = world;
  const symbols: (NativeSymbol | undefined)[] = [];
  const holders: Type[] = [];
  let own: NativeSymbol | undefined;
  for (const lookup of lookups) {
    const found = yield* holdersOf(world, lookup);
    holders.push(...found);
    if (lookup.by === "symbol") {
      symbols.push(yield* checker.getSymbolAtLocation.gen(lookup.node));
    } else {
      for (const holder of found) {
        symbols.push(...(yield* propertiesNamed(checker, holder, name)));
      }
    }
    if (lookup.by === "contextual" && lookup.literalKey !== null) {
      own = yield* checker.getSymbolAtLocation.gen(lookup.literalKey);
    }
  }
  const unnamed = symbols.every((symbol) => symbol === undefined);
  const opens = unnamed ? yield* all(...holders.map((holder) => isOpenType(checker, holder))) : [];
  const untyped = holders.some((holder) => hasFlag(holder.flags, TypeFlags.Any) || holder.isErrorType());
  return { symbols, holders, own, open: opens.some(Boolean), untyped };
}

// Step two: the property symbols find-references reports for a string key the checker gives no symbol.
function* referencedMembers(world: NativeWorld, keys: readonly Node[]): APIRequestGenerator<readonly (readonly NativeSymbol[])[]> {
  return yield* allOf(
    keys.map(function* (key): APIRequestGenerator<readonly NativeSymbol[]> {
      const groups = yield* world.referencedSymbolsOf(key);
      return withDeclarations(groups.map((group) => group.symbol)).filter(
        (symbol) => hasFlag(symbol.flags, SymbolFlags.PropertyOrAccessor) || hasFlag(symbol.flags, SymbolFlags.Method),
      );
    }),
  );
}

type Pending = Omit<ResolutionBase, "site" | "name"> & { readonly request: number; readonly name: string; readonly at: Node };

// A step's answer: a members outcome carries the homes the origin walk found beside its members' own declarations.
type Outcome =
  | { readonly outcome: "members"; readonly step: ResolverStep; readonly members: readonly NativeSymbol[]; readonly homes: readonly DeclKey[] }
  | { readonly outcome: "open" }
  | { readonly outcome: "unresolved"; readonly reason: UnresolvedReason };

interface Placed {
  readonly pending: Pending;
  readonly outcome: Outcome;
}

type Place = (pending: Pending, outcome: Outcome) => void;

/** What one pass leaves for a later step. */
interface Left {
  /** String keys no step placed yet, for find-references. */
  readonly unnamed: Pending[];
  /** Declaration-less members (`bare`) beside their declared arm-mates, for the origin walk. */
  readonly synthetic: {
    readonly pending: Pending;
    readonly holders: readonly Type[];
    readonly declared: readonly NativeSymbol[];
    readonly bare: readonly NativeSymbol[];
  }[];
}

interface Named {
  readonly at: number;
  readonly name: string;
  readonly node: Node;
  readonly lookups: readonly Lookup[];
}

function namedRequests(requests: readonly KeyRequest[]): readonly Named[] {
  return requests.flatMap((request, at): Named[] => {
    if ("key" in request) {
      return [{ at, name: request.key, node: request.at, lookups: [{ by: "contextual", node: request.holder, literalKey: null }] }];
    }
    const { node } = request;
    const lookups = isKeyName(node) ? lookupsOf(node) : [];
    return lookups.length > 0 && isKeyName(node) ? [{ at, name: node.text, node, lookups }] : [];
  });
}

// Step one for property-position names: the checker's symbol, or the holder's property of that name.
function* propertyPass(world: NativeWorld, named: readonly Named[], place: Place, left: Left): APIRequestGenerator<void> {
  const looked = yield* allOf(named.map(({ name, lookups }) => lookedUp(world, name, lookups)));
  for (const [index, { at, name, node }] of named.entries()) {
    const found = looked[index] as Looked;
    const pending: Pending = { request: at, name, at: node, own: found.own, holders: found.holders, slotRole: null };
    const members = withDeclarations(found.symbols);
    const step = firstStep(found, members, node);
    if (step === "synthetic") {
      const bare = found.symbols.filter((symbol): symbol is NativeSymbol => symbol !== undefined && symbol.declarations.length === 0);
      left.synthetic.push({ pending, holders: found.holders, declared: members, bare });
    } else if (step === "unnamed") {
      left.unnamed.push(pending);
    } else {
      place(pending, step);
    }
  }
}

// Step one's answer for one name, or the later step that takes it over.
function firstStep(looked: Looked, members: readonly NativeSymbol[], node: Node): Outcome | "synthetic" | "unnamed" {
  const { symbols, holders, own, open, untyped } = looked;
  if (symbols.some((symbol) => symbol !== undefined && symbol.declarations.length === 0)) {
    return "synthetic";
  }
  if (members.length > 0) {
    return { outcome: "members", step: "symbol", members, homes: [] };
  }
  if (open) {
    return { outcome: "open" };
  }
  if (holders.length === 0) {
    // An object literal no type holds declares its own key: the literal is the key's home.
    return own === undefined ? { outcome: "unresolved", reason: "no-holder" } : { outcome: "members", step: "symbol", members: [own], homes: [] };
  }
  if (untyped) {
    return { outcome: "unresolved", reason: "untyped" };
  }
  return isStringKey(node) ? "unnamed" : { outcome: "unresolved", reason: "absent" };
}

interface SlotAnswer {
  readonly step: ResolverStep;
  readonly holders: readonly Type[];
  readonly members: readonly NativeSymbol[] | null;
  readonly role: SyntaxRole;
}

// The key-slot steps, in order, for one string key; null when its slot is no key slot.
function* slotAnswer(world: NativeWorld, key: StringLiteral | NoSubstitutionTemplateLiteral, slot: Slot): APIRequestGenerator<SlotAnswer | null> {
  const { checker } = world;
  const form = formPathOf(slot);
  const data = form === null ? undefined : yield* formData(world, form.form);
  if (form !== null && data !== undefined) {
    return { step: "form-path", holders: [data], members: yield* walkPath(checker, data, key.text), role: form.role };
  }
  const generic = yield* genericTargets(checker, slot);
  if (generic !== null) {
    return { step: "generic", holders: generic, members: yield* namedOn(checker, generic, key.text), role: "read" };
  }
  const declared = yield* keyofTargets(checker, yield* declaredSlots(world, slot));
  return declared.length === 0 ? null : { step: "keyof", holders: declared, members: yield* namedOn(checker, declared, key.text), role: "read" };
}

// String keys outside property positions, by the slot that types them. A key in no key slot is a plain value.
function* slotPass(
  world: NativeWorld,
  requests: readonly { readonly at: number; readonly request: KeyRequest }[],
  place: Place,
  left: Left,
): APIRequestGenerator<void> {
  for (const { request, at } of requests) {
    // A computed string key, `{ ["key"]: v }`, names no member the checker's walk reaches; find-references does.
    if ("node" in request && isStringKey(request.node) && isComputedPropertyName(request.node.parent)) {
      left.unnamed.push({ request: at, name: request.node.text, at: request.node, own: undefined, holders: [], slotRole: "write" });
    }
  }
  const slotted = requests.flatMap(({ request, at }) =>
    "node" in request && isStringKey(request.node) && !isComputedPropertyName(request.node.parent)
      ? [{ at, key: request.node, slot: slotOf(request.node) }]
      : [],
  );
  const answers = yield* allOf(slotted.map(({ key, slot }) => slotAnswer(world, key, slot)));
  for (const [index, { at, key }] of slotted.entries()) {
    const found = answers[index];
    if (found === null || found === undefined) {
      continue;
    }
    const pending: Pending = { request: at, name: key.text, at: key, own: undefined, holders: found.holders, slotRole: found.role };
    const members = found.members === null ? [] : withDeclarations(found.members);
    if (members.length > 0) {
      place(pending, { outcome: "members", step: found.step, members, homes: [] });
    } else if (found.step === "form-path") {
      place(pending, { outcome: "unresolved", reason: "path" });
    } else {
      left.unnamed.push(pending);
    }
  }
}

// Step two, for the string keys every other step left.
function* referencesPass(world: NativeWorld, unnamed: readonly Pending[], place: Place): APIRequestGenerator<void> {
  const referenced = yield* referencedMembers(
    world,
    unnamed.map(({ at }) => at),
  );
  for (const [index, pending] of unnamed.entries()) {
    const members = referenced[index] ?? [];
    place(pending, members.length > 0 ? { outcome: "members", step: "references", members, homes: [] } : { outcome: "unresolved", reason: "absent" });
  }
}
