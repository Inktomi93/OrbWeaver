// `pnpm unwired all --lenses=shapes` as a query over the graph session: named object types in different files with the same members
// that are assignable both ways (a second home for one concept), type aliases that only rename another type, and
// re-exports of re-exports.
//
// - The scan reads the session's one merged program (D357), so a pair is compared once, with every product package in
//   one checker; a client type and a server type of the same shape are now a pair.
// - The report keeps the buckets the per-world scan wrote except `disagreements`: the graph is one engine, so no second
//   engine can disagree with it.
// - Only product source (worlds.ts `isProduction`) declares a home. Shapes judges declarations, never uses, so nothing
//   is credited.
import type {
  ExportSpecifier,
  FunctionTypeNode,
  Identifier,
  InterfaceDeclaration,
  Node,
  TypeAliasDeclaration,
  TypeReferenceNode,
} from "@typescript/native/ast";
import {
  isExportSpecifier,
  isFunctionTypeNode,
  isIdentifier,
  isIndexedAccessTypeNode,
  isInterfaceDeclaration,
  isModuleDeclaration,
  isQualifiedName,
  isSourceFile,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isTypeQueryNode,
  isTypeReferenceNode,
  SyntaxKind,
} from "@typescript/native/ast";
import type { APIRequestGenerator, Symbol as NativeSymbol, NodeHandle, Type } from "@typescript/native/sync";
import { all, SignatureKind, SymbolFlags, TypeFlags } from "@typescript/native/sync";
import type { Site } from "../classify.ts";
import type { DeliberateMark, Ledger, LedgerSplit, RowSide } from "../ledger.ts";
import { distinctPairs, splitRows } from "../ledger.ts";
import type { NativeWorld } from "../native.ts";
import { aliasTarget, declarationKeys, hasFlag, lineOf, resolvedSymbol } from "../native.ts";
import { isProduction } from "../worlds.ts";
import type { ScopeCensus } from "./back-edges.ts";
import { backEdgesPass } from "./back-edges.ts";
import type { ComposeEdges } from "./compose-edges.ts";
import { composeEdgesPass } from "./compose-edges.ts";
import type { FunctionsCensus } from "./functions.ts";
import { functionsPass } from "./functions.ts";
import { DRIZZLE_PACKAGE, ZOD_PACKAGE } from "./library-names.ts";
import type { PortsCensus } from "./ports.ts";
import { portsPass } from "./ports.ts";
import { allOf, symbolsAtOf } from "./resolve.ts";
import type { LensVisitor } from "./walk.ts";
import { LensWalk, walkVisitors } from "./walk.ts";

const SHAPE_KINDS = ["restated", "synonym", "reexport-chain", "renamed-reexport"] as const;
/** `restated`: two named object types in different files with the same members, each assignable to the other.
 *  `synonym`: an alias that is a bare reference to another type. `reexport-chain`: an export that re-exports a
 *  re-export from another file. `renamed-reexport`: an export that gives a symbol a second name. */
type ShapeKind = (typeof SHAPE_KINDS)[number];

interface UnwiredShape {
  readonly key: string;
  readonly file: string;
  readonly line: number;
  /** The type, alias or export name. */
  readonly home: string;
  /** The other type, the aliased type, or the original export it reaches. */
  readonly member: string;
  readonly kind: ShapeKind;
  /** Where `member` lives (`file:line` for a type, the file of each hop for a chain); `external` outside the tree. */
  readonly at: readonly string[];
  /** A verb's `…Params` in a domain's `contract/params.ts` or `…Result` in its `contract/results.ts` (both sides of a
   *  restated pair), the per-verb names Core-0 §4 keeps. */
  readonly perVerb: boolean;
  /** Both sides are the params of an injected op two server domains read, or a base of such params: D367 keeps each in
   *  contracts as the one home of its own op's shape, so two ops whose params coincide are no second home. */
  readonly opParams: boolean;
}

