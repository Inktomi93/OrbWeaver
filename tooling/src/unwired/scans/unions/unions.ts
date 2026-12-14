// `pnpm unwired all --lenses=unions` on the reference graph's session: members of `as const` string tuples that no production literal
// builds into a slot of their type, with the `case` branches, equality checks and `Record` keys that test or key them. A
// tuple production enumerates (maps, spreads, indexes, hands on) can build any member, so it is listed and never judged.
//
// - The scan reads the session's one merged program (D357): one checker, the graph's resolver for what a name means,
//   and the site-role reader in ../../engine/roles.ts for what a literal or a reference does. Its slot reading is ./union-slots.ts.
// - The report keeps the buckets the per-world scan wrote except `disagreements`: the graph is one engine, so no second
//   engine can disagree with it.
// - A tuple's references are the names in product and snap files the resolver resolves to its declaration; a read
//   elsewhere never enumerates or parses a tuple. Only a tuple product source declares is judged: snap credits the
//   product's members as a user does, and its own tuples stay out of the population.

import type { Expression, Identifier, MappedTypeNode, Node, ObjectLiteralExpression, ShorthandPropertyAssignment, StringLiteral } from "@typescript/native/ast";
import {
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isCaseBlock,
  isCaseClause,
  isComputedPropertyName,
  isElementAccessExpression,
  isExportSpecifier,
  isExpressionWithTypeArguments,
  isIdentifier,
  isImportSpecifier,
  isIndexedAccessTypeNode,
  isJsxExpression,
  isMappedTypeNode,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isParenthesizedTypeNode,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isQualifiedName,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isSwitchStatement,
  isTypeAliasDeclaration,
  isTypeOperatorNode,
  isTypeParameterDeclaration,
  isTypePredicateNode,
  isTypeQueryNode,
  isTypeReferenceNode,
  isVariableDeclaration,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Type } from "@typescript/native/sync";
import { SymbolFlags, TypeFlags } from "@typescript/native/sync";
import { publishingEntry } from "../../../floor/shared-facts/plugin-surface.ts";
import type { Site } from "../../engine/classify.ts";
import type { DeclKey } from "../../engine/decl-key.ts";
import type { LibraryNames } from "../../engine/library-names.ts";
import { libraryNames } from "../../engine/library-names.ts";
import type { NativeWorld } from "../../engine/native.ts";
import { constituents, eachDescendant, Flight, hasFlag, lineOf, nodeKey, propertyNamed, sameNode } from "../../engine/native.ts";
import type { GraphLog } from "../../engine/options.ts";
import type { Resolver } from "../../engine/resolve.ts";
import { allOf, shorthandValuesOf, symbolsAtOf, typedAtOf, typesAtOf, unparenType, unwrap } from "../../engine/resolve.ts";
import type { LiteralRole, ValueUse } from "../../engine/roles.ts";
import { literalRole, valueUse } from "../../engine/roles.ts";
import { declarationNameOf } from "../../engine/sites.ts";
import { productReader } from "../../engine/state.ts";
import type { LensVisitor } from "../../engine/walk.ts";
import { LensWalk, walkVisitors } from "../../engine/walk.ts";
import { isProduction } from "../../engine/worlds.ts";
import type { DeliberateMark, Ledger, LedgerSplit } from "../../ledger/ledger.ts";
import { splitScan } from "../../ledger/ledger.ts";
import type { Origins, Spelled } from "./union-slots.ts";
import {
  constantDepth,
  constOperand,
  declaredSites,
  isKeyTypeName,
  keyListTuples,
  NOTHING_SPELLED,
  predicateTuples,
  respelledProperty,
  satisfiedOrigins,
  slotOrigins,
  subjectOrigins,
  switchPassThroughs,
  valueSlotOrigins,
} from "./union-slots.ts";

const UNION_KINDS = ["unbuilt", "parsed"] as const;
/** `unbuilt`: no production literal builds the member into a slot of its union. `parsed`: no production literal
 *  builds it either, but production narrows outside input into its tuple with `z.enum`, a membership test or a type
 *  guard, so a model's structured output, a file, an env var or a platform name can still produce it. */
type UnionKind = (typeof UNION_KINDS)[number];

/** How production narrows outside input into a tuple. */
const NARROWINGS = ["z.enum", "membership test", "type guard"] as const;
type Narrowing = (typeof NARROWINGS)[number];

const GUARD_NARROWING = "type guard" satisfies Narrowing;

const NARROWING_OF_USE = { parse: "z.enum", test: "membership test" } as const satisfies Record<"parse" | "test", Narrowing>;

interface UnwiredUnionMember {
  readonly key: string;
  readonly kind: UnionKind;
  readonly file: string;
  readonly line: number;
  /** The tuple. */
  readonly home: string;
  /** The member's text. */
  readonly member: string;
  /** `case` clauses that branch on the member, `file:line`. */
  readonly cases: readonly string[];
  /** Equality and membership checks against the member. */
  readonly checks: readonly string[];
  /** Keys of `Record`-typed object literals the member names. */
  readonly keys: readonly string[];
}

/** A parsed member, with each site that narrows outside input into its tuple or a tuple it is a subset of. */
interface ParsedUnionMember extends UnwiredUnionMember {
  /** `<narrowing> file:line`: the place outside input enters the vocabulary. */
  readonly sources: readonly string[];
}

/** What the unions scan is given: the review ledger, where docs/work is read from, and its log. */
export interface UnionsOptions {
  readonly root: string;
  readonly ledger: Ledger;
  readonly log: GraphLog;
}

export interface UnionsReport {
  readonly scanned: number;
  /** Tuples production enumerates, so no member is judged. */
  readonly enumerated: readonly string[];
  /** Tuples a lib key selection names (`Omit<Props, (typeof KEYS)[number]>`): their members are property keys of a
   *  type, never values, so none is judged. */
  readonly keyLists: readonly string[];
  /** Tuples the published plugin surface declares: guests build their members outside the tree, so none is judged. */
  readonly published: readonly string[];
  /** Each tuple written `as const satisfies readonly P[]` with the tuples `P` derives from; its members are judged as theirs. */
  readonly subsets: Readonly<Record<string, readonly string[]>>;
  /** Unbuilt members: no production literal builds them and no outside input is parsed into their tuple. */
  readonly unwired: readonly UnwiredUnionMember[];
  /** Members only outside input produces, each with the sites that parse the input in. Reported, never judged dead. */
  readonly parsed: readonly ParsedUnionMember[];
  readonly deliberate: readonly (UnwiredUnionMember & DeliberateMark)[];
  /** Rows the review ledger gives a verdict, with it. */
  readonly judged: LedgerSplit<UnwiredUnionMember>["judged"];
  /** Verdicts whose item closed while their row still reports. */
  readonly rejudge: LedgerSplit<UnwiredUnionMember>["rejudge"];
  /** What the unions scan cannot see, printed with every run. */
  readonly limits: readonly string[];
}