export interface ShapesReport {
  readonly scanned: number;
  readonly unwired: readonly UnwiredShape[];
  readonly deliberate: readonly (UnwiredShape & DeliberateMark)[];
  /** Rows the review ledger gives a verdict, with it. */
  readonly judged: LedgerSplit<UnwiredShape>["judged"];
  /** Verdicts whose item closed while their row still reports. */
  readonly rejudge: LedgerSplit<UnwiredShape>["rejudge"];
  /** Restated pairs the ledger's `ports` family judges two concepts (a `distinct` entry under the pair's key): no review
   *  work. */
  readonly distinct: readonly UnwiredShape[];
  /** The walk the function census read its usage from. */
  readonly functionsScope: FunctionsCensus["scope"];
  /** Every exported contracts function, its consumers and its home (./functions.ts). */
  readonly functions: FunctionsCensus["functions"];
  /** The keyed plan of the functions the census can place in a file, for `move-declarations`. */
  readonly functionPlan: FunctionsCensus["plan"];
  /** The compose files the edge census read. */
  readonly composeScope: ComposeEdges["scope"];
  /** Every op compose hands between two server domains, with its tier pair and verdict (./compose-edges.ts). */
  readonly composeEdges: ComposeEdges["edges"];
  /** Every server-to-server type in contracts and its ports-tier file (./ports.ts). */
  readonly ports: PortsCensus["rows"];
  /** The keyed plan of the port types the census places in a file, for `move-declarations`. */
  readonly portPlan: PortsCensus["plan"];
  /** The contracts types D367 credits as an injected op's one params home, which the ports tier retires (5183). */
  readonly opParamsCredits: number;
  /** Each ruled folder scope's import edges up its order and the plan that moves what they carry (./back-edges.ts). */
  readonly backEdges: readonly ScopeCensus[];
  readonly limits: readonly string[];
}

/** What the shapes scan cannot see, printed with every run. */
const SHAPE_LIMITS: readonly string[] = [
  "Only product source (packages/*/src) declares a home: a test or tooling type is never paired. Every product package shares the one merged program, so a client type and a server type of the same shape are paired.",
  'A generic type, a callable type and a type with fewer than two in-tree members hold no home, so their restatements are not reported. A member a library or a `declare module "name"` shim declares is not in-tree.',
  "A declaration whose text after its own name names the other type counts as derived from it, so a restatement that also mentions its twin by name is missed.",
  "A computed form (Pick, Omit, an indexed access, a mapped or conditional type) is derived, never a second home, even where it re-spells the same members.",
  "A re-export chain starts at an export specifier: an `export *` declaration names none, so a chain whose outer hop is `export *` is not reported, and a library's own re-exports are not chains.",
  "A shape read only inside a string (a JSON scenario, a template) or reached through a string-addressed registry is outside this scan: it compares declarations, not uses.",
];

// Below two members a matching shape is a coincidence, `{ id }` across a dozen verbs.
const MIN_MEMBERS = 2;
// Core-0 §4's per-verb homes: a domain contract's params.ts holds every verb's *Params and its results.ts every verb's
// *Result. The law names them by file and type name; no checker fact marks a verb.
const PER_VERB_HOMES = [
  { name: /.Params$/u, file: /^packages\/server\/src\/domain\/[^/]+\/contract\/params\.ts$/u },
  { name: /.Result$/u, file: /^packages\/server\/src\/domain\/[^/]+\/contract\/results\.ts$/u },
] as const;
const isPerVerb = (name: string, file: string): boolean => PER_VERB_HOMES.some((home) => home.name.test(name) && home.file.test(file));
// The label the per-verb ruling excuses its rows under, beside the ledger's covers.
const PER_VERB_ENTRY = "per-verb restatement";
const PER_VERB_REASON = "docs/law/Core-0-Architecture-and-Structure.md §4: every verb keeps its own *Params and *Result";
const OP_PARAMS_ENTRY = "injected-op params";
const OP_PARAMS_REASON = "D367: each side is the one contracts home of its injected op's params";
// Type operators whose result is computed from a schema or a value, so the type is the schema's own shape, by the
// package that declares them (`null` for the platform's): a local `ReturnType` or a `z` namespace of our own computes
// nothing.
const PLATFORM_OPERATOR: null = null;
const INFERRED: ReadonlyMap<string, string | null> = new Map([
  ["infer", ZOD_PACKAGE],
  ["input", ZOD_PACKAGE],
  ["output", ZOD_PACKAGE],
  ["ReturnType", PLATFORM_OPERATOR],
  ["Awaited", PLATFORM_OPERATOR],
  ["Parameters", PLATFORM_OPERATOR],
  ["InferSelectModel", DRIZZLE_PACKAGE],
  ["InferInsertModel", DRIZZLE_PACKAGE],
]);

// The name a type reference resolves by: `infer` in `z.infer`.
const operatorName = (typeName: Node): Node => (isQualifiedName(typeName) ? typeName.right : typeName);

// Whether a type reference's name resolves to one of the INFERRED operators, declared where the table says.
function* isInferring(world: NativeWorld, typeName: Node): APIRequestGenerator<boolean> {
  const name = operatorName(typeName);
  const expected = isIdentifier(name) ? INFERRED.get(name.text) : undefined;
  const symbol = expected === undefined ? undefined : yield* resolvedSymbol(world, name);
  const declarations = symbol === undefined || symbol.name !== (isIdentifier(name) ? name.text : "") ? [] : symbol.declarations;
  if (declarations.length === 0) {
    return false;
  }
  if (expected === PLATFORM_OPERATOR) {
    return (yield* all(...declarations.map((handle) => world.isDefaultLibrary(handle)))).every(Boolean);
  }
  return (yield* all(...declarations.map((handle) => world.packageOf(handle)))).every((pkg) => pkg === expected);
}

// The type reference names a declaration's form depends on: its type's, and its first type argument's.
function operatorNames(node: Named): readonly Node[] {
  const { type } = node as { readonly type?: Node };
  if (type === undefined || !isTypeReferenceNode(type)) {
    return [];
  }
  const [operand] = type.typeArguments ?? [];
  return [type.typeName, ...(operand !== undefined && isTypeReferenceNode(operand) ? [operand.typeName] : [])];
}

const FORMS = ["literal", "inferred", "derived", "synonym"] as const;
/** How a named type is written: its own members, computed from a schema or value, computed from another named type,
 *  or a bare reference to one. Only `literal` and `inferred` types hold a home of their own. */
type Form = (typeof FORMS)[number];

type Named = (InterfaceDeclaration | TypeAliasDeclaration) & { readonly name: Identifier };

function formOf(node: Named, inferring: (typeName: Node) => boolean): Form {
  if (isInterfaceDeclaration(node) || isTypeLiteralNode(node.type)) {
    return "literal";
  }
  const { type } = node;
  if (isTypeReferenceNode(type) && type.typeArguments === undefined) {
    return "synonym";
  }
  return computedForm(type, inferring);
}

// `typeof value` and an operator over it read a value's own shape; `(typeof value)["key"]` does too, while
// `Router["listRules"][number]` and `Awaited<ReturnType<Service["bounds"]>>` read another named type's.
function computedForm(type: Node, inferring: (typeName: Node) => boolean): Form {
  if (isTypeQueryNode(type)) {
    return "inferred";
  }
  if (isIndexedAccessTypeNode(type)) {
    let object = type.objectType;
    while (isIndexedAccessTypeNode(object)) {
      object = object.objectType;
    }
    return isTypeQueryNode(object) ? "inferred" : "derived";
  }
  if (!(isTypeReferenceNode(type) && inferring(type.typeName))) {
    return "derived";
  }
  const [operand] = type.typeArguments ?? [];
  return operand !== undefined && (isIndexedAccessTypeNode(operand) || (isTypeReferenceNode(operand) && inferring(operand.typeName)))
    ? computedForm(operand, inferring)
    : "inferred";
}

interface Declared {
  readonly node: Named;
  readonly site: Site;
  readonly line: number;
  readonly form: Form;
}

// A contracts op: a function type alias, with its file.
interface Op {
  readonly file: string;
  readonly node: TypeAliasDeclaration & { readonly type: FunctionTypeNode };
}

/** What the shapes scan keeps from the walk of the product files, in walk order. */
export interface ShapeNodes {
  /** Named types without type parameters. */
  readonly named: readonly Named[];
  readonly specifiers: readonly ExportSpecifier[];
  readonly ops: readonly Op[];
  /** A server domain's type references by a bare name, which may read an op. */
  readonly domainReads: readonly { readonly name: Identifier; readonly domain: string }[];
}