/** What the unions scan cannot see, printed with every run. */
const UNION_LIMITS: readonly string[] = [
  "A tuple with any element whose type is not one string literal (a spread, a `string`, a union) is skipped whole, so none of its members is judged. An element read from a constant (`CODE.x`) is the member its type names.",
  'A member is built by a literal in its slot, or by a module-private unannotated constant the slot reads: the whole constant, its property (`ROOT.carriers`) or a spread of its object (`{ ...ROOT }`). An exported constant read into a slot (`take(CODE.x)`) builds nothing, unless the tuple\'s own element is that constant: a read of an element constant into a slot of the tuple builds its member. A literal in an inline `as const` array production maps (`(["main", "ui"] as const).map(...)`) builds nothing.',
  "A literal builds a member in a slot spelled from the tuple, or in a literal type linked to it: written by the type the tuple `satisfies`, or annotating a property whose value production feeds into the tuple's slot (an argument, a property, a return or an element-access key). A literal type with no such link (a discriminated union arm, a hand-written union, a conditional type's arm) builds nothing, so a member production builds only there reports unbuilt.",
  "A narrowed value handed on builds the labels that narrow it only in a `switch` on a name or a member access read again in the clause, and only for a label production builds in the switched value's own vocabulary; an `if` narrowing builds nothing.",
  "A read by name (`POSTURES.arbiter`) of an entry of an `as const satisfies Record<Tuple, …>` literal builds the member its key names; a read of a `Record` annotated with a type, or through a computed key, builds nothing.",
  "Two tuples with the same members in different files are separate vocabularies; a member built into one's slots does not build the other's. A value typed by one that production hands into the other's slot builds there each text production builds in its own; a value whose declaration traces to no tuple builds nothing.",
  "A call that infers its own type parameter from a literal types the slot by the literal alone, so the slot is read from the declared parameter with that type parameter at its constraint: an object literal's property through the constraint's property, and a callback's returned value through the call's own slot when the callee returns the type parameter or a list of it. A constraint with no literal type (`<N extends string>(name: N)`) builds nothing.",
  'A literal whose declared slot is still a type parameter (`Object.freeze({ source: "checkout" })`, a generic row helper) holds nothing, so it builds nothing.',
  "A slot names a tuple only through a declaration that traces to it: its type node followed through aliases, references and instantiations to `(typeof T)[number]`. A type parameter reads what instantiates it (a call's explicit type argument, the declared type of the argument it is inferred from, its constraint when that names exactly one tuple, a type reference's written argument or default, never a type that merely equals the default or constraint), and one that indexes `T[K]` selects the property its string-literal argument names. A library parameter reads its declared type with those instantiations and a method receiver's declared type arguments; a property assignment reads the property's declaration, a name destructured from an annotated holder the property it reads, and an unannotated return the return type its function's slot declares. A slot typed by an inline literal union, a library container's argument (`Box<Mode>`) for a literal that is no element of it, or a type parameter nothing instantiates names no tuple, so a literal there builds nothing.",
  'A literal in array literals is read at its position in the slot\'s array or tuple type (a Map\'s entry is its key then its value, `new Map<Key, Val>([["a", "b"]])`). A `new Map(...)`, `new Set(...)`, `new WeakMap(...)` or `new WeakSet(...)` with no type arguments reads each type parameter through the type argument at the same position in the annotation its result is assigned to (`const X: ReadonlyMap<K, V> = new Map([...])`), so the annotation names a tuple only through the declaration its written arguments trace to; an inline literal union there, a call that infers its type arguments from an argument, and any other generic constructor or helper (`Object.fromEntries`, `Array.from`) read no annotation.',
  "`Extract<T, U>` and `Exclude<T, U>` read every name in both arguments: a literal the slot takes is a member the selector kept, and a name in either argument credits it only where the literal's text is one of its members, so no type argument needs filtering.",
  "A property of an object literal an inferred generic call takes is read from the type node the callee writes for the parameter, with the callee's own type parameters at their constraints: through a type parameter (what instantiates it, else its constraint), an alias, an interface and what it extends, a type literal, `Readonly`, `Partial`, `Required`, `Record<K, V>` and an indexed access at the keys its index selects, ending at the written member type with each reference's written arguments or defaults, so a one-member tuple's element reads through the default that names it. A step the descent cannot read (any other library type, a conditional, a mapped type) leaves the slot to the checker's instantiation, which names no tuple when a type argument is a one-member tuple's element (a bare literal with no alias, indistinguishable from a twin tuple's). A union the descent reaches reads every arm that declares the property, with no narrowing by a sibling property's literal.",
  "An `infer X` in a conditional type adds no vocabulary of its own: the names the checked type writes are read where it is written, so a slot read through a conditional that infers (`T extends { name: infer N } ? N : never`) is readable.",
  "A member built only from a computed string (a template, a concatenation, a lookup by string key), from a JSON or scenario file, or outside the tree (a plugin guest, the model) is not built; a tuple production parses outside input into, with `z.enum`, a membership test or a type guard on a `string` or `unknown` parameter, is reported apart as parsed, with the sites that parse the input in.",
  "A tuple reached through a re-export or a wrapper keeps its references; a reference that hands the tuple on (a spread, a map, an index) enumerates it, and an enumerated tuple is listed, never judged. An enumerated subset builds each of its members in the tuples it is a subset of.",
  "A tuple a lib key selection names (`Pick<T, K>`, `Omit<T, K>`, `Exclude<keyof T, K>`, `Extract<keyof T, K>`) is a key list: listed, never judged, so a stale key the type no longer has is not reported. So is a tuple with no product value reference whose every type use of its members, through the plain aliases that hold them, is the key set of a product mapped type (`{ [K in T]: … }`); one other type use (a parameter, a union arm, a `Record` key, an alias chain deeper than the walk follows) keeps it a vocabulary, so a `Record` table's key no value builds still reports. So does a mapped type that hands its keys on as values: its key parameter in its value slot, `keyof` the mapped type, or `keyof` the plain alias that holds it. A `keyof` reached through a second alias of that alias, or through `typeof` a value of it, is not followed, so that tuple stays a key list.",
  "A tuple is judged only when product source (packages/*/src) declares it. A literal or reference credits a member when product source or tooling/src/snap/, which uses the product as its user does, writes it into a slot read to the tuple. A test or other tooling literal never builds a member, and a package-root file outside src (a build script such as `packages/ui/tokens.build.ts`) is tooling, so a tuple only such a file enumerates reports its members.",
];

/** One member of a tuple: its text, its line and its element. */
interface UnionMember {
  readonly text: string;
  readonly line: number;
  readonly element: Expression;
  readonly site: Site;
}

/** An `as const` string tuple in a product file, keyed `file:NAME`, with the product names that refer to it. */
export interface UnionTuple {
  readonly key: string;
  readonly name: string;
  readonly nameNode: Identifier;
  readonly site: Site;
  readonly members: readonly UnionMember[];
  /** Product names the resolver resolves to the tuple's declaration, its own name excluded. */
  readonly references: readonly Node[];
}

/** A literal or object key carrying a member's text, whether the type it lands in holds that member, and the tuples
 *  that type is spelled from. */
export interface UnionLiteral {
  readonly node: StringLiteral | Identifier;
  readonly site: Site;
  readonly text: string;
  readonly role: LiteralRole | "record-key";
  readonly holds: boolean;
  readonly origins: Origins;
}

interface Construction {
  readonly text: string;
  readonly origins: Origins;
}

// Where each text is built: the tuples the slots of its constructing literals are spelled from.
type Built = ReadonlyMap<string, readonly Origins[]>;

function builtInto(constructions: Iterable<Construction>): Built {
  const built = new Map<string, Origins[]>();
  for (const { text, origins } of constructions) {
    built.getOrInsertComputed(text, () => []).push(origins);
  }
  return built;
}

// A member's vocabulary: `lineage` is its tuple and the tuples that tuple is a subset of, since a member built into the
// parent's vocabulary is the subset's member built; `respelled` holds the literal types linked to them that re-spell it.
interface Vocabulary {
  readonly lineage: readonly string[];
  readonly respelled: ReadonlySet<string>;
}

// A slot whose tuple cannot be read names none: crediting every tuple there would let one literal build a same-text
// member of any vocabulary.
const belongsTo = (origins: Origins, vocabulary: Vocabulary): boolean =>
  origins !== null && (vocabulary.lineage.some((key) => origins.tuples.has(key)) || origins.literals.keys().some((key) => vocabulary.respelled.has(key)));

const buildsMember = (built: Built, vocabulary: Vocabulary, text: string): boolean => (built.get(text) ?? []).some((origins) => belongsTo(origins, vocabulary));

interface ConstArray {
  readonly name: Identifier;
  readonly elements: readonly Expression[];
}