function shapesVisitor(): LensVisitor<ShapeNodes> {
  const into = { named: [] as Named[], specifiers: [] as ExportSpecifier[], ops: [] as Op[], domainReads: [] as ShapeNodes["domainReads"][number][] };
  // `contracts` is the file when it holds contracts ops, else null
  const keepNamed = (node: InterfaceDeclaration | TypeAliasDeclaration, contracts: string | null): void => {
    if (node.typeParameters === undefined) {
      into.named.push(node);
    }
    if (contracts !== null && isTypeAliasDeclaration(node) && isFunctionTypeNode(node.type)) {
      into.ops.push({ file: contracts, node: node as Op["node"] });
    }
  };
  const visit = (file: string): ((node: Node) => void) => {
    const domain = DOMAIN_FILE.exec(file)?.[1];
    const contracts = file.startsWith(CONTRACTS_FILE);
    return (node) => {
      if (isTypeAliasDeclaration(node) || isInterfaceDeclaration(node)) {
        keepNamed(node, contracts ? file : null);
      } else if (isExportSpecifier(node)) {
        into.specifiers.push(node);
      } else if (domain !== undefined && isTypeReferenceNode(node) && isIdentifier(node.typeName)) {
        into.domainReads.push({ name: node.typeName, domain });
      }
    };
  };
  return {
    enter: (file) => (isProduction(file) ? visit(file) : null),
    done: () => into,
  };
}

/** The shapes scan's one walk of the product files. */
export const SHAPES_WALK = new LensWalk(shapesVisitor);

// The walk run on its own over the world's files, for a scan whose session rode no walk.
function walkedAlone(world: NativeWorld): ShapeNodes {
  const visitor = shapesVisitor();
  walkVisitors(
    world.files.map((source) => ({ file: world.fileOfSource(source), source })),
    [visitor],
  );
  return visitor.done();
}

function* declared(world: NativeWorld, { named }: ShapeNodes): APIRequestGenerator<readonly Declared[]> {
  const asked = named.flatMap(operatorNames);
  const answers = yield* allOf(asked.map((typeName) => isInferring(world, typeName)));
  const inferring = new Set(asked.filter((_, at) => answers[at] === true));
  return named.map((node) => ({ node, site: world.siteOf(node.name), line: lineOf(node.name), form: formOf(node, (typeName) => inferring.has(typeName)) }));
}

// Whether a member declaration is the tree's own: in one of the world's files and outside a `declare module "name"`,
// which types a module the tree does not author, an untyped library's, even where our own .d.ts declares it. A relative
// name augments one of our own files, so its members stay ours.
function* authored(world: NativeWorld, handle: NodeHandle): APIRequestGenerator<boolean> {
  const file = world.fileOf(handle);
  if (file === null) {
    return false;
  }
  if (!declaresModules(world, file)) {
    return true;
  }
  const declaration = yield* handle.resolve.gen();
  for (let at = declaration?.parent; at !== undefined && !isSourceFile(at); at = at.parent) {
    if (isModuleDeclaration(at) && isStringLiteral(at.name) && !at.name.text.startsWith(".")) {
      return false;
    }
  }
  return true;
}

// Whether a file declares a module by name at its top level, `declare module "name"`: only there can a member sit inside one.
const DECLARES_MODULES = new Map<string, boolean>();

const declaresModules = (world: NativeWorld, file: string): boolean =>
  DECLARES_MODULES.getOrInsertComputed(
    file,
    () =>
      world
        .source(file)
        ?.statements.some((statement) => isModuleDeclaration(statement) && isStringLiteral(statement.name) && !statement.name.text.startsWith(".")) ?? true,
  );

// The property itself when one of its declarations is the tree's own.
function* ownProperty(world: NativeWorld, property: NativeSymbol): APIRequestGenerator<NativeSymbol | null> {
  const answers = yield* all(...property.declarations.map((handle) => authored(world, handle)));
  return answers.some(Boolean) ? property : null;
}

// The declared type of a named object type and its member names, or null for anything that is not a plain object.
// Members a library declares do not count toward the minimum: two props types that each wrap a different library
// component with the same props, plus one member of their own, match by the library's shape, not by one concept.
function* shapeOf(world: NativeWorld, node: Named): APIRequestGenerator<Shape | null> {
  const { checker } = world;
  const symbol = yield* checker.getSymbolAtLocation.gen(node.name);
  if (symbol === undefined) {
    return null;
  }
  const type = yield* checker.getDeclaredTypeOfSymbol.gen(symbol);
  if (!hasFlag(type.flags, TypeFlags.Object) || (yield* checker.getSignaturesOfType.gen(type, SignatureKind.Call)).length > 0) {
    return null;
  }
  const properties = yield* checker.getPropertiesOfType.gen(type);
  const own = (yield* all(...properties.map((property) => ownProperty(world, property)))).filter((property) => property !== null);
  const sorted = properties.toSorted((a, b) => a.name.localeCompare(b.name));
  return own.length < MIN_MEMBERS
    ? null
    : { type, names: sorted.map((property) => property.name), sources: sorted.map((property) => declarationKeys(property).toSorted().join(",")) };
}

interface Shape {
  readonly type: Type;
  readonly names: readonly string[];
  /** Each property's declaration keys, in `names` order; empty for a property the checker made with no declaration. */
  readonly sources: readonly string[];
}

// Two types whose every property resolves to the same declarations are two views of one source, as an
// `Awaited<ReturnType<typeof f>>` of a declared return type or two `Pick`s of one base, not two homes. A group holds one
// property-name set, so a side that adds a member of its own differs in that member's declarations and stays a candidate.
const oneSource = (a: Shape, b: Shape): boolean => a.sources.every((source, index) => source !== "" && source === b.sources[index]);

/** One side of a restated pair: its name and place, never its declaration node. */
interface Side {
  readonly site: Site;
  readonly line: number;
  readonly name: string;
  readonly perVerb: boolean;
  /** `file:name`, the key the op-params credit names a declaration by. */
  readonly key: string;
}

const sideOf = (type: Declared): Side => ({
  site: type.site,
  line: type.line,
  name: nameOf(type.node),
  perVerb: isPerVerb(nameOf(type.node), type.site.file),
  key: `${type.site.file}:${type.node.name.text}`,
});

interface Pair {
  readonly key: string;
  readonly first: Side;
  readonly second: Side;
  readonly names: readonly string[];
}

const nameOf = (node: Named): string => node.name.text;
// A declaration's text after its own name, so a twin of the same name in another file is not read as naming it.
const bodyOf = (node: Named): string => node.getText().slice(node.name.end - node.getStart(node.getSourceFile()));
const sideKey = (side: Declared): string => `${side.site.file}:${nameOf(side.node)}`;
// The words a declaration's body spells, read once per declaration: a name is one when no word character touches it.
const BODY_WORDS = new WeakMap<Named, ReadonlySet<string>>();
const WORD = /\w+/gu;
const bodyWords = (node: Named): ReadonlySet<string> => BODY_WORDS.getOrInsertComputed(node, () => new Set(bodyOf(node).match(WORD) ?? []));

// One declaration naming the other derives from it, not a second home.
const linked = (a: Declared, b: Declared): boolean => bodyWords(a.node).has(nameOf(b.node)) || bodyWords(b.node).has(nameOf(a.node));

function* restated(world: NativeWorld, types: readonly Declared[]): APIRequestGenerator<readonly Pair[]> {
  const homes = types.filter((type) => type.form === "literal" || type.form === "inferred");
  const shapes = yield* allOf(homes.map(({ node }) => shapeOf(world, node)));
  const groups = new Map<string, { readonly declared: Declared; readonly shape: Shape }[]>();
  for (const [index, shape] of shapes.entries()) {
    const home = homes[index];
    if (shape !== null && home !== undefined) {
      const key = shape.names.join(",");
      groups.getOrInsertComputed(key, () => []).push({ declared: home, shape });
    }
  }
  const candidates = [...groups.entries()].flatMap(([key, group]) =>
    group.flatMap((a, index) =>
      group
        .slice(index + 1)
        .filter((b) => a.declared.site.file !== b.declared.site.file && !linked(a.declared, b.declared) && !oneSource(a.shape, b.shape))
        // One orientation per pair, so the program's file order never decides which side a row names first.
        .map((b) => ({ ...(sideKey(a.declared) <= sideKey(b.declared) ? { a, b } : { a: b, b: a }), names: key.split(",") })),
    ),
  );
  const { checker } = world;
  const equal = yield* allOf(
    candidates.map(function* ({ a, b }) {
      return (yield* checker.isTypeAssignableTo.gen(a.shape.type, b.shape.type)) && (yield* checker.isTypeAssignableTo.gen(b.shape.type, a.shape.type));
    }),
  );
  return candidates.flatMap(({ a, b, names: members }, index) =>
    equal[index] === true
      ? [
          {
            key: [a.declared, b.declared].map(sideKey).join("="),
            first: sideOf(a.declared),
            second: sideOf(b.declared),
            names: members,
          },
        ]
      : [],
  );
}