// `const NAME = [...] as const` with at least one element.
function constArrayOf(node: Node): ConstArray | null {
  if (!(isVariableDeclaration(node) && isIdentifier(node.name) && node.initializer !== undefined)) {
    return null;
  }
  const operand = constOperand(node.initializer);
  const array = operand === null ? null : unwrap(operand);
  if (array === null || !isArrayLiteralExpression(array) || array.elements.length === 0) {
    return null;
  }
  return { name: node.name, elements: [...array.elements] };
}

interface NamedElement {
  readonly element: Expression;
  readonly text: string;
}

// The arrays whose every element names a member, with each element's text. A string literal is its own text; any other
// element (`CODE.x`, a named constant) is the string literal its type is, asked of the checker in one batch.
function* stringTuples(
  world: NativeWorld,
  arrays: readonly ConstArray[],
): APIRequestGenerator<readonly { readonly name: Identifier; readonly named: readonly NamedElement[] }[]> {
  const asked = arrays.flatMap(({ elements }) => elements.filter((element) => !isStringLiteral(element)));
  const types = yield* typesAtOf(world, asked);
  const typed = new Map<Expression, string>();
  for (const [at, element] of asked.entries()) {
    const type = types[at];
    if (type?.isStringLiteralType() === true) {
      typed.set(element, type.value);
    }
  }
  return arrays.flatMap(({ name, elements }) => {
    const named = elements.flatMap((element): NamedElement[] => {
      const text = isStringLiteral(element) ? element.text : typed.get(element);
      return text === undefined ? [] : [{ element, text }];
    });
    return named.length === elements.length ? [{ name, named }] : [];
  });
}

/** An identifier in a product file in one of the shapes the scan reads names in: a shorthand property's name (kept as
 *  its assignment), the name a member access reads, or a name that refers to a value. */
type NameNode = { readonly kind: "shorthand"; readonly node: ShorthandPropertyAssignment } | { readonly kind: "accessed" | "plain"; readonly node: Identifier };

/** A collected node with its place in the walk, so lists collected apart merge back into source order. */
interface Placed<N extends Node> {
  readonly node: N;
  readonly at: number;
}

/** What the scan reads off the product files, collected in one walk. */
export interface UnionNodes {
  /** `as const` arrays of production files. */
  readonly arrays: readonly ConstArray[];
  readonly names: readonly Placed<Identifier>[];
  readonly nameKinds: readonly NameNode[];
  /** Identifiers that key an object literal. */
  readonly keyNames: readonly Placed<Identifier>[];
  readonly strings: readonly Placed<StringLiteral>[];
  readonly switches: readonly Node[];
  readonly selections: readonly Node[];
  readonly guards: readonly Node[];
  /** The identifier each `typeof X` names. */
  readonly queries: readonly Identifier[];
  /** The identifier each type reference names, and those of them under a `keyof`. */
  readonly typeNames: readonly Identifier[];
  readonly keyofNames: readonly Identifier[];
}

// The lists a walk fills, each in walk order.
interface Collected {
  readonly arrays: ConstArray[];
  readonly names: Placed<Identifier>[];
  readonly nameKinds: NameNode[];
  readonly keyNames: Placed<Identifier>[];
  readonly strings: Placed<StringLiteral>[];
  readonly switches: Node[];
  readonly selections: Node[];
  readonly guards: Node[];
  readonly queries: Identifier[];
  readonly typeNames: Identifier[];
  readonly keyofNames: Identifier[];
}

function collectTypeNames(node: Node, into: Collected): void {
  if (isTypeQueryNode(node) && isIdentifier(node.exprName)) {
    into.queries.push(node.exprName);
  } else if (isTypeReferenceNode(node) && isIdentifier(node.typeName)) {
    into.typeNames.push(node.typeName);
    const { parent } = outerType(node);
    if (isTypeOperatorNode(parent) && parent.operator === SyntaxKind.KeyOfKeyword) {
      into.keyofNames.push(node.typeName);
    }
  }
}

function collectName(node: Identifier, at: number, into: Collected): void {
  if (keyedLiteral(node) !== null) {
    into.keyNames.push({ node, at });
  }
  const { parent } = node;
  if (isShorthandPropertyAssignment(parent) && sameNode(parent.name, node)) {
    into.nameKinds.push({ kind: "shorthand", node: parent });
  } else if (isPropertyAccessExpression(parent) && sameNode(parent.name, node)) {
    into.nameKinds.push({ kind: "accessed", node });
    into.names.push({ node, at });
  } else if (isValueName(node)) {
    into.nameKinds.push({ kind: "plain", node });
    into.names.push({ node, at });
  }
}

function unionsVisitor(): LensVisitor<UnionNodes> {
  let at = 0;
  const into: Collected = {
    arrays: [],
    names: [],
    nameKinds: [],
    keyNames: [],
    strings: [],
    switches: [],
    selections: [],
    guards: [],
    queries: [],
    typeNames: [],
    keyofNames: [],
  };
  const visit =
    (production: boolean) =>
    (node: Node): void => {
      at += 1;
      startSite(node, into);
      if (isStringLiteral(node)) {
        into.strings.push({ node, at });
      } else if (isIdentifier(node)) {
        collectName(node, at, into);
      } else {
        collectTypeNames(node, into);
        // snap uses the product and credits its members, but its own tuples are never judged
        const array = production ? constArrayOf(node) : null;
        if (array !== null) {
          into.arrays.push(array);
        }
      }
    };
  return {
    enter: (file) => (productReader(file) ? visit(isProduction(file)) : null),
    done: () => into,
  };
}

/** The unions scan's one walk of the product files. */
export const UNIONS_WALK = new LensWalk(unionsVisitor);

/** The walk run on its own over the world's files, for a scan whose session rode no walk. */
function walkedAlone(world: NativeWorld): UnionNodes {
  const visitor = unionsVisitor();
  walkVisitors(
    world.files.map((source) => ({ file: world.fileOfSource(source), source })),
    [visitor],
  );
  return visitor.done();
}

// Placed lists merged back into walk order.
const inWalkOrder = <N extends Node>(...lists: readonly (readonly Placed<N>[])[]): readonly N[] =>
  lists
    .flat()
    .toSorted((a, b) => a.at - b.at)
    .map(({ node }) => node);

// A module namespace's member (`ns.X` after `import * as ns`) reads the module's declaration of `X`.
const MODULE_MEMBERS: readonly SymbolFlags[] = [SymbolFlags.Variable, SymbolFlags.Function, SymbolFlags.Class, SymbolFlags.Alias];

// A name that refers to a value: not a declaration's own name, a property or specifier key, a type position or a
// shorthand (whose value is read apart).
function isValueName(node: Identifier): boolean {
  const { parent } = node;
  if (isShorthandPropertyAssignment(parent)) {
    return false;
  }
  if (isTypeReferenceNode(parent) || isTypeQueryNode(parent) || isQualifiedName(parent) || isExpressionWithTypeArguments(parent)) {
    return false;
  }
  const keyed = (isBindingElement(parent) || isImportSpecifier(parent) || isExportSpecifier(parent)) && sameNode(parent.propertyName, node);
  return !(keyed || sameNode(declarationNameOf(parent), node));
}