type Synonym = Declared & { readonly node: TypeAliasDeclaration & { readonly type: TypeReferenceNode } };

const isSynonym = (type: Declared): type is Synonym => type.form === "synonym" && isTypeAliasDeclaration(type.node) && isTypeReferenceNode(type.node.type);

// Whether the module that declares `node` exports it, under any name. An alias the checker cannot place counts as
// exported, so a resolution gap keeps its row.
function* exportedByModule(world: NativeWorld, node: Named): APIRequestGenerator<boolean> {
  const { checker } = world;
  const own = yield* checker.getSymbolAtLocation.gen(node.name);
  const module = yield* checker.getSymbolAtLocation.gen(node.getSourceFile());
  if (own === undefined || module === undefined) {
    return true;
  }
  const key = declarationKeys(own).join(",");
  for (const symbol of yield* checker.getExportsOfModule.gen(module)) {
    const target = yield* aliasTarget(checker, symbol);
    if (target !== undefined && declarationKeys(target).join(",") === key) {
      return true;
    }
  }
  return false;
}

// A synonym's target: its file, or `external` for a library type. A library type has no home in the tree, so an alias
// its own file keeps private is a local spelling of it, not a second home; an exported one gives the tree a second name.
function* synonyms(world: NativeWorld, types: readonly Declared[]): APIRequestGenerator<readonly UnwiredShape[]> {
  const aliases = types.filter(isSynonym);
  const targets = yield* symbolsAtOf(
    world,
    aliases.map(({ node }) => node.type.typeName),
  );
  const external = aliases.map((_, index) => {
    const handle = targets[index]?.declarations[0];
    return handle !== undefined && world.fileOf(handle) === null;
  });
  const local = aliases.filter((_, index) => external[index] === true);
  const answers = yield* allOf(local.map(({ node }) => exportedByModule(world, node)));
  const localExported = new Map(local.map((alias, index) => [alias, answers[index]] as const));
  return aliases.flatMap((alias, index): UnwiredShape[] => {
    const { node, site, line } = alias;
    const target = targets[index];
    const handle = target?.declarations[0];
    if (target === undefined || handle === undefined || localExported.get(alias) === false) {
      return [];
    }
    const finding: UnwiredShape = {
      key: `${site.file}:${nameOf(node)}`,
      file: site.file,
      line,
      home: nameOf(node),
      member: target.name,
      kind: "synonym",
      at: [world.fileOf(handle) ?? "external"],
      perVerb: isPerVerb(nameOf(node), site.file),
      opParams: false,
    };
    return [finding];
  });
}

interface Hop {
  readonly file: string;
  readonly reexport: boolean;
}

// The alias hops from an export specifier to the symbol it finally names; a symbol seen before ends a cycle. The scan
// judges each hop, so it steps one at a time instead of through aliasTarget (tooling/src/unwired/native.ts).
function* hopsOf(world: NativeWorld, specifier: ExportSpecifier): APIRequestGenerator<{ readonly hops: readonly Hop[]; readonly target: string }> {
  const hops: Hop[] = [];
  const seen = new Set<number>();
  let symbol: NativeSymbol | undefined = yield* world.checker.getSymbolAtLocation.gen(specifier.name);
  while (symbol !== undefined && hasFlag(symbol.flags, SymbolFlags.Alias) && !seen.has(symbol.id)) {
    seen.add(symbol.id);
    const handle = symbol.declarations[0];
    const file = handle === undefined ? null : world.fileOf(handle);
    // A library's own re-exports are not a chain the tree can shorten.
    hops.push({ file: file ?? "external", reexport: file !== null && handle?.kind === SyntaxKind.ExportSpecifier });
    symbol = yield* world.checker.getImmediateAliasedSymbol.gen(symbol);
  }
  return { hops, target: symbol?.name ?? "" };
}