// Each tuple in the product files, with the product names that resolve to its declaration.
function* tuples(world: NativeWorld, resolver: Resolver, nodes: UnionNodes): APIRequestGenerator<readonly UnionTuple[]> {
  const plain = nodes.nameKinds.flatMap((name) => (name.kind === "plain" ? [name.node] : []));
  const accessed = nodes.nameKinds.flatMap((name) => (name.kind === "accessed" ? [name.node] : []));
  const shorthand = nodes.nameKinds.flatMap((name) => (name.kind === "shorthand" ? [name.node] : []));
  const found = yield* stringTuples(world, nodes.arrays);
  const homes = new Map(found.map(({ name }) => [resolver.keyOf(name.parent), name]));
  const references = new Map<DeclKey, Node[]>();
  const credit = (names: readonly Node[], keys: readonly (readonly DeclKey[])[]): void => {
    for (const [at, name] of names.entries()) {
      for (const key of (keys[at] ?? []).filter((candidate) => homes.has(candidate))) {
        references.getOrInsertComputed(key, () => []).push(name);
      }
    }
  };
  credit(plain, yield* resolver.declarationsOf(yield* symbolsAtOf(world, plain)));
  const members = (yield* symbolsAtOf(world, accessed)).map((symbol) =>
    symbol !== undefined && MODULE_MEMBERS.some((flag) => hasFlag(symbol.flags, flag)) ? symbol : undefined,
  );
  credit(accessed, yield* resolver.declarationsOf(members));
  credit(
    shorthand.map((node) => node.name),
    yield* resolver.declarationsOf(yield* shorthandValuesOf(world, shorthand)),
  );
  return found.map(({ name, named }) => {
    const site = world.siteOf(name);
    return {
      key: `${site.file}:${name.text}`,
      name: name.text,
      nameNode: name,
      site,
      members: named.map(({ element, text }) => ({ text, element, line: lineOf(element), site: world.siteOf(element) })),
      references: (references.get(resolver.keyOf(name.parent)) ?? []).filter((reference) => !sameNode(reference, name)),
    };
  });
}

// The name a read of an element's constant resolves through: the constant itself, or the property `CODE.x` reads.
function elementName(element: Expression): Identifier | null {
  if (isIdentifier(element)) {
    return element;
  }
  return isPropertyAccessExpression(element) && isIdentifier(element.name) ? element.name : null;
}

// A tuple element written as a constant (`BUNDLE_KIND`, `CODE.x`) is built wherever production reads that constant into
// a slot of the tuple's vocabulary: each product read resolving to the element's declaration, asked for its slot.
function* elementConstructions(
  world: NativeWorld,
  resolver: Resolver,
  local: readonly UnionTuple[],
  nodes: UnionNodes,
): APIRequestGenerator<readonly Construction[]> {
  const elements = local.flatMap((tuple) =>
    tuple.members.flatMap((member) => {
      const name = elementName(member.element);
      return name === null ? [] : [{ name, text: member.text }];
    }),
  );
  if (elements.length === 0) {
    return [];
  }
  const own = new Set(elements.map(({ name }) => nodeKey(name)));
  const texts = new Map<DeclKey, Set<string>>();
  const declared = yield* resolver.declarationsOf(
    yield* symbolsAtOf(
      world,
      elements.map(({ name }) => name),
    ),
  );
  for (const [at, { text }] of elements.entries()) {
    for (const key of declared[at] ?? []) {
      texts.getOrInsertComputed(key, () => new Set()).add(text);
    }
  }
  const spellings = new Set(elements.map(({ name }) => name.text));
  const reads = nodes.names.flatMap(({ node }) => (spellings.has(node.text) && !own.has(nodeKey(node)) ? [node] : []));
  const resolved = yield* resolver.declarationsOf(yield* symbolsAtOf(world, reads));
  const built = reads.flatMap((read, at) => [...new Set((resolved[at] ?? []).flatMap((key) => [...(texts.get(key) ?? [])]))].map((text) => ({ read, text })));
  const origins = yield* allOf(built.map(({ read }) => valueSlotOrigins(world, read)));
  return built.flatMap(({ text }, at) => {
    const slot = origins[at];
    return slot === undefined || slot === null ? [] : [{ text, origins: slot }];
  });
}

function* holdsText(type: Type | undefined, text: string): APIRequestGenerator<boolean> {
  if (type === undefined) {
    return false;
  }
  const members = yield* constituents(type);
  return members.some((member) => member.isStringLiteralType() && member.value === text);
}

// The object literal a name or literal keys: a plain key, or a string literal written as a computed key (`["a"]: …`).
function keyedLiteral(node: Node): ObjectLiteralExpression | null {
  const name = isStringLiteral(node) && isComputedPropertyName(node.parent) ? node.parent : node;
  const { parent } = name;
  const keyed = (isPropertyAssignment(parent) || isShorthandPropertyAssignment(parent) || isMethodDeclaration(parent)) && sameNode(parent.name, name);
  return keyed && isObjectLiteralExpression(parent.parent) ? parent.parent : null;
}

// The literal's slot: the other operand of an equality, the switch expression of a `case`, else its contextual type. A
// `??`, `||` or `&&` operand is no comparison: it hands the literal on, so its contextual type is the slot.
function* slotHolds(world: NativeWorld, node: StringLiteral, role: LiteralRole): APIRequestGenerator<boolean> {
  const { parent } = node;
  if (role === "compare" && isBinaryExpression(parent)) {
    return yield* holdsText(yield* world.checker.getTypeAtLocation.gen(sameNode(parent.left, node) ? parent.right : parent.left), node.text);
  }
  const block = parent.parent;
  if (isCaseClause(parent) && isCaseBlock(block) && isSwitchStatement(block.parent)) {
    return yield* holdsText(yield* world.checker.getTypeAtLocation.gen(block.parent.expression), node.text);
  }
  return yield* holdsText(yield* world.checker.getContextualType.gen(node), node.text);
}

// A `Record<Union, …>` key: the literal's contextual type has the property, and no declaration writes it.
function* isRecordKey(world: NativeWorld, literal: ObjectLiteralExpression, text: string): APIRequestGenerator<boolean> {
  const type = yield* world.checker.getContextualType.gen(literal);
  const property = type === undefined ? undefined : yield* propertyNamed(world.checker, type, text);
  return property !== undefined && property.declarations.length === 0;
}

// Literals and object keys that carry a member's text, outside the tuples themselves, with the nodes the other facts
// start from: switches, lib key selections and type guards.
interface FirstWalk {
  readonly literals: readonly UnionLiteral[];
  readonly switches: readonly Node[];
  readonly selections: readonly Node[];
  readonly guards: readonly Node[];
}

// A switch, a lib key selection or a type guard, kept for the facts read from it after the walk.
function startSite(node: Node, into: { readonly switches: Node[]; readonly selections: Node[]; readonly guards: Node[] }): void {
  if (isSwitchStatement(node)) {
    into.switches.push(node);
  } else if (isTypeReferenceNode(node) && isIdentifier(node.typeName) && isKeyTypeName(node.typeName.text)) {
    into.selections.push(node.typeName);
  } else if (isTypePredicateNode(node)) {
    into.guards.push(node);
  }
}

interface Found {
  readonly node: Identifier | StringLiteral;
  readonly site: Site;
}

function* literalSites(world: NativeWorld, local: readonly UnionTuple[], nodes: UnionNodes): APIRequestGenerator<FirstWalk> {
  const texts = new Set(local.flatMap((tuple) => tuple.members.map((member) => member.text)));
  const own = new Set(local.flatMap((tuple) => tuple.members.map((member) => nodeKey(member.element))));
  const keys: (Found & { readonly literal: ObjectLiteralExpression })[] = [];
  const values: (Found & { readonly node: StringLiteral; readonly role: LiteralRole })[] = [];
  const { switches, selections, guards } = nodes;
  const named = inWalkOrder<Identifier | StringLiteral>(
    nodes.keyNames.filter(({ node }) => texts.has(node.text)),
    nodes.strings.filter(({ node }) => texts.has(node.text)),
  );
  for (const node of named) {
    if (own.has(nodeKey(node))) {
      continue;
    }
    const site = world.siteOf(node);
    const literal = keyedLiteral(node);
    if (literal !== null) {
      keys.push({ node, site, literal });
    } else if (isStringLiteral(node)) {
      values.push({ node, site, role: literalRole(node, libraryNames(world)) });
    }
  }
  const holds = yield* allOf([
    ...values.map(({ node, role }) => (role === "type" || role === "module" ? holdsText(undefined, node.text) : slotHolds(world, node, role))),
    ...keys.map(({ node, literal }) => isRecordKey(world, literal, node.text)),
  ]);
  const found: (Omit<UnionLiteral, "origins"> & { readonly nested: boolean })[] = [
    ...values.map(({ node, site, role }, index) => {
      const depth = role === "construct" ? constantDepth(node) : null;
      return { node, site, text: node.text, role, holds: holds[index] === true || depth !== null, nested: depth === "nested" };
    }),
    ...keys.map(({ node, site }, index) => ({
      node,
      site,
      text: node.text,
      role: "record-key" as const,
      holds: holds[values.length + index] === true,
      nested: false,
    })),
  ];
  // Only a slot that holds the text can build or name a member, so only those are asked which tuples they derive from.
  const asked = found.filter((literal) => literal.holds);
  const origins = yield* allOf(asked.map((literal) => slotOrigins(world, literal.node, literal.role)));
  const originsAt = new Map(asked.map((literal, index) => [nodeKey(literal.node), origins[index] ?? null]));
  // A literal deep in a constant's object reaches its slot only through a read of its own property; when no slot can be
  // read it holds nothing there.
  const literals = found.map(({ nested, ...literal }) => {
    const at = originsAt.get(nodeKey(literal.node)) ?? null;
    return { ...literal, holds: literal.holds && !(nested && at === null), origins: at };
  });
  return { literals, switches, selections, guards };
}