function* reexports(world: NativeWorld, { specifiers }: ShapeNodes): APIRequestGenerator<readonly UnwiredShape[]> {
  const walked = yield* allOf(specifiers.map((specifier) => hopsOf(world, specifier)));
  return specifiers.flatMap((specifier, index): UnwiredShape[] => {
    const walk = walked[index];
    if (walk === undefined) {
      return [];
    }
    const site = world.siteOf(specifier.name);
    const exported = specifier.name.getText();
    const files = [...new Set(walk.hops.filter((hop) => hop.reexport).map((hop) => hop.file))];
    const base = {
      key: `${site.file}:export ${exported}`,
      file: site.file,
      line: lineOf(specifier),
      home: exported,
      member: walk.target,
      at: files,
      perVerb: false,
      opParams: false,
    };
    if (files.length >= 2) {
      return [{ ...base, kind: "reexport-chain" }];
    }
    const renamed = walk.target !== "" && walk.target !== exported && walk.target !== "default";
    return renamed ? [{ ...base, kind: "renamed-reexport" }] : [];
  });
}

// D367: a contracts op, a function type alias, that two server domains read keeps its params in contracts. The credit
// covers each params type the op's parameters name and every base those extend, as `file:name` keys of the types.
const CONTRACTS_FILE = "packages/contracts/src/";
const DOMAIN_FILE = /^packages\/server\/src\/domain\/([^/]+)\//u;
const OP_READERS = 2;

function keyOfSymbol(world: NativeWorld, symbol: NativeSymbol | undefined): string | null {
  const handle = symbol?.declarations[0];
  const file = handle === undefined ? null : world.fileOf(handle);
  return symbol === undefined || file === null ? null : `${file}:${symbol.name}`;
}

// The identifier a heritage clause entry names: its first identifier child, since the native tree reads an entry as a
// type reference with no `expression`.
function baseIdentifier(entry: Node): readonly Identifier[] {
  let name: Identifier | undefined;
  entry.forEachChild((child) => {
    name ??= isIdentifier(child) ? child : undefined;
  });
  return name === undefined ? [] : [name];
}

function* opParams(world: NativeWorld, types: readonly Declared[], nodes: ShapeNodes): APIRequestGenerator<ReadonlySet<string>> {
  const ops = new Map<string, readonly Identifier[]>(
    nodes.ops.map(({ file, node }) => [
      `${file}:${node.name.text}`,
      node.type.parameters.flatMap(({ type }) => (type !== undefined && isTypeReferenceNode(type) && isIdentifier(type.typeName) ? [type.typeName] : [])),
    ]),
  );
  const opNames = new Set(nodes.ops.map(({ node }) => node.name.text));
  const readers = nodes.domainReads.filter(({ name }) => opNames.has(name.text));
  const symbols = yield* symbolsAtOf(
    world,
    readers.map(({ name }) => name),
  );
  const domainsOf = new Map<string, Set<string>>();
  for (const [at, reader] of readers.entries()) {
    const key = keyOfSymbol(world, symbols[at]);
    if (key !== null && ops.has(key)) {
      domainsOf.set(key, (domainsOf.get(key) ?? new Set()).add(reader.domain));
    }
  }
  const named = [...domainsOf].filter(([, domains]) => domains.size >= OP_READERS).flatMap(([key]) => ops.get(key) ?? []);
  const credited = new Set((yield* symbolsAtOf(world, named)).flatMap((symbol) => keyOfSymbol(world, symbol) ?? []));
  const declarations = new Map<string, Named>(types.map(({ node, site }) => [`${site.file}:${node.name.text}`, node]));
  for (let pending = [...credited]; pending.length > 0; ) {
    const bases = pending.flatMap((key) => {
      const node = declarations.get(key);
      return node !== undefined && isInterfaceDeclaration(node)
        ? (node.heritageClauses ?? []).flatMap((clause) => [...clause.types].flatMap(baseIdentifier))
        : [];
    });
    pending = [...new Set((yield* symbolsAtOf(world, bases)).flatMap((symbol) => keyOfSymbol(world, symbol) ?? []))].filter((key) => !credited.has(key));
    for (const key of pending) {
      credited.add(key);
    }
  }
  return credited;
}