// Member reads named by one of `names`: `x.name` and `x["name"]`, each by its name.
function memberReads(nodes: UnionNodes, names: ReadonlySet<string>): readonly (Identifier | StringLiteral)[] {
  const accessed = nodes.names.filter(({ node }) => names.has(node.text) && isPropertyAccessExpression(node.parent) && sameNode(node.parent.name, node));
  const keyed = nodes.strings.filter(
    ({ node }) => names.has(node.text) && isElementAccessExpression(node.parent) && sameNode(node.parent.argumentExpression, node),
  );
  return inWalkOrder<Identifier | StringLiteral>(accessed, keyed);
}

/** A switch label handed on into a slot: it builds the member there only when production builds it in `via`, the
 *  vocabulary of the switched value, since a switch over a value already typed by the tuple produces nothing. */
interface PassedOn extends Construction {
  readonly via: Spelled;
}

/** What the walk adds beyond its literals: values fed into a tuple's slot from a property whose literal types re-spell
 *  members, constructions no literal in the slot spells, the tuples used as key lists, and the tuples a type guard
 *  narrows raw input into. */
interface Facts {
  readonly first: FirstWalk;
  readonly feeds: readonly Spelled[];
  readonly constructions: readonly Construction[];
  readonly passThroughs: readonly PassedOn[];
  readonly keyLists: ReadonlySet<string>;
  /** Each tuple a type guard narrows raw input into, with the guards. */
  readonly guarded: ReadonlyMap<string, readonly Node[]>;
}

interface RespelledProperty {
  readonly name: string;
  /** The literal types its annotation writes, each node key to its text. */
  readonly literals: Map<string, string>;
}

const siteText = (site: Site): string => `${site.file}:${String(site.position)}`;

// The properties a type-position literal annotates, by the site of the property's name.
function respelledProperties(world: NativeWorld, literals: readonly UnionLiteral[]): ReadonlyMap<string, RespelledProperty> {
  const properties = new Map<string, RespelledProperty>();
  for (const literal of literals.filter((candidate) => candidate.role === "type")) {
    const property = respelledProperty(world, literal.node);
    if (property !== null) {
      const held = properties.get(siteText(property.site)) ?? { name: property.name, literals: new Map<string, string>() };
      held.literals.set(nodeKey(literal.node), literal.text);
      properties.set(siteText(property.site), held);
    }
  }
  return properties;
}

function* readFacts(world: NativeWorld, local: readonly UnionTuple[], nodes: UnionNodes): APIRequestGenerator<Facts> {
  const first = yield* literalSites(world, local, nodes);
  const texts = new Set(local.flatMap((tuple) => tuple.members.map((member) => member.text)));
  const properties = respelledProperties(world, first.literals);
  const recordKeys = new Map(
    first.literals
      .filter((literal) => literal.role === "record-key" && literal.holds && literal.origins !== null)
      .map((literal) => [siteText(literal.site), literal]),
  );
  // a read matters only where it names a respelled property or a record key: a read's declared site carries its name
  const reads = memberReads(nodes, new Set([...[...properties.values()].map(({ name }) => name), ...[...recordKeys.values()].map(({ text }) => text)]));
  const declared = yield* allOf(reads.map((read) => declaredSites(world, read)));
  const fed: { readonly read: Node; readonly literals: ReadonlyMap<string, string> }[] = [];
  const constructions: Construction[] = [];
  for (const [at, read] of reads.entries()) {
    const sites = (declared[at] ?? []).map(siteText);
    const respelled = new Map(sites.flatMap((key) => [...(properties.get(key)?.literals ?? [])]));
    if (respelled.size > 0) {
      fed.push({ read, literals: respelled });
    }
    // A read of a `Record<Tuple, …>` entry by name uses the member its key names.
    for (const key of sites.flatMap((site) => recordKeys.get(site) ?? [])) {
      constructions.push({ text: key.text, origins: key.origins });
    }
  }
  const fedOrigins = yield* allOf(fed.map(({ read }) => valueSlotOrigins(world, read)));
  const feeds = fed.flatMap(({ literals }, at) => {
    const origins = fedOrigins[at];
    return origins === undefined || origins === null ? [] : [{ tuples: origins.tuples, literals }];
  });
  const passThroughs = [...(yield* passThroughsOf(world, first.switches, texts)), ...(yield* crossingsOf(world, texts, nodes))];
  const keyLists = new Set((yield* allOf(first.selections.map((node) => keyListTuples(world, node)))).flatMap((keys) => [...keys]));
  return { first, feeds, constructions, passThroughs, keyLists, guarded: yield* guardedTuples(world, first.guards) };
}

// The switch labels each clause hands on into a slot, with the vocabulary of the switched value.
function* passThroughsOf(world: NativeWorld, switches: readonly Node[], texts: ReadonlySet<string>): APIRequestGenerator<readonly PassedOn[]> {
  const passed = switches.flatMap((node) => switchPassThroughs(node));
  const passedOrigins = yield* allOf(passed.map(({ value }) => valueSlotOrigins(world, value)));
  const subjects = yield* allOf(passed.map(({ subject }) => subjectOrigins(world, subject)));
  const passThroughs: PassedOn[] = [];
  for (const [at, { labels }] of passed.entries()) {
    const origins = passedOrigins[at];
    const via = subjects[at];
    if (origins !== undefined && origins !== null && via !== undefined && via !== null) {
      passThroughs.push(...labels.filter((label) => texts.has(label)).map((text) => ({ text, origins, via })));
    }
  }
  return passThroughs;
}

// Whether a value expression hands its value on into a slot: an argument, a property's value, a return, a binding's
// initializer or a JSX expression.
function handsOn(value: Node): boolean {
  const { parent } = value;
  return (
    (isCallExpression(parent) && parent.arguments.some((argument) => sameNode(argument, value))) ||
    (isPropertyAssignment(parent) && sameNode(parent.initializer, value)) ||
    (isReturnStatement(parent) && sameNode(parent.expression, value)) ||
    (isArrowFunction(parent) && sameNode(parent.body, value)) ||
    (isVariableDeclaration(parent) && sameNode(parent.initializer, value)) ||
    (isJsxExpression(parent) && sameNode(parent.expression, value))
  );
}

// The texts of a value's type when it is a union of the tuples' texts.
function* textTyped(type: Type, texts: ReadonlySet<string>): APIRequestGenerator<readonly string[]> {
  const arms = yield* constituents(type);
  const named = arms.filter((arm) => !(hasFlag(arm.flags, TypeFlags.Undefined) || hasFlag(arm.flags, TypeFlags.Null)));
  const literals = named.flatMap((arm) => (arm.isStringLiteralType() && texts.has(arm.value) ? [arm.value] : []));
  return literals.length === named.length ? literals : [];
}

// A value typed by one tuple handed into another tuple's slot: each text of its type is a label handed on in the
// vocabulary of the value's declaration, so it builds the slot's member only where production builds it there. A value
// typed by the slot's own tuple builds nothing new, since the vocabulary is the slot's own.
function* crossingsOf(world: NativeWorld, texts: ReadonlySet<string>, nodes: UnionNodes): APIRequestGenerator<readonly PassedOn[]> {
  const reads = nodes.nameKinds.flatMap((name) => {
    if (name.kind === "accessed") {
      return handsOn(name.node.parent) ? [name.node] : [];
    }
    return name.kind === "plain" && handsOn(name.node) ? [name.node] : [];
  });
  const values = reads.map((read) => (isPropertyAccessExpression(read.parent) && sameNode(read.parent.name, read) ? read.parent : read));
  const typed = yield* allOf((yield* typesAtOf(world, values)).map((type) => textTyped(type, texts)));
  const crossing = reads.flatMap((read, at) => ((typed[at] ?? []).length > 0 ? [{ read, labels: typed[at] ?? [] }] : []));
  const slots = yield* allOf(crossing.map(({ read }) => valueSlotOrigins(world, read)));
  const vocabularies = yield* allOf(crossing.map(({ read }) => subjectOrigins(world, read)));
  return crossing.flatMap(({ labels }, at) => {
    const origins = slots[at];
    const via = vocabularies[at];
    return origins === undefined || origins === null || via === undefined || via === null ? [] : labels.map((text) => ({ text, origins, via }));
  });
}

// Each tuple a type guard narrows raw input into, with the guards.
function* guardedTuples(world: NativeWorld, guards: readonly Node[]): APIRequestGenerator<ReadonlyMap<string, readonly Node[]>> {
  const guarded = new Map<string, Node[]>();
  for (const [at, keys] of (yield* allOf(guards.map((node) => predicateTuples(world, node)))).entries()) {
    const guard = guards[at];
    if (guard === undefined) {
      continue;
    }
    for (const key of keys) {
      guarded.getOrInsertComputed(key, () => []).push(guard);
    }
  }
  return guarded;
}

const INSPECTING_USES: ReadonlySet<ValueUse> = new Set<ValueUse>(["type", "test", "parse"]);

// Whether a product reference hands the tuple on (a spread, a map, an index), so it can build any member.
const enumerates = (references: Iterable<Node>, names: LibraryNames): boolean =>
  [...references].some((reference) => !INSPECTING_USES.has(valueUse(reference, names)));

// Where one type use of a tuple's members sits: the key set of a product mapped type, the whole body of a plain alias,
// whose own uses decide, or anywhere else. A `Record` key is anywhere else: a table keyed by a vocabulary keeps the
// vocabulary judged, so a key no value builds and no read names stays a row. A mapped type hands its keys back as values
// through its key parameter in a value slot and through `keyof` of the type, so either keeps the tuple a vocabulary; a
// key set held by a plain alias waits on that alias's `keyof` uses.
type MemberPlace =
  | { readonly to: "key"; readonly lookups: readonly Node[] }
  | { readonly to: "mapped-alias"; readonly alias: Node; readonly lookups: readonly Node[] }
  | { readonly to: "alias"; readonly alias: Node; readonly name: string }
  | { readonly to: "other" };

// A chain of aliases deeper than this decides nothing more: the tuple stays a vocabulary.
const ALIAS_DEPTH = 8;

function outerType(node: Node): Node {
  let at = node;
  while (isParenthesizedTypeNode(at.parent)) {
    at = at.parent;
  }
  return at;
}

// The object types the mapped type's value slot indexes by its key parameter, `Shape[K]`, or `null` when the slot names
// the parameter anywhere else, which hands each key on as a value. A lookup hands no key on only where its object type has
// fixed members, which the checker settles after the walk ({@link fixedMembers}).
function keyLookups(mapped: MappedTypeNode): readonly Node[] | null {
  const { type } = mapped;
  if (type === undefined) {
    return [];
  }
  const parameter = mapped.typeParameter.name.text;
  const lookups: Node[] = [];
  const passesKey = (node: Node): boolean => {
    if (!(isTypeReferenceNode(node) && isIdentifier(node.typeName) && node.typeName.text === parameter)) {
      return false;
    }
    const lookup = outerType(node).parent;
    if (isIndexedAccessTypeNode(lookup) && sameNode(unparenType(lookup.indexType), node)) {
      lookups.push(unparenType(lookup.objectType));
      return false;
    }
    return true;
  };
  // The walk visits below its root, so the slot itself is read first.
  let handedOn = passesKey(type);
  eachDescendant([type], (node) => {
    handedOn = passesKey(node) || handedOn;
  });
  return handedOn ? null : lookups;
}

// Whether a lookup's object type has fixed members none of which is typed by its own key, so indexing it by a tuple
// member reads a declared property's type. An index signature, a non-object type such as a type parameter, and an
// identity mapped type (`{ [P in T]: P }`) hand the key back as a value.
function* fixedMembers(world: NativeWorld, type: Type, texts: readonly string[]): APIRequestGenerator<boolean> {
  if (!(hasFlag(type.flags, TypeFlags.Object) || type.isIntersectionType())) {
    return false;
  }
  if ((yield* world.checker.getIndexInfosOfType.gen(type)).length > 0) {
    return false;
  }
  for (const text of texts) {
    const property = yield* propertyNamed(world.checker, type, text);
    if (property !== undefined && (yield* holdsText(yield* world.checker.getTypeOfSymbol.gen(property), text))) {
      return false;
    }
  }
  return true;
}

// Where a mapped type's keys go once its value slot is read: `keyof` the mapped type itself hands them on, a plain alias
// holding it waits on that alias's `keyof` uses, and any other home keeps them keys.
function mappedPlace(mapped: MappedTypeNode, lookups: readonly Node[]): MemberPlace {
  const at = outerType(mapped);
  const { parent } = at;
  if (isTypeOperatorNode(parent) && parent.operator === SyntaxKind.KeyOfKeyword) {
    return { to: "other" };
  }
  if (isTypeAliasDeclaration(parent) && sameNode(parent.type, at) && parent.typeParameters === undefined) {
    return { to: "mapped-alias", alias: parent, lookups };
  }
  return { to: "key", lookups };
}

function memberPlace(node: Node): MemberPlace {
  const at = outerType(node);
  const { parent } = at;
  if (isTypeParameterDeclaration(parent) && sameNode(parent.constraint, at) && isMappedTypeNode(parent.parent)) {
    const lookups = keyLookups(parent.parent);
    return lookups === null ? { to: "other" } : mappedPlace(parent.parent, lookups);
  }
  if (isTypeAliasDeclaration(parent) && sameNode(parent.type, at) && parent.typeParameters === undefined) {
    return { to: "alias", alias: parent, name: parent.name.text };
  }
  return { to: "other" };
}

// The members `(typeof T)[number]` names, or `null` for any other use of the query (`typeof T` whole, an index by literal).
function membersQuery(query: Node): Node | null {
  const at = outerType(query);
  const { parent } = at;
  return isIndexedAccessTypeNode(parent) && sameNode(unparenType(parent.objectType), query) && parent.indexType.kind === SyntaxKind.NumberKeyword
    ? parent
    : null;
}

interface PendingAlias {
  readonly tuple: string;
  readonly name: string;
}

// Each tuple's type uses as they are placed: the key uses, the tuples another use keeps a vocabulary, and the aliases
// whose own uses decide next.
class KeyTally {
  readonly keyUses = new Set<string>();
  readonly otherUses = new Set<string>();
  aliases = new Map<string, PendingAlias>();
  /** The plain aliases that hold a key-set mapped type, by declaration key, with the tuples whose keys they hold. */
  readonly mappedAliases = new Map<string, Set<string>>();
  /** The object types a key-set mapped type indexes by its key, with the tuple whose keys index them. */
  readonly lookups: { readonly tuple: string; readonly node: Node }[] = [];
  readonly #resolver: Resolver;

  constructor(resolver: Resolver) {
    this.#resolver = resolver;
  }