/** The repository and the review ledger, whose `ports` family holds the look-alikes judged two concepts. */
export interface ShapesOptions {
  readonly root: string;
  readonly ledger: Ledger;
}

const restatement = ({ key, first, second }: Pair, credited: ReadonlySet<string>): UnwiredShape => ({
  key,
  file: first.site.file,
  line: first.line,
  home: first.name,
  member: second.name,
  kind: "restated",
  at: [`${second.site.file}:${second.line}`],
  perVerb: first.perVerb && second.perVerb,
  opParams: [first.key, second.key].every((side) => credited.has(side)),
});

// The file and name of each side of a restated pair, so a deliberate cover naming either side covers the pair.
const sidesOf = ({ first, second }: Pair): readonly [RowSide, RowSide] => [
  { file: first.site.file, home: first.name, member: second.name },
  { file: second.site.file, home: second.name, member: first.name },
];

// The ledger first, then Core-0 §4's per-verb names, D367's op params and the distinct look-alikes; the rest is review
// work.
function bucket(
  findings: readonly UnwiredShape[],
  options: ShapesOptions,
  sides: ReadonlyMap<string, readonly [RowSide, RowSide]>,
): Pick<ShapesReport, "unwired" | "judged" | "rejudge" | "deliberate" | "distinct"> {
  const split = splitRows(findings, { ledger: options.ledger, scan: "shapes", root: options.root, sides: (finding) => sides.get(finding.key) ?? [finding] });
  const pairs = distinctPairs(options.ledger);
  const deliberate = [...split.deliberate];
  const unwired: UnwiredShape[] = [];
  const distinct: UnwiredShape[] = [];
  for (const finding of split.unwired) {
    if (finding.perVerb) {
      deliberate.push({ ...finding, reason: PER_VERB_REASON, entry: PER_VERB_ENTRY, rule: true });
    } else if (finding.opParams) {
      deliberate.push({ ...finding, reason: OP_PARAMS_REASON, entry: OP_PARAMS_ENTRY, rule: true });
    } else if (sides.has(finding.key) && pairs.has(finding.key)) {
      distinct.push(finding);
    } else {
      unwired.push(finding);
    }
  }
  return { ...split, unwired, deliberate, distinct };
}

/** Second homes, synonyms, re-export chains, the contracts function census and the compose-edge census over the session's
 *  merged program. */
export function* shapesPass(world: NativeWorld, options: ShapesOptions, walked: ShapeNodes | null = null): APIRequestGenerator<ShapesReport> {
  const nodes = walked ?? walkedAlone(world);
  const types = yield* declared(world, nodes);
  const pairs = yield* restated(world, types);
  const credited = yield* opParams(world, types, nodes);
  const findings = [...pairs.map((pair) => restatement(pair, credited)), ...(yield* synonyms(world, types)), ...(yield* reexports(world, nodes))];
  const sides = new Map(pairs.map((pair) => [pair.key, sidesOf(pair)] as const));
  const census = yield* functionsPass(world);
  const edges = yield* composeEdgesPass(world);
  const leaving = new Set(census.functions.filter(({ home }) => home !== "contracts" && home !== "unread").map(({ row }) => row));
  const ports = portsPass(census.types, edges.edges, leaving);
  return {
    scanned: types.length,
    ...bucket(findings, options, sides),
    functionsScope: census.scope,
    functions: census.functions,
    functionPlan: census.plan,
    composeScope: edges.scope,
    composeEdges: edges.edges,
    ports: ports.rows,
    portPlan: ports.plan,
    opParamsCredits: credited.size,
    backEdges: yield* backEdgesPass(world),
    limits: SHAPE_LIMITS,
  };
}