  place(tuple: string, node: Node | null): void {
    const found: MemberPlace = node === null ? { to: "other" } : memberPlace(node);
    if (found.to === "key") {
      this.keyUses.add(tuple);
      this.lookups.push(...found.lookups.map((lookup) => ({ tuple, node: lookup })));
    } else if (found.to === "mapped-alias") {
      this.keyUses.add(tuple);
      this.lookups.push(...found.lookups.map((lookup) => ({ tuple, node: lookup })));
      const key = this.#resolver.keyOf(found.alias);
      this.mappedAliases.set(key, (this.mappedAliases.get(key) ?? new Set()).add(tuple));
    } else if (found.to === "alias") {
      this.aliases.set(this.#resolver.keyOf(found.alias), { tuple, name: found.name });
    } else {
      this.otherUses.add(tuple);
    }
  }

  keyOnly(): ReadonlySet<string> {
    return new Set([...this.keyUses].filter((tuple) => !this.otherUses.has(tuple)));
  }
}

// One round of aliases: each product type reference that resolves to a pending alias is placed for its tuple.
function* placeAliasUses(world: NativeWorld, resolver: Resolver, tally: KeyTally, typeNames: readonly Identifier[]): APIRequestGenerator<void> {
  const pending = tally.aliases;
  tally.aliases = new Map();
  const spellings = new Set([...pending.values()].map(({ name }) => name));
  const uses = typeNames.filter((name) => spellings.has(name.text));
  const resolved = yield* resolver.declarationsOf(yield* symbolsAtOf(world, uses));
  for (const [at, use] of uses.entries()) {
    for (const alias of (resolved[at] ?? []).flatMap((key) => pending.get(key) ?? [])) {
      tally.place(alias.tuple, use.parent);
    }
  }
}

/** The tuples only a mapped type's key set names: no product value reference, and every type use of their members,
 *  followed through the plain aliases that hold them, is the key set of a product mapped type (`{ [K in T]: … }`). Such
 *  a tuple lists property keys of a type, as a `Pick` key list does: no value of the tuple's type is ever built. */
function* keyOnlyTuples(world: NativeWorld, resolver: Resolver, local: readonly UnionTuple[], nodes: UnionNodes): APIRequestGenerator<ReadonlySet<string>> {
  const candidates = local.filter((tuple) => tuple.references.length === 0);
  const homes = new Map(candidates.map((tuple) => [resolver.keyOf(tuple.nameNode.parent), tuple.key]));
  const names = new Set(candidates.map((tuple) => tuple.name));
  const queries = nodes.queries.filter((name) => names.has(name.text));
  const { typeNames, keyofNames } = nodes;
  const tally = new KeyTally(resolver);
  const declared = yield* resolver.declarationsOf(yield* symbolsAtOf(world, queries));
  for (const [at, query] of queries.entries()) {
    for (const tuple of (declared[at] ?? []).flatMap((key) => homes.get(key) ?? [])) {
      tally.place(tuple, membersQuery(query.parent));
    }
  }
  for (let depth = 0; depth < ALIAS_DEPTH && tally.aliases.size > 0; depth += 1) {
    yield* placeAliasUses(world, resolver, tally, typeNames);
  }
  for (const { tuple } of tally.aliases.values()) {
    tally.otherUses.add(tuple);
  }
  // `keyof` an alias that holds a key-set mapped type hands its keys on as values.
  const mappedKeyofs = tally.mappedAliases.size === 0 ? [] : yield* resolver.declarationsOf(yield* symbolsAtOf(world, keyofNames));
  for (const tuple of mappedKeyofs.flat().flatMap((key) => [...(tally.mappedAliases.get(key) ?? [])])) {
    tally.otherUses.add(tuple);
  }
  // A lookup whose object type hands the key back keeps the tuple a vocabulary.
  const texts = new Map(local.map((tuple) => [tuple.key, tuple.members.map(({ text }) => text)]));
  const typed = yield* typedAtOf(world, tally.lookups, ({ node }) => node);
  const fixed = yield* allOf(typed.map(({ item, type }) => fixedMembers(world, type, texts.get(item.tuple) ?? [])));
  for (const [at, { item }] of typed.entries()) {
    if (fixed[at] !== true) {
      tally.otherUses.add(item.tuple);
    }
  }
  return tally.keyOnly();
}

interface TupleEntry {
  readonly tuple: UnionTuple;
  readonly satisfied: Spelled;
}

// Each tuple's parents: the tuples its `satisfies` spelling reaches that hold every one of its members. The member test
// is what makes a reached tuple a parent, since a `keyof` or an indexed access reaches tuples of another vocabulary.
function subsetLineages(entries: ReadonlyMap<string, TupleEntry>): ReadonlyMap<string, readonly string[]> {
  const texts = new Map([...entries].map(([key, { tuple }]) => [key, new Set(tuple.members.map((member) => member.text))]));
  const lineages = new Map<string, readonly string[]>();
  for (const [key, { tuple, satisfied }] of entries) {
    const parents = [...satisfied.tuples].filter((parent) => parent !== key && tuple.members.every((member) => texts.get(parent)?.has(member.text) === true));
    if (parents.length > 0) {
      lineages.set(key, parents.sort());
    }
  }
  return lineages;
}

type Respellings = ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>;

// Each tuple's linked literal types, by member text: the ones the type it `satisfies` writes, and the ones a property
// writes whose value production feeds into the tuple's slot.
function respellings(entries: ReadonlyMap<string, TupleEntry>, feeds: readonly Spelled[]): Respellings {
  const found = new Map<string, Map<string, Set<string>>>();
  const link = (key: string, literals: ReadonlyMap<string, string>): void => {
    const members = new Set(entries.get(key)?.tuple.members.map((member) => member.text));
    const byText = found.get(key) ?? new Map<string, Set<string>>();
    for (const [site, text] of literals) {
      if (members.has(text)) {
        byText.set(text, new Set([...(byText.get(text) ?? []), site]));
      }
    }
    found.set(key, byText);
  };
  for (const [key, { satisfied }] of entries) {
    link(key, satisfied.literals);
  }
  for (const feed of feeds) {
    for (const key of feed.tuples) {
      link(key, feed.literals);
    }
  }
  return found;
}

// A subset tuple production enumerates hands each of its members to its parents' slots.
function enumeratedSubsets(
  entries: ReadonlyMap<string, TupleEntry>,
  enumerated: ReadonlySet<string>,
  subsets: ReadonlyMap<string, readonly string[]>,
): readonly Construction[] {
  return [...enumerated].flatMap((key) => {
    const parents = subsets.get(key) ?? [];
    const origins: Spelled = { tuples: new Set(parents), literals: new Map() };
    return parents.length === 0 ? [] : (entries.get(key)?.tuple.members ?? []).map((member) => ({ text: member.text, origins }));
  });
}

// The reading of the product files, and each member's vocabulary: its tuple's lineage and linked literal types.
interface Reading {
  readonly facts: Facts;
  readonly entries: ReadonlyMap<string, TupleEntry>;
  readonly subsets: ReadonlyMap<string, readonly string[]>;
  readonly ownEnumerated: ReadonlySet<string>;
  readonly lineage: (tuple: UnionTuple) => readonly string[];
  readonly vocabulary: (tuple: UnionTuple, text: string) => Vocabulary;
  readonly built: Built;
  /** The tuples only a product mapped type's key set names. */
  readonly keyOnly: ReadonlySet<string>;
}

// One reading per world, made once: the unions lens and the codes lens read the same tuples off one session, and the
// first to ask makes the reading while the other waits for it.
const READINGS = new WeakMap<NativeWorld, Flight<Reading>>();

function readTuples(world: NativeWorld, log: GraphLog, nodes: UnionNodes | null, resolver: Resolver): APIRequestGenerator<Reading> {
  return READINGS.getOrInsertComputed(world, () => new Flight(() => readTuplesOf(world, log, nodes ?? walkedAlone(world), resolver))).join();
}

function* readTuplesOf(world: NativeWorld, log: GraphLog, nodes: UnionNodes, resolver: Resolver): APIRequestGenerator<Reading> {
  const local = yield* tuples(world, resolver, nodes);
  const facts = yield* readFacts(world, local, nodes);
  const satisfied = yield* allOf(local.map((tuple) => satisfiedOrigins(world, tuple.nameNode)));
  const entries = new Map(local.map((tuple, at) => [tuple.key, { tuple, satisfied: satisfied[at] ?? NOTHING_SPELLED }]));
  log(`unions: ${String(local.length)} tuples`);
  const subsets = subsetLineages(entries);
  const respelled = respellings(entries, facts.feeds);
  const lineage = (tuple: UnionTuple): readonly string[] => [tuple.key, ...(subsets.get(tuple.key) ?? [])];
  const vocabulary = (tuple: UnionTuple, text: string): Vocabulary => {
    const keys = lineage(tuple);
    return { lineage: keys, respelled: new Set(keys.flatMap((key) => [...(respelled.get(key)?.get(text) ?? [])])) };
  };
  const names = libraryNames(world);
  const ownEnumerated = new Set(local.filter((tuple) => enumerates(tuple.references, names)).map((tuple) => tuple.key));
  const produced = [
    ...facts.first.literals.filter((site) => site.role === "construct" && site.holds),
    ...facts.constructions,
    ...(yield* elementConstructions(world, resolver, local, nodes)),
    ...enumeratedSubsets(entries, ownEnumerated, subsets),
  ];
  const producedBuilt = builtInto(produced);
  // A switch label handed on builds the member only when production already builds it in the switched value's vocabulary.
  const viaVocabulary = (via: Spelled, text: string): Vocabulary => {
    const keys = [...via.tuples].flatMap((key) => [key, ...(subsets.get(key) ?? [])]);
    const spelled = [...via.literals].filter(([, literal]) => literal === text).map(([site]) => site);
    return { lineage: keys, respelled: new Set([...spelled, ...keys.flatMap((key) => [...(respelled.get(key)?.get(text) ?? [])])]) };
  };
  const passedOn = facts.passThroughs.filter(({ text, via }) => buildsMember(producedBuilt, viaVocabulary(via, text), text));
  return {
    facts,
    entries,
    subsets,
    ownEnumerated,
    lineage,
    vocabulary,
    built: builtInto([...produced, ...passedOn]),
    keyOnly: yield* keyOnlyTuples(world, resolver, local, nodes),
  };
}

/** The tuples of a graph session's program, for a scan built on this one: every tuple and its references, every
 *  literal and key site, whether a site's slot is a member's vocabulary, and whether production builds a member. */
export interface UnionReading {
  readonly tuples: readonly UnionTuple[];
  readonly literals: readonly UnionLiteral[];
  /** Whether the literal site holds a member of `tuple` in a slot of that member's vocabulary. */
  readonly names: (literal: UnionLiteral, tuple: UnionTuple) => boolean;
  /** Whether a production literal builds the member `text` of `tuple` into a slot of its vocabulary. */
  readonly builds: (tuple: UnionTuple, text: string) => boolean;
  /** Whether a product reference hands a tuple on, so it can build any member. */
  readonly enumerates: (references: Iterable<Node>) => boolean;
}

/** Read the tuples of the session's merged program, from the {@link UNIONS_WALK} its session rode, or a walk of its own. */
export function* readUnionsOnGraph(world: NativeWorld, log: GraphLog, nodes: UnionNodes | null, resolver: Resolver): APIRequestGenerator<UnionReading> {
  const { facts, entries, vocabulary, built } = yield* readTuples(world, log, nodes, resolver);
  return {
    tuples: [...entries.values()].map(({ tuple }) => tuple),
    literals: facts.first.literals,
    names: (literal, tuple) =>
      literal.holds && tuple.members.some((member) => member.text === literal.text) && belongsTo(literal.origins, vocabulary(tuple, literal.text)),
    builds: (tuple, text) => buildsMember(built, vocabulary(tuple, text), text),
    enumerates: (references) => enumerates(references, libraryNames(world)),
  };
}

/** The string-union members nothing builds in the session's merged program, read from the {@link UNIONS_WALK} its
 *  session rode, or a walk of its own. */
export function* scanUnionsOnGraph(
  world: NativeWorld,
  options: UnionsOptions,
  nodes: UnionNodes | null,
  resolver: Resolver,
): APIRequestGenerator<UnionsReport> {
  const { facts, entries, subsets, ownEnumerated, lineage, vocabulary, built, keyOnly } = yield* readTuples(world, options.log, nodes, resolver);
  const all = [...entries.values()].map(({ tuple }) => tuple);
  // A subset of an enumerated tuple holds members production may build by enumerating the parent.
  const enumerated = all.filter((tuple) => lineage(tuple).some((key) => ownEnumerated.has(key))).map((tuple) => tuple.key);
  const enumeratedKeys = new Set(enumerated);
  const keyLists = [...new Set([...facts.keyLists, ...keyOnly])].filter((key) => entries.has(key) && !enumeratedKeys.has(key)).sort();
  const published = all.filter((tuple) => publishingEntry(tuple.site.file) !== null && !enumeratedKeys.has(tuple.key)).map((tuple) => tuple.key);
  const listed = new Set([...enumerated, ...keyLists, ...published]);
  const judged = all.filter((tuple) => !listed.has(tuple.key));
  const literalsByText = Map.groupBy(facts.first.literals, (site) => site.text);
  const located = (site: Site, node: Node): string => `${site.file}:${String(lineOf(node))}`;
  const referencesOf = new Map(all.map((tuple) => [tuple.key, tuple.references]));
  // Where outside input enters a tuple: each production z.enum or membership test on its references, and each guard.
  const narrowings = (key: string): readonly string[] => [
    ...(referencesOf.get(key) ?? []).flatMap((reference) => {
      const use = valueUse(reference, libraryNames(world));
      return use === "parse" || use === "test" ? [`${NARROWING_OF_USE[use]} ${located(world.siteOf(reference), reference)}`] : [];
    }),
    ...(facts.guarded.get(key) ?? []).map((guard) => `${GUARD_NARROWING} ${located(world.siteOf(guard), guard)}`),
  ];
  const findings: UnwiredUnionMember[] = [];
  const parsedSources = new Map<string, readonly string[]>();
  for (const tuple of judged) {
    for (const member of tuple.members.filter((candidate) => !buildsMember(built, vocabulary(tuple, candidate.text), candidate.text))) {
      const key = `${tuple.key}.${member.text}`;
      const members = vocabulary(tuple, member.text);
      const sites = (literalsByText.get(member.text) ?? []).filter((site) => site.holds && belongsTo(site.origins, members));
      const of = (role: UnionLiteral["role"]): readonly string[] => sites.filter((site) => site.role === role).map((site) => located(site.site, site.node));
      const entered = lineage(tuple).flatMap(narrowings);
      if (entered.length > 0) {
        parsedSources.set(key, entered);
      }
      findings.push({
        key,
        kind: entered.length > 0 ? "parsed" : "unbuilt",
        file: tuple.site.file,
        line: member.line,
        home: tuple.name,
        member: member.text,
        cases: of("case"),
        checks: of("compare"),
        keys: of("record-key"),
      });
    }
  }
  // Only an unbuilt member is a row to review; a parsed one reports apart, so a verdict never hides it.
  const split = splitScan(
    findings.filter(({ kind }) => kind === "unbuilt"),
    "unions",
    options,
  );
  return {
    scanned: entries.size,
    enumerated,
    keyLists,
    published,
    subsets: Object.fromEntries([...subsets].sort(([a], [b]) => a.localeCompare(b))),
    ...split,
    parsed: findings.flatMap((row) => (row.kind === "parsed" ? [{ ...row, sources: parsedSources.get(row.key) ?? [] }] : [])),
    limits: UNION_LIMITS,
  };
}
